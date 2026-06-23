/**
 * Main Application Coordinator
 */
document.addEventListener('DOMContentLoaded', () => {
    // Application State
    let subtitles = [];
    let activeSubId = null;
    let selectedSubIds = new Set();
    let loadedFilename = null;
    let isDirty = false;
    
    // Undo / Redo Stacks
    let undoStack = [];
    let redoStack = [];
    
    // Cached references for optimized timeline dragging performance
    let cachedActiveCardInputs = null;
    
    // Playhead smooth animation interpolation states
    let isPlayingLoopRunning = false;
    let lastSyncTime = 0;
    let videoTimeAtSync = 0;
    
    // DOM Elements
    const fileSelector = document.getElementById('file-selector');
    const saveButton = document.getElementById('save-btn');
    const subtitleList = document.getElementById('subtitle-list');
    const subtitleOverlayText = document.getElementById('subtitle-overlay-text');
    const statusDot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');
    const timeDisplay = document.getElementById('time-display');
    
    // Timeline Toolbar Elements
    const zoomInBtn = document.getElementById('zoom-in-btn');
    const zoomOutBtn = document.getElementById('zoom-out-btn');
    const zoomValDisplay = document.getElementById('zoom-val-display');
    const playPauseBtn = document.getElementById('play-pause-btn');
    const stepBackBtn = document.getElementById('step-back-btn');
    const stepForwardBtn = document.getElementById('step-forward-btn');
    
    // Action Buttons
    const addSubBtn = document.getElementById('add-sub-btn');
    const splitSubBtn = document.getElementById('split-sub-btn');
    const deleteSubBtn = document.getElementById('delete-sub-btn');
    const undoBtn = document.getElementById('undo-btn');
    const redoBtn = document.getElementById('redo-btn');
    
    // Drag and Drop overlay
    const dragOverlay = document.getElementById('drag-overlay');
    
    // Initialize Subsystems
    MediaPlayer.init('video-player', 'audio-visualizer', 'visualizer-canvas');
    Timeline.init(
        'timeline-scroll',
        'timeline-ruler',
        'timeline-tracks',
        'timeline-playhead',
        'playhead-handle',
        'subtitle-track'
    );
    
    // --- File Operations ---
    
    // Fetch files from Python backend API
    async function loadFileList() {
        try {
            const response = await fetch('/api/list');
            if (!response.ok) throw new Error("Failed to fetch file list");
            
            const files = await response.json();
            
            // Clear existing options, keep default
            fileSelector.innerHTML = '<option value="">-- Choose a Transcribed File --</option>';
            
            files.forEach(file => {
                if (file.srtName) {
                    const opt = document.createElement('option');
                    // Set SRT path as value
                    opt.value = JSON.stringify(file);
                    opt.textContent = file.mediaName ? `${file.mediaName} (${file.srtName})` : file.srtName;
                    fileSelector.appendChild(opt);
                }
            });
            
            // If there's a file previously loaded, try to select it
            if (loadedFilename) {
                const options = Array.from(fileSelector.options);
                const match = options.find(opt => {
                    if (!opt.value) return false;
                    const val = JSON.parse(opt.value);
                    return val.srtName === loadedFilename;
                });
                if (match) {
                    fileSelector.value = match.value;
                }
            }
        } catch (err) {
            console.error("Error loading files list:", err);
            statusText.textContent = "Error loading project files.";
        }
    }
    
    // Load selected file pair
    async function selectFile(fileData) {
        if (isDirty) {
            if (!confirm("You have unsaved changes. Discard them?")) {
                // Revert select box to previous value
                return;
            }
        }
        
        try {
            statusText.textContent = `Loading ${fileData.srtName}...`;
            
            // Fetch SRT subtitles
            const srtResponse = await fetch(fileData.srtPath);
            if (!srtResponse.ok) throw new Error("Failed to load SRT file");
            const srtText = await srtResponse.text();
            
            // Load media
            if (fileData.mediaPath) {
                MediaPlayer.loadMedia(fileData.mediaPath, fileData.mediaName);
                Timeline.loadAudioWaveform(fileData.mediaPath, fileData.mediaName);
            } else {
                // Orphan SRT with no media - use mock silence or prompt for video upload
                MediaPlayer.loadMedia('', '');
                Timeline.loadAudioWaveform('', '');
                statusText.textContent = `Subtitles loaded. Drag video here to play along.`;
            }
            
            loadedFilename = fileData.srtName;
            
            // Parse subtitles
            subtitles = SRT.parse(srtText);
            Timeline.setSubtitles(subtitles);
            
            // Set default duration to media duration, fallback to last subtitle end + 5s
            let duration = MediaPlayer.getDuration();
            if (!duration && subtitles.length > 0) {
                duration = subtitles[subtitles.length - 1].end + 5;
            }
            Timeline.setDuration(duration || 10);
            
            // Reset stacks
            undoStack = [];
            redoStack = [];
            pushUndoState(true); // Initial clean state
            
            setDirty(false);
            refreshUI();
            
            statusText.textContent = `Loaded ${loadedFilename}`;
        } catch (err) {
            console.error(err);
            alert(`Error loading file: ${err.message}`);
            statusText.textContent = "Error loading file.";
        }
    }
    
    // Save subtitles back to disk
    async function saveSubtitles() {
        if (!loadedFilename) return;
        
        try {
            statusText.textContent = "Saving changes...";
            const srtText = SRT.stringify(subtitles);
            
            const response = await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filename: loadedFilename,
                    content: srtText
                })
            });
            
            const result = await response.json();
            if (result.status === 'success') {
                setDirty(false);
                statusText.textContent = `Saved ${loadedFilename} successfully!`;
                
                // Pulsate dot to green
                statusDot.className = 'status-dot active';
                setTimeout(() => {
                    if (!isDirty) statusDot.className = 'status-dot active';
                }, 1000);
            } else {
                throw new Error(result.message);
            }
        } catch (err) {
            console.error(err);
            alert(`Failed to save subtitles: ${err.message}`);
            statusText.textContent = "Error saving subtitles.";
        }
    }
    
    // --- Undo / Redo Stacking ---
    
    function pushUndoState(isInitial = false) {
        const stateStr = JSON.stringify(subtitles);
        
        // Don't push duplicates
        if (undoStack.length > 0 && undoStack[undoStack.length - 1] === stateStr) {
            return;
        }
        
        if (undoStack.length >= 50) {
            undoStack.shift();
        }
        
        undoStack.push(stateStr);
        if (!isInitial) {
            redoStack = []; // Clear redo stack on new action
            setDirty(true);
        }
        
        updateUndoRedoButtons();
    }
    
    function triggerUndo() {
        if (undoStack.length <= 1) return; // 1st element is the baseline
        
        const current = undoStack.pop();
        redoStack.push(current);
        
        const prev = undoStack[undoStack.length - 1];
        subtitles = JSON.parse(prev);
        
        setDirty(true);
        refreshUI();
        updateUndoRedoButtons();
        statusText.textContent = "Undid last action";
    }
    
    function triggerRedo() {
        if (redoStack.length === 0) return;
        
        const next = redoStack.pop();
        undoStack.push(next);
        subtitles = JSON.parse(next);
        
        setDirty(true);
        refreshUI();
        updateUndoRedoButtons();
        statusText.textContent = "Redid action";
    }
    
    function updateUndoRedoButtons() {
        undoBtn.disabled = undoStack.length <= 1;
        redoBtn.disabled = redoStack.length === 0;
    }
    
    function setDirty(dirty) {
        isDirty = dirty;
        saveButton.disabled = !dirty || !loadedFilename;
        
        if (dirty) {
            statusDot.className = 'status-dot unsaved';
            if (loadedFilename) statusText.textContent = `Unsaved changes in ${loadedFilename}`;
        } else {
            statusDot.className = 'status-dot active';
            if (loadedFilename) statusText.textContent = `Subtitles loaded`;
        }
    }
    
    // --- UI Renderers ---
    
    function refreshUI() {
        Timeline.setSubtitles(subtitles);
        renderSidebarList();
        updateActiveSubtitleHighlight();
    }
    
    function renderSidebarList() {
        subtitleList.innerHTML = '';
        
        if (subtitles.length === 0) {
            subtitleList.innerHTML = `
                <div class="no-subtitles-placeholder">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="7" y1="8" x2="17" y2="8"></line><line x1="7" y1="12" x2="15" y2="12"></line><line x1="7" y1="16" x2="11" y2="16"></line></svg>
                    <div>No subtitles loaded.<br><span style="font-size:11px;color:var(--text-muted)">Select a file or drag-and-drop one.</span></div>
                </div>
            `;
            return;
        }
        
        const fragment = document.createDocumentFragment();
        
        subtitles.forEach(sub => {
            const card = document.createElement('div');
            card.className = 'subtitle-card';
            card.dataset.id = sub.id;
            if (sub.id === activeSubId) card.classList.add('active');
            if (selectedSubIds.has(sub.id)) card.classList.add('selected');
            
            // Header row with index, timestamps, and delete btn
            const header = document.createElement('div');
            header.className = 'subtitle-card-header';
            
            const idx = document.createElement('span');
            idx.className = 'subtitle-index';
            idx.textContent = `#${sub.index}`;
            header.appendChild(idx);
            
            const timeInputs = document.createElement('div');
            timeInputs.className = 'subtitle-time-inputs';
            
            const startIn = document.createElement('input');
            startIn.type = 'text';
            startIn.className = 'time-input start-time';
            startIn.value = SRT.formatTime(sub.start);
            startIn.dataset.id = sub.id;
            startIn.dataset.field = 'start';
            
            const arrow = document.createElement('span');
            arrow.className = 'time-arrow';
            arrow.textContent = '→';
            
            const endIn = document.createElement('input');
            endIn.type = 'text';
            endIn.className = 'time-input end-time';
            endIn.value = SRT.formatTime(sub.end);
            endIn.dataset.id = sub.id;
            endIn.dataset.field = 'end';
            
            timeInputs.appendChild(startIn);
            timeInputs.appendChild(arrow);
            timeInputs.appendChild(endIn);
            header.appendChild(timeInputs);
            
            const delBtn = document.createElement('button');
            delBtn.className = 'subtitle-delete-btn';
            delBtn.title = 'Delete block';
            delBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // If this card is part of selection, delete all selected; otherwise delete just this one
                if (selectedSubIds.has(sub.id) && selectedSubIds.size > 1) {
                    deleteSelectedSubtitles();
                } else {
                    // Single delete: select just this one, then delete
                    applySelection({ id: sub.id, ctrlKey: false, shiftKey: false });
                    deleteSelectedSubtitles();
                }
            });
            header.appendChild(delBtn);
            
            card.appendChild(header);
            
            // Textarea
            const textarea = document.createElement('textarea');
            textarea.className = 'subtitle-textarea';
            textarea.value = sub.text;
            textarea.placeholder = 'Subtitle caption text...';
            textarea.dataset.id = sub.id;
            
            // Input event for real-time video overlay update
            textarea.addEventListener('input', (e) => {
                sub.text = e.target.value;
                updateTimelineBlockText(sub.id, sub.text);
                updateActiveSubtitleHighlight(); // Refresh video overlay text
            });
            
            // Commit changes to history stack on blur or change
            textarea.addEventListener('blur', () => {
                pushUndoState();
            });
            
            card.appendChild(textarea);
            
            // Click card to jump playhead to subtitle start time
            card.addEventListener('click', (e) => {
                if (e.target !== textarea && !e.target.classList.contains('time-input')) {
                    selectSubtitle(sub.id, true);
                }
            });
            
            // Validate and parse times when user typing directly into time input boxes
            [startIn, endIn].forEach(input => {
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        input.blur();
                    }
                });
                
                input.addEventListener('blur', (e) => {
                    const field = e.target.dataset.field;
                    const parsedSeconds = SRT.parseTime(e.target.value);
                    
                    if (field === 'start') {
                        // Keep end time larger than start time
                        if (parsedSeconds < sub.end) {
                            sub.start = parsedSeconds;
                        } else {
                            sub.start = Math.max(0, sub.end - 0.2);
                        }
                    } else if (field === 'end') {
                        if (parsedSeconds > sub.start) {
                            sub.end = parsedSeconds;
                        } else {
                            sub.end = sub.start + 0.2;
                        }
                    }
                    
                    pushUndoState();
                    // Resort to maintain correct chronological index ordering
                    sortAndRefreshSubtitles();
                });
            });
            
            fragment.appendChild(card);
        });
        
        subtitleList.appendChild(fragment);
    }
    
    // Sort and re-render subtitles (handles sorting order after timestamp drag shifts)
    function sortAndRefreshSubtitles() {
        subtitles.sort((a, b) => a.start - b.start);
        subtitles.forEach((sub, i) => {
            sub.index = i + 1;
        });
        refreshUI();
    }
    
    function updateTimelineBlockText(id, text) {
        const block = document.querySelector(`.timeline-block[data-id="${id}"]`);
        if (block) {
            // Clean text
            block.childNodes[0].nodeValue = text.replace(/\n/g, ' ');
        }
    }
    function cacheActiveCardInputs(id) {
        const card = document.querySelector(`.subtitle-card[data-id="${id}"]`);
        if (card) {
            cachedActiveCardInputs = {
                start: card.querySelector('.time-input.start-time'),
                end: card.querySelector('.time-input.end-time')
            };
        } else {
            cachedActiveCardInputs = null;
        }
    }
    
    /**
     * Core selection handler. Handles multi-select (Ctrl/Cmd) and
     * single-select (no modifier, or explicit id=null to clear all).
     */
    function applySelection({ id, ctrlKey, shiftKey }) {
        if (id === null) {
            // Clear all selection
            selectedSubIds.clear();
            activeSubId = null;
        } else if (ctrlKey || shiftKey) {
            // Toggle the clicked subtitle in the selection
            if (selectedSubIds.has(id)) {
                selectedSubIds.delete(id);
                // If we deselected the active one, move active to another selected, or null
                if (activeSubId === id) {
                    activeSubId = selectedSubIds.size > 0 ? [...selectedSubIds][selectedSubIds.size - 1] : null;
                }
            } else {
                selectedSubIds.add(id);
                activeSubId = id;
            }
        } else {
            // Regular single-click: clear others and select only this one
            selectedSubIds.clear();
            selectedSubIds.add(id);
            activeSubId = id;
        }
        
        // Sync timeline block visuals
        Timeline.setSelectedSubtitles([...selectedSubIds], activeSubId);
        
        // Cache input references for high-performance dragging/editing updates
        cacheActiveCardInputs(activeSubId);
        
        // Highlight in sidebar
        document.querySelectorAll('.subtitle-card').forEach(card => {
            const cid = card.dataset.id;
            if (cid === activeSubId) {
                card.classList.add('active');
                card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } else {
                card.classList.remove('active');
            }
            if (selectedSubIds.has(cid)) {
                card.classList.add('selected');
            } else {
                card.classList.remove('selected');
            }
        });
    }
    
    function selectSubtitle(id, jumpToStart = false) {
        applySelection({ id, ctrlKey: false, shiftKey: false });
        
        if (jumpToStart && id) {
            const sub = subtitles.find(s => s.id === id);
            if (sub) {
                MediaPlayer.seek(sub.start);
            }
        }
    }
    
    // Updates overlays and sidebar active items during media playback
    function updateActiveSubtitleHighlight(duringDrag = false) {
        const curTime = MediaPlayer.getCurrentTime();
        
        // Find matching subtitle block
        const activeSub = subtitles.find(sub => curTime >= sub.start && curTime <= sub.end);
        
        if (activeSub) {
            // Show subtitles on media overlay
            subtitleOverlayText.textContent = activeSub.text;
            subtitleOverlayText.style.display = 'block';
            
            // Skip sidebar scroll alignment animations while dragging for performance
            if (duringDrag) return;
            
            if (activeSub.id !== activeSubId) {
                activeSubId = activeSub.id;
                Timeline.setActiveSubtitle(activeSub.id);
                
                // Highlight in list and scroll into view smoothly
                document.querySelectorAll('.subtitle-card').forEach(card => {
                    if (card.dataset.id === activeSub.id) {
                        card.classList.add('active');
                        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    } else {
                        card.classList.remove('active');
                    }
                });
            }
        } else {
            // No subtitle active at current playhead
            subtitleOverlayText.style.display = 'none';
            subtitleOverlayText.textContent = '';
            
            if (duringDrag) return;
            
            if (activeSubId !== null) {
                activeSubId = null;
                Timeline.setActiveSubtitle(null);
                document.querySelectorAll('.subtitle-card').forEach(card => card.classList.remove('active'));
            }
        }
    }
    
    // --- Subtitle Editing Actions ---
    
    function addSubtitleBlock() {
        const curTime = MediaPlayer.getCurrentTime();
        const start = curTime;
        const end = Math.min(MediaPlayer.getDuration() || (start + 2.0), start + 2.0);
        
        const newSub = {
            id: `sub-${Date.now()}`,
            index: subtitles.length + 1,
            start: start,
            end: end,
            text: "New subtitle line"
        };
        
        subtitles.push(newSub);
        pushUndoState();
        sortAndRefreshSubtitles();
        
        // Auto select and jump to start
        selectSubtitle(newSub.id, true);
    }
    
    function deleteSubtitle(id) {
        const index = subtitles.findIndex(s => s.id === id);
        if (index === -1) return;
        
        subtitles.splice(index, 1);
        selectedSubIds.delete(id);
        
        if (activeSubId === id) {
            activeSubId = null;
        }
    }
    
    function deleteSelectedSubtitles() {
        if (selectedSubIds.size === 0 && !activeSubId) return;
        
        const idsToDelete = selectedSubIds.size > 0 ? [...selectedSubIds] : [activeSubId];
        idsToDelete.forEach(id => {
            const index = subtitles.findIndex(s => s.id === id);
            if (index !== -1) subtitles.splice(index, 1);
        });
        
        selectedSubIds.clear();
        activeSubId = null;
        
        pushUndoState();
        sortAndRefreshSubtitles();
        Timeline.setSelectedSubtitles([], null);
    }
    
    // Split block at current playhead position
    function splitActiveSubtitle() {
        const curTime = MediaPlayer.getCurrentTime();
        const subToSplit = subtitles.find(sub => curTime > sub.start && curTime < sub.end);
        
        if (!subToSplit) {
            statusText.textContent = "Playhead must be inside a subtitle block to split it.";
            return;
        }
        
        const originalEnd = subToSplit.end;
        const originalText = subToSplit.text;
        
        // Let's divide text roughly based on playhead position
        const textWords = originalText.split(/\s+/);
        const splitRatio = (curTime - subToSplit.start) / (originalEnd - subToSplit.start);
        const splitIndex = Math.max(1, Math.round(textWords.length * splitRatio));
        
        const firstText = textWords.slice(0, splitIndex).join(' ');
        const secondText = textWords.slice(splitIndex).join(' ');
        
        // Edit first block
        subToSplit.end = curTime;
        subToSplit.text = firstText;
        
        // Create second block
        const secondSub = {
            id: `sub-${Date.now()}`,
            index: subToSplit.index + 1,
            start: curTime,
            end: originalEnd,
            text: secondText || "Continued subtitle"
        };
        
        subtitles.push(secondSub);
        pushUndoState();
        sortAndRefreshSubtitles();
        
        // Select the split-off portion
        selectSubtitle(secondSub.id);
        statusText.textContent = "Split subtitle block.";
    }
    
    // --- Subsystem Event Bindings ---
    
    // Throttled seek logic to prevent browser video decoding lag during scrubbing
    let lastSeekTime = 0;
    let seekTimeout = null;
    
    function throttledSeek(time) {
        const now = Date.now();
        if (now - lastSeekTime > 50) { // 50ms throttle (~20 seek requests/sec max)
            MediaPlayer.seek(time);
            lastSeekTime = now;
        } else {
            clearTimeout(seekTimeout);
            seekTimeout = setTimeout(() => {
                MediaPlayer.seek(time);
                lastSeekTime = Date.now();
            }, 50);
        }
    }
    
    // Smooth Playhead Animation Loop (RequestAnimationFrame)
    function startPlayheadLoop() {
        if (isPlayingLoopRunning) return;
        isPlayingLoopRunning = true;
        lastSyncTime = performance.now();
        videoTimeAtSync = MediaPlayer.getCurrentTime();
        requestAnimationFrame(playheadLoopTick);
    }
    
    function stopPlayheadLoop() {
        isPlayingLoopRunning = false;
        // Snap playhead to exact final player timestamp
        Timeline.updatePlayhead(MediaPlayer.getCurrentTime());
    }
    
    function playheadLoopTick(timestamp) {
        if (!isPlayingLoopRunning) return;
        
        if (!Timeline.isPlayheadDragging() && MediaPlayer.isPlaying()) {
            const elapsedSystemSecs = (timestamp - lastSyncTime) / 1000;
            // Est. current video time based on real elapsed time since last sync
            const estimatedTime = Math.min(
                MediaPlayer.getDuration(), 
                videoTimeAtSync + elapsedSystemSecs
            );
            
            Timeline.updatePlayhead(estimatedTime);
            
            // Format time display smoothly at screen frame rate
            const curStr = SRT.formatTime(estimatedTime).split(',')[0];
            const durStr = SRT.formatTime(MediaPlayer.getDuration()).split(',')[0];
            timeDisplay.textContent = `${curStr} / ${durStr}`;
        }
        
        requestAnimationFrame(playheadLoopTick);
    }
    
    MediaPlayer.on('timeupdate', (time) => {
        // Sync our interpolation timebase anchors
        lastSyncTime = performance.now();
        videoTimeAtSync = time;
        
        // If player is paused/stopped, update playhead position directly from video sync
        if (!MediaPlayer.isPlaying() && !Timeline.isPlayheadDragging()) {
            Timeline.updatePlayhead(time);
        }
        
        updateActiveSubtitleHighlight();
        
        // Format static time display
        const curStr = SRT.formatTime(time).split(',')[0];
        const durStr = SRT.formatTime(MediaPlayer.getDuration()).split(',')[0];
        timeDisplay.textContent = `${curStr} / ${durStr}`;
    });
    
    MediaPlayer.on('durationchange', (dur) => {
        Timeline.setDuration(dur);
        
        const curStr = SRT.formatTime(MediaPlayer.getCurrentTime()).split(',')[0];
        const durStr = SRT.formatTime(dur).split(',')[0];
        timeDisplay.textContent = `${curStr} / ${durStr}`;
    });
    
    MediaPlayer.on('play', () => {
        playPauseBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>';
        startPlayheadLoop();
    });
    
    MediaPlayer.on('pause', () => {
        playPauseBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
        stopPlayheadLoop();
    });
    
    MediaPlayer.on('ended', () => {
        playPauseBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
        stopPlayheadLoop();
    });
    
    Timeline.on('seek', (time) => {
        MediaPlayer.seek(time);
    });
    
    Timeline.on('seek-throttled', (time) => {
        throttledSeek(time);
    });
    
    Timeline.on('seek-final', (time) => {
        clearTimeout(seekTimeout);
        MediaPlayer.seek(time);
    });
    
    Timeline.on('select', (data) => {
        // Automatically pause player during drag operations for smoother rendering
        MediaPlayer.pause();
        applySelection(data);
    });
    
    Timeline.on('update-sub-times', (data) => {
        const sub = subtitles.find(s => s.id === data.id);
        if (sub) {
            sub.start = data.start;
            sub.end = data.end;
            
            if (data.dragging) {
                // High-performance updates using cached DOM element references
                if (cachedActiveCardInputs) {
                    if (cachedActiveCardInputs.start) cachedActiveCardInputs.start.value = SRT.formatTime(data.start);
                    if (cachedActiveCardInputs.end) cachedActiveCardInputs.end.value = SRT.formatTime(data.end);
                }
                
                // Update subtitle overlay, skip heavy sidebar modifications
                updateActiveSubtitleHighlight(true);
            } else {
                // Commit changes and refresh list order when dragging finishes
                cachedActiveCardInputs = null;
                pushUndoState();
                sortAndRefreshSubtitles();
            }
        }
    });
    
    Timeline.on('update-sub-times-group', (data) => {
        data.blocks.forEach(blockData => {
            const sub = subtitles.find(s => s.id === blockData.id);
            if (sub) {
                sub.start = blockData.start;
                sub.end = blockData.end;
            }
        });
        
        if (data.dragging) {
            // Update only the active subtitle's card inputs during drag for performance
            if (cachedActiveCardInputs && activeSubId) {
                const activeSub = subtitles.find(s => s.id === activeSubId);
                if (activeSub) {
                    if (cachedActiveCardInputs.start) cachedActiveCardInputs.start.value = SRT.formatTime(activeSub.start);
                    if (cachedActiveCardInputs.end) cachedActiveCardInputs.end.value = SRT.formatTime(activeSub.end);
                }
            }
            updateActiveSubtitleHighlight(true);
        } else {
            // Commit all moved subtitles and refresh
            cachedActiveCardInputs = null;
            pushUndoState();
            sortAndRefreshSubtitles();
        }
    });
    
    Timeline.on('select-group', (ids) => {
        // Apply the rubber-band selection: mark all selected, set active to the last one
        selectedSubIds = new Set(ids);
        activeSubId = ids.length > 0 ? ids[ids.length - 1] : null;
        
        // Sync timeline block visuals (rubber-band already set selected class live,
        // but we need to ensure active is correct)
        Timeline.setSelectedSubtitles([...selectedSubIds], activeSubId);
        
        // Cache inputs for the active (last) selected card
        cacheActiveCardInputs(activeSubId);
        
        // Update sidebar cards
        document.querySelectorAll('.subtitle-card').forEach(card => {
            const cid = card.dataset.id;
            if (cid === activeSubId) {
                card.classList.add('active');
                card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } else {
                card.classList.remove('active');
            }
            if (selectedSubIds.has(cid)) {
                card.classList.add('selected');
            } else {
                card.classList.remove('selected');
            }
        });
        
        if (ids.length > 0) {
            statusText.textContent = `${ids.length} subtitle${ids.length > 1 ? 's' : ''} selected`;
        }
    });
    
    // --- UI Controls Event Bindings ---
    
    fileSelector.addEventListener('change', (e) => {
        if (e.target.value) {
            const fileData = JSON.parse(e.target.value);
            selectFile(fileData);
        }
    });
    
    saveButton.addEventListener('click', saveSubtitles);
    
    // Zoom control click bindings
    zoomInBtn.addEventListener('click', () => {
        const z = Timeline.getZoom();
        Timeline.setZoom(z + 15);
        zoomValDisplay.textContent = `${Math.round(Timeline.getZoom())}px`;
    });
    
    zoomOutBtn.addEventListener('click', () => {
        const z = Timeline.getZoom();
        Timeline.setZoom(z - 15);
        zoomValDisplay.textContent = `${Math.round(Timeline.getZoom())}px`;
    });
    
    // Player toolbar controls
    playPauseBtn.addEventListener('click', () => MediaPlayer.togglePlay());
    stepBackBtn.addEventListener('click', () => MediaPlayer.stepBackward(2));
    stepForwardBtn.addEventListener('click', () => MediaPlayer.stepForward(2));
    
    // Action panel triggers
    addSubBtn.addEventListener('click', addSubtitleBlock);
    splitSubBtn.addEventListener('click', splitActiveSubtitle);
    deleteSubBtn.addEventListener('click', () => {
        if (selectedSubIds.size > 0 || activeSubId) {
            deleteSelectedSubtitles();
        } else {
            statusText.textContent = "Select a subtitle card or block first to delete it.";
        }
    });
    
    undoBtn.addEventListener('click', triggerUndo);
    redoBtn.addEventListener('click', triggerRedo);
    
    // --- Drag and Drop Custom Files Handling ---
    
    window.addEventListener('dragover', (e) => {
        e.preventDefault();
        dragOverlay.classList.add('active');
    });
    
    window.addEventListener('dragleave', (e) => {
        // Only disable if mouse left window bounds
        if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight) {
            dragOverlay.classList.remove('active');
        }
    });
    
    window.addEventListener('drop', (e) => {
        e.preventDefault();
        dragOverlay.classList.remove('active');
        
        const files = Array.from(e.dataTransfer.files);
        if (files.length === 0) return;
        
        let mediaFile = null;
        let srtFile = null;
        
        const mediaExtensions = ['.mp4', '.mp3', '.m4a', '.wav', '.mov', '.ogg', '.webm'];
        
        files.forEach(file => {
            const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();
            if (mediaExtensions.includes(ext)) {
                mediaFile = file;
            } else if (ext === '.srt') {
                srtFile = file;
            }
        });
        
        if (mediaFile) {
            const mediaUrl = URL.createObjectURL(mediaFile);
            MediaPlayer.loadMedia(mediaUrl, mediaFile.name);
            Timeline.loadAudioWaveform(mediaUrl, mediaFile.name);
            
            // Set timeline length to media duration when loaded
            const checkDuration = setInterval(() => {
                const dur = MediaPlayer.getDuration();
                if (dur) {
                    Timeline.setDuration(dur);
                    clearInterval(checkDuration);
                }
            }, 250);
            
            statusText.textContent = `Loaded media: ${mediaFile.name}`;
        }
        
        if (srtFile) {
            const reader = new FileReader();
            reader.onload = function(evt) {
                const srtContent = evt.target.result;
                subtitles = SRT.parse(srtContent);
                Timeline.setSubtitles(subtitles);
                
                // Keep file identifier for saving
                loadedFilename = srtFile.name;
                
                // Reset stacks
                undoStack = [];
                redoStack = [];
                pushUndoState(true);
                setDirty(true); // Treat imported local files as unsaved until clicked Save
                
                refreshUI();
                statusText.textContent = `Loaded subtitles: ${srtFile.name}`;
            };
            reader.readAsText(srtFile);
        }
    });
    
    // --- Keyboard Shortcuts (Premiere-style controls) ---
    
    window.addEventListener('keydown', (e) => {
        // Skip shortcuts if user is typing in form/text input
        const isEditing = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable;
        
        // Spacebar -> Toggle Playback
        if (e.key === ' ' && !isEditing) {
            e.preventDefault();
            MediaPlayer.togglePlay();
        }
        
        // Left / Right Arrows -> Jump playhead
        if (e.key === 'ArrowLeft' && !isEditing) {
            e.preventDefault();
            MediaPlayer.stepBackward(2);
        }
        if (e.key === 'ArrowRight' && !isEditing) {
            e.preventDefault();
            MediaPlayer.stepForward(2);
        }
        
        // Delete or Backspace -> Delete selected subtitles
        if ((e.key === 'Delete' || e.key === 'Backspace') && !isEditing && (selectedSubIds.size > 0 || activeSubId)) {
            e.preventDefault();
            deleteSelectedSubtitles();
        }
        
        // Command/Ctrl + S -> Save subtitles
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault();
            saveSubtitles();
        }
        
        // Command/Ctrl + Z -> Undo
        if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
            e.preventDefault();
            triggerUndo();
        }
        
        // Command/Ctrl + Y -> Redo
        if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
            e.preventDefault();
            triggerRedo();
        }
    });
    
    // Initial data load
    loadFileList();
});
