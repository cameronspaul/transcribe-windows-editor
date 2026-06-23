/**
 * Interactive Timeline Controller
 */
window.Timeline = (function() {
    let scrollContainer = null;
    let rulerElement = null;
    let tracksElement = null;
    let playheadElement = null;
    let playheadHandle = null;
    let subtitleTrack = null;
    
    // Waveform rendering variables
    let waveformCanvas = null;
    let waveformStatus = null;
    let audioPeaks = null;
    const samplesPerSec = 300;
    let currentWaveformUrl = null;
    
    let pxPerSec = 60; // Zoom level: pixels per second
    const minPxPerSec = 10;
    const maxPxPerSec = 300;
    
    let duration = 0;
    let subtitles = [];
    let activeSubId = null;
    
    // Drag state tracking
    let isDragging = false;
    let dragType = null; // 'playhead', 'block-move', 'block-resize-left', 'block-resize-right'
    let dragSubId = null;
    let dragStartMouseX = 0;
    let dragStartLeft = 0;
    let dragStartWidth = 0;
    let dragStartSecs = 0;
    let dragMaxLeftEnd = 0;
    let dragMinRightStart = 0;
    
    let dragSelectedBlocks = [];
    let dragHasMoved = false;
    let dragModifierPressed = false;
    let selectedSubIds = [];
    
    // Rubber-band selection state
    let isRubberBanding = false;
    let rubberBandPending = false;
    let rubberBandStartAbsX = 0;
    let rubberBandStartRelY = 0;
    let rubberBandStartClientX = 0;
    let rubberBandStartClientY = 0;
    let rubberBandEl = null;
    
    let callbacks = {};
    
    function init(containerId, rulerId, tracksId, playheadId, playheadHandleId, subtitleTrackId) {
        scrollContainer = document.getElementById(containerId);
        rulerElement = document.getElementById(rulerId);
        tracksElement = document.getElementById(tracksId);
        playheadElement = document.getElementById(playheadId);
        playheadHandle = document.getElementById(playheadHandleId);
        subtitleTrack = document.getElementById(subtitleTrackId);
        
        waveformCanvas = document.getElementById('timeline-waveform');
        waveformStatus = document.getElementById('waveform-status');
        
        setupEventListeners();
    }
    
    function on(event, callback) {
        if (!callbacks[event]) callbacks[event] = [];
        callbacks[event].push(callback);
    }
    
    function emit(event, data) {
        if (callbacks[event]) {
            callbacks[event].forEach(cb => cb(data));
        }
    }
    
    function setupEventListeners() {
        // Zooming via toolbar buttons is wired up in app.js, 
        // but we can add Ctrl + MouseWheel to zoom timeline!
        scrollContainer.addEventListener('wheel', (e) => {
            if (e.ctrlKey) {
                e.preventDefault();
                const zoomFactor = e.deltaY < 0 ? 1.2 : 0.8;
                setZoom(pxPerSec * zoomFactor, e.offsetX);
            }
        });
        
        // Mouse Down for Dragging (handles ruler clicks, block selection/dragging, playhead scrubbing)
        scrollContainer.addEventListener('mousedown', (e) => {
            const clientX = e.clientX;
            const clickX = e.pageX - scrollContainer.offsetLeft + scrollContainer.scrollLeft;
            
            // Check if clicking playhead handle
            if (e.target === playheadHandle || e.target.classList.contains('playhead-handle')) {
                startDrag('playhead', null, clientX);
                return;
            }
            
            // Check if clicking in the ruler track to scrub playhead
            if (rulerElement.contains(e.target)) {
                startDrag('playhead', null, clientX);
                // Seek visually instantly
                const targetTime = clickX / pxPerSec;
                updatePlayhead(targetTime);
                emit('seek-throttled', targetTime);
                return;
            }
            
            // Check if clicking a block resize handle
            if (e.target.classList.contains('resize-handle')) {
                e.stopPropagation();
                const block = e.target.closest('.timeline-block');
                const subId = block.dataset.id;
                const type = e.target.classList.contains('left') ? 'block-resize-left' : 'block-resize-right';
                
                const left = parseFloat(block.style.left);
                const width = parseFloat(block.style.width);
                
                startDrag(type, subId, clientX, left, width);
                emit('select', { id: subId, ctrlKey: false, shiftKey: false });
                return;
            }
            
            // Check if clicking a subtitle block body to drag or select
            const block = e.target.closest('.timeline-block');
            if (block) {
                e.stopPropagation();
                const subId = block.dataset.id;
                const left = parseFloat(block.style.left);
                const width = parseFloat(block.style.width);
                
                const isModifierPressed = e.ctrlKey || e.metaKey || e.shiftKey;
                const isAlreadySelected = selectedSubIds.includes(subId);
                
                if (isModifierPressed) {
                    // Toggle selection immediately so the drag list matches the new selection
                    emit('select', { id: subId, ctrlKey: e.ctrlKey || e.metaKey, shiftKey: e.shiftKey });
                } else if (!isAlreadySelected) {
                    // Select immediately (clear others) and drag
                    emit('select', { id: subId, ctrlKey: false, shiftKey: false });
                }
                
                // Start dragging (this will capture the selection group coordinates)
                startDrag('block-move', subId, clientX, left, width, isModifierPressed);
                return;
            }
            
            // Clicked empty tracks area -> start rubber-band selection
            if (tracksElement.contains(e.target)) {
                // Record rubber-band start position
                rubberBandPending = true;
                rubberBandStartAbsX = clickX;
                rubberBandStartClientX = e.clientX;
                rubberBandStartClientY = e.clientY;
                const tracksRect = tracksElement.getBoundingClientRect();
                rubberBandStartRelY = e.clientY - tracksRect.top;
                
                // Seek playhead on click (will be cancelled if drag-select activates)
                const targetTime = clickX / pxPerSec;
                updatePlayhead(targetTime);
                emit('seek-throttled', targetTime);
                startDrag('playhead', null, clientX);
            }
        });
        
        // Global Mouse Move and Mouse Up (attached to window for out-of-bounds drag reliability)
        window.addEventListener('mousemove', (e) => {
            // Check if we should switch from pending state to rubber-band mode
            if (rubberBandPending) {
                const dx = Math.abs(e.clientX - rubberBandStartClientX);
                const dy = Math.abs(e.clientY - rubberBandStartClientY);
                if (dx > 5 || dy > 5) {
                    // Activate rubber-band: cancel the playhead drag that was started
                    rubberBandPending = false;
                    isRubberBanding = true;
                    isDragging = false;
                    dragType = null;
                    document.body.style.cursor = 'crosshair';
                    
                    // Clear current selection when starting a fresh drag-select
                    emit('select', { id: null, ctrlKey: false, shiftKey: false });
                    
                    // Create rubber-band DOM element
                    createRubberBandEl();
                }
            }
            
            if (isRubberBanding) {
                updateRubberBand(e.clientX, e.clientY);
                return;
            }
            
            if (!isDragging) return;
            handleDrag(e);
        });
        
        window.addEventListener('mouseup', (e) => {
            // Always cancel rubber-band pending on mouse-up
            rubberBandPending = false;
            
            if (isRubberBanding) {
                endRubberBand();
                return;
            }
            
            if (!isDragging) return;
            endDrag();
        });
    }
    
    function createRubberBandEl() {
        if (rubberBandEl) rubberBandEl.remove();
        rubberBandEl = document.createElement('div');
        rubberBandEl.className = 'rubber-band-rect';
        // Initial zero size
        rubberBandEl.style.left = `${rubberBandStartAbsX}px`;
        rubberBandEl.style.top = `${rubberBandStartRelY}px`;
        rubberBandEl.style.width = '0px';
        rubberBandEl.style.height = '0px';
        tracksElement.appendChild(rubberBandEl);
    }
    
    function updateRubberBand(clientX, clientY) {
        if (!rubberBandEl) return;
        
        const containerRect = scrollContainer.getBoundingClientRect();
        const tracksRect = tracksElement.getBoundingClientRect();
        
        // Current position in absolute timeline coords (accounting for horizontal scroll)
        const curAbsX = clientX - containerRect.left + scrollContainer.scrollLeft;
        const curRelY = clientY - tracksRect.top;
        
        const minAbsX = Math.min(rubberBandStartAbsX, curAbsX);
        const maxAbsX = Math.max(rubberBandStartAbsX, curAbsX);
        const minRelY = Math.min(rubberBandStartRelY, curRelY);
        const maxRelY = Math.max(rubberBandStartRelY, curRelY);
        
        rubberBandEl.style.left   = `${minAbsX}px`;
        rubberBandEl.style.top    = `${minRelY}px`;
        rubberBandEl.style.width  = `${maxAbsX - minAbsX}px`;
        rubberBandEl.style.height = `${maxRelY - minRelY}px`;
        
        // Live-preview: highlight intersecting blocks
        document.querySelectorAll('.timeline-block').forEach(block => {
            const blockLeft  = parseFloat(block.style.left);
            const blockRight = blockLeft + parseFloat(block.style.width);
            // X-overlap check (all blocks live on the same subtitle track so Y always overlaps)
            const intersects = blockLeft < maxAbsX && blockRight > minAbsX;
            block.classList.toggle('selected', intersects);
        });
    }
    
    function endRubberBand() {
        isRubberBanding = false;
        document.body.style.cursor = 'default';
        
        if (rubberBandEl) {
            rubberBandEl.remove();
            rubberBandEl = null;
        }
        
        // Collect IDs of all currently-highlighted blocks
        const selectedIds = [];
        document.querySelectorAll('.timeline-block.selected').forEach(block => {
            selectedIds.push(block.dataset.id);
        });
        
        // Update internal tracking and notify app
        selectedSubIds = selectedIds;
        emit('select-group', selectedIds);
    }
    
    function startDrag(type, subId, mouseX, currentLeftVal = 0, currentWidthVal = 0, isModifierPressed = false) {
        isDragging = true;
        dragType = type;
        dragSubId = subId;
        dragStartMouseX = mouseX;
        dragStartLeft = currentLeftVal;
        dragStartWidth = currentWidthVal;
        dragHasMoved = false;
        dragModifierPressed = isModifierPressed;
        
        // Calculate neighboring block boundaries to prevent overlap and enable snapping
        if (subId) {
            const sortedSubs = [...subtitles].sort((a, b) => a.start - b.start);
            const currentIndex = sortedSubs.findIndex(s => s.id === subId);
            
            dragMaxLeftEnd = 0;
            if (currentIndex > 0) {
                dragMaxLeftEnd = sortedSubs[currentIndex - 1].end;
            }
            
            dragMinRightStart = duration;
            if (currentIndex !== -1 && currentIndex < sortedSubs.length - 1) {
                dragMinRightStart = sortedSubs[currentIndex + 1].start;
            }
        } else {
            dragMaxLeftEnd = 0;
            dragMinRightStart = duration;
        }
        
        if (type === 'playhead') {
            document.body.style.cursor = 'ew-resize';
        } else if (type.startsWith('block-resize')) {
            document.body.style.cursor = 'ew-resize';
        } else if (type === 'block-move') {
            document.body.style.cursor = 'grabbing';
            const block = document.querySelector(`.timeline-block[data-id="${subId}"]`);
            if (block) block.classList.add('grabbing');
            
            // Build the list of selected blocks we are moving
            const idsToMove = selectedSubIds.includes(subId) ? selectedSubIds : [subId];
            
            dragSelectedBlocks = idsToMove.map(id => {
                const sub = subtitles.find(s => s.id === id);
                return {
                    id: id,
                    start: sub.start,
                    end: sub.end,
                    originalLeft: sub.start * pxPerSec,
                    originalWidth: (sub.end - sub.start) * pxPerSec
                };
            });
            
            const nonSelectedSubs = subtitles.filter(s => !idsToMove.includes(s.id));
            
            dragSelectedBlocks.forEach(item => {
                let L = 0;
                nonSelectedSubs.forEach(ns => {
                    if (ns.end <= item.start && ns.end > L) {
                        L = ns.end;
                    }
                });
                
                let R = duration;
                nonSelectedSubs.forEach(ns => {
                    if (ns.start >= item.end && ns.start < R) {
                        R = ns.start;
                    }
                });
                
                item.limitLeft = L;
                item.limitRight = R;
            });
        }
    }
    
    function handleDrag(e) {
        const mouseX = e.clientX;
        const isShift = e.shiftKey;
        
        let dx = mouseX - dragStartMouseX;
        if (isShift && dragType !== 'playhead') {
            dx *= 0.2; // 5x less sensitive for precise adjustment when holding shift
        }
        
        if (dragType === 'playhead') {
            // Calculate absolute position under cursor
            const containerRect = scrollContainer.getBoundingClientRect();
            const relativeMouseX = mouseX - containerRect.left + scrollContainer.scrollLeft;
            const targetTime = Math.max(0, Math.min(duration, relativeMouseX / pxPerSec));
            
            // Update playhead visual position locally and immediately
            updatePlayhead(targetTime);
            emit('seek-throttled', targetTime);
            
        } else if (dragType === 'block-move') {
            if (Math.abs(dx) > 3) {
                dragHasMoved = true;
            }
            
            const sub = subtitles.find(s => s.id === dragSubId);
            if (!sub) return;
            
            let dt = dx / pxPerSec;
            
            // Calculate constraints for the entire group based on individual limits:
            let allowedMinDelta = -Infinity;
            let allowedMaxDelta = Infinity;
            
            dragSelectedBlocks.forEach(item => {
                const minD = item.limitLeft - item.start;
                const maxD = item.limitRight - item.end;
                if (minD > allowedMinDelta) allowedMinDelta = minD;
                if (maxD < allowedMaxDelta) allowedMaxDelta = maxD;
            });
            
            // Apply snapping to the primary dragged block, if snapping threshold is active
            const snapThresholdPx = 8;
            const snapThresholdSecs = isShift ? 0 : (snapThresholdPx / pxPerSec);
            const playheadTime = window.MediaPlayer ? window.MediaPlayer.getCurrentTime() : null;
            
            const draggedItem = dragSelectedBlocks.find(item => item.id === dragSubId);
            if (draggedItem && snapThresholdSecs > 0) {
                let targetStart = draggedItem.start + dt;
                let targetEnd = draggedItem.end + dt;
                let snapped = false;
                
                // Snap dragged block's start to its limitLeft or the playhead
                if (Math.abs(targetStart - draggedItem.limitLeft) < snapThresholdSecs) {
                    targetStart = draggedItem.limitLeft;
                    snapped = true;
                } else if (playheadTime !== null && Math.abs(targetStart - playheadTime) < snapThresholdSecs) {
                    const testDt = playheadTime - draggedItem.start;
                    if (testDt >= allowedMinDelta && testDt <= allowedMaxDelta) {
                        targetStart = playheadTime;
                        snapped = true;
                    }
                }
                
                // Snap dragged block's end to its limitRight or the playhead
                if (!snapped) {
                    if (Math.abs(targetEnd - draggedItem.limitRight) < snapThresholdSecs) {
                        targetEnd = draggedItem.limitRight;
                        targetStart = targetEnd - (draggedItem.end - draggedItem.start);
                        snapped = true;
                    } else if (playheadTime !== null && Math.abs(targetEnd - playheadTime) < snapThresholdSecs) {
                        const testDt = (playheadTime - (draggedItem.end - draggedItem.start)) - draggedItem.start;
                        if (testDt >= allowedMinDelta && testDt <= allowedMaxDelta) {
                            targetEnd = playheadTime;
                            targetStart = targetEnd - (draggedItem.end - draggedItem.start);
                            snapped = true;
                        }
                    }
                }
                
                if (snapped) {
                    dt = targetStart - draggedItem.start;
                }
            }
            
            // Clamp dt to group limits
            dt = Math.max(allowedMinDelta, Math.min(allowedMaxDelta, dt));
            
            // Move all blocks visually in DOM and update local subtitles memory
            dragSelectedBlocks.forEach(item => {
                const itemSub = subtitles.find(s => s.id === item.id);
                if (itemSub) {
                    const newStart = item.start + dt;
                    const newEnd = item.end + dt;
                    
                    const block = document.querySelector(`.timeline-block[data-id="${item.id}"]`);
                    if (block) {
                        block.style.left = `${newStart * pxPerSec}px`;
                    }
                    
                    itemSub.start = newStart;
                    itemSub.end = newEnd;
                }
            });
            
            emit('update-sub-times-group', {
                blocks: dragSelectedBlocks.map(item => {
                    const itemSub = subtitles.find(s => s.id === item.id);
                    return { id: item.id, start: itemSub.start, end: itemSub.end };
                }),
                dragging: true
            });
            
        } else if (dragType === 'block-resize-left') {
            const sub = subtitles.find(s => s.id === dragSubId);
            if (!sub) return;
            
            const originalEnd = sub.end;
            const newLeftPx = Math.max(0, dragStartLeft + dx);
            let newStart = newLeftPx / pxPerSec;
            
            // Snapping to neighboring parts or playhead
            const snapThresholdPx = 8;
            const snapThresholdSecs = isShift ? 0 : (snapThresholdPx / pxPerSec);
            const playheadTime = window.MediaPlayer ? window.MediaPlayer.getCurrentTime() : null;
            const minDurationSecs = 10 / pxPerSec; // 10px minimum width
            
            if (snapThresholdSecs > 0) {
                if (Math.abs(newStart - dragMaxLeftEnd) < snapThresholdSecs) {
                    newStart = dragMaxLeftEnd;
                } else if (playheadTime !== null && Math.abs(newStart - playheadTime) < snapThresholdSecs && playheadTime >= dragMaxLeftEnd && playheadTime <= originalEnd - minDurationSecs) {
                    newStart = playheadTime;
                }
            }
            
            // Enforce constraints to strictly prevent overlapping
            if (newStart < dragMaxLeftEnd) {
                newStart = dragMaxLeftEnd;
            }
            if (newStart > originalEnd - minDurationSecs) {
                newStart = originalEnd - minDurationSecs;
            }
            
            const block = document.querySelector(`.timeline-block[data-id="${dragSubId}"]`);
            if (block) {
                block.style.left = `${newStart * pxPerSec}px`;
                block.style.width = `${(originalEnd - newStart) * pxPerSec}px`;
            }
            
            sub.start = newStart;
            emit('update-sub-times', { id: dragSubId, start: newStart, end: originalEnd, dragging: true });
            
        } else if (dragType === 'block-resize-right') {
            const sub = subtitles.find(s => s.id === dragSubId);
            if (!sub) return;
            
            const originalStart = sub.start;
            const newWidthPx = Math.max(10, dragStartWidth + dx); // min width 10px
            let newEnd = originalStart + (newWidthPx / pxPerSec);
            
            // Snapping to neighboring parts or playhead
            const snapThresholdPx = 8;
            const snapThresholdSecs = isShift ? 0 : (snapThresholdPx / pxPerSec);
            const playheadTime = window.MediaPlayer ? window.MediaPlayer.getCurrentTime() : null;
            const minDurationSecs = 10 / pxPerSec; // 10px minimum width
            
            if (snapThresholdSecs > 0) {
                if (Math.abs(newEnd - dragMinRightStart) < snapThresholdSecs) {
                    newEnd = dragMinRightStart;
                } else if (playheadTime !== null && Math.abs(newEnd - playheadTime) < snapThresholdSecs && playheadTime <= dragMinRightStart && playheadTime >= originalStart + minDurationSecs) {
                    newEnd = playheadTime;
                }
            }
            
            // Enforce constraints to strictly prevent overlapping
            if (newEnd > dragMinRightStart) {
                newEnd = dragMinRightStart;
            }
            if (newEnd < originalStart + minDurationSecs) {
                newEnd = originalStart + minDurationSecs;
            }
            
            const block = document.querySelector(`.timeline-block[data-id="${dragSubId}"]`);
            if (block) {
                block.style.width = `${(newEnd - originalStart) * pxPerSec}px`;
            }
            
            sub.end = newEnd;
            emit('update-sub-times', { id: dragSubId, start: originalStart, end: newEnd, dragging: true });
        }
    }
    
    function endDrag() {
        document.body.style.cursor = 'default';
        
        if (dragType === 'playhead') {
            const playheadLeft = parseFloat(playheadElement.style.left) || 0;
            const finalTime = playheadLeft / pxPerSec;
            emit('seek-final', finalTime);
        } else if (dragType === 'block-move') {
            dragSelectedBlocks.forEach(item => {
                const block = document.querySelector(`.timeline-block[data-id="${item.id}"]`);
                if (block) {
                    block.classList.remove('grabbing');
                }
            });
            
            // Save final changes and refresh sidebar
            emit('update-sub-times-group', {
                blocks: dragSelectedBlocks.map(item => {
                    const itemSub = subtitles.find(s => s.id === item.id);
                    return { id: item.id, start: itemSub.start, end: itemSub.end };
                }),
                dragging: false
            });
            
            // If modifier keys weren't used and we didn't drag, clear others and keep only the clicked one selected
            if (!dragHasMoved && !dragModifierPressed) {
                emit('select', { id: dragSubId, ctrlKey: false, shiftKey: false });
            }
        } else if (dragType.startsWith('block-resize')) {
            const sub = subtitles.find(s => s.id === dragSubId);
            if (sub) {
                const block = document.querySelector(`.timeline-block[data-id="${dragSubId}"]`);
                if (block) {
                    block.classList.remove('grabbing');
                }
                emit('update-sub-times', { id: dragSubId, start: sub.start, end: sub.end, dragging: false });
            }
        }
        
        isDragging = false;
        dragType = null;
        dragSubId = null;
        dragMaxLeftEnd = 0;
        dragMinRightStart = 0;
        dragSelectedBlocks = [];
    }
    
    function setZoom(val, focusOffsetX = null) {
        const oldZoom = pxPerSec;
        pxPerSec = Math.max(minPxPerSec, Math.min(maxPxPerSec, val));
        
        // Adjust scroll position to keep focus under mouse pointer
        if (focusOffsetX !== null && oldZoom !== pxPerSec) {
            const scrollLeft = scrollContainer.scrollLeft;
            const absoluteX = scrollLeft + focusOffsetX;
            const timeAtFocus = absoluteX / oldZoom;
            const newAbsoluteX = timeAtFocus * pxPerSec;
            scrollContainer.scrollLeft = newAbsoluteX - focusOffsetX;
        }
        
        renderRuler();
        renderBlocks();
        renderWaveform();
        updatePlayhead(window.MediaPlayer ? window.MediaPlayer.getCurrentTime() : 0);
    }
    
    function setDuration(dur) {
        duration = dur;
        renderRuler();
        renderBlocks();
        renderWaveform();
    }
    
    function setSubtitles(subs) {
        subtitles = subs;
        renderBlocks();
    }
    
    function setActiveSubtitle(id) {
        activeSubId = id;
        document.querySelectorAll('.timeline-block').forEach(b => {
            if (b.dataset.id === id) {
                b.classList.add('active');
            } else {
                b.classList.remove('active');
            }
        });
    }
    
    function setSelectedSubtitles(ids, activeId) {
        selectedSubIds = ids;
        activeSubId = activeId;
        
        document.querySelectorAll('.timeline-block').forEach(b => {
            const id = b.dataset.id;
            if (id === activeSubId) {
                b.classList.add('active');
            } else {
                b.classList.remove('active');
            }
            
            if (selectedSubIds.includes(id)) {
                b.classList.add('selected');
            } else {
                b.classList.remove('selected');
            }
        });
    }
    
    function renderRuler() {
        if (!rulerElement) return;
        
        const totalWidth = duration * pxPerSec;
        rulerElement.style.width = `${totalWidth}px`;
        tracksElement.style.width = `${totalWidth}px`;
        
        // Remove existing ticks and labels
        rulerElement.innerHTML = '';
        
        // Determine tick intervals dynamically based on zoom
        // 60px/sec: major tick every 5s, minor every 1s
        // 300px/sec: major tick every 1s, minor every 0.1s
        let majorSecInterval = 5;
        let subTickDivisions = 5;
        
        if (pxPerSec < 20) {
            majorSecInterval = 30;
            subTickDivisions = 6;
        } else if (pxPerSec < 40) {
            majorSecInterval = 10;
            subTickDivisions = 10;
        } else if (pxPerSec > 120) {
            majorSecInterval = 1;
            subTickDivisions = 10;
        } else if (pxPerSec > 200) {
            majorSecInterval = 0.5;
            subTickDivisions = 5;
        }
        
        const tickWidth = majorSecInterval / subTickDivisions;
        const totalTicks = Math.ceil(duration / tickWidth);
        
        const fragment = document.createDocumentFragment();
        
        for (let i = 0; i <= totalTicks; i++) {
            const secs = i * tickWidth;
            if (secs > duration) break;
            
            const isMajor = Math.abs(secs % majorSecInterval) < 0.001;
            const x = secs * pxPerSec;
            
            const tick = document.createElement('div');
            tick.className = `ruler-tick ${isMajor ? 'major' : 'minor'}`;
            tick.style.left = `${x}px`;
            fragment.appendChild(tick);
            
            if (isMajor) {
                const label = document.createElement('div');
                label.className = 'ruler-time-label';
                label.style.left = `${x}px`;
                label.textContent = formatRulerTime(secs);
                fragment.appendChild(label);
            }
        }
        
        rulerElement.appendChild(fragment);
    }
    
    function formatRulerTime(secs) {
        const m = Math.floor(secs / 60);
        const s = Math.floor(secs % 60);
        const ms = Math.floor((secs % 1) * 10);
        
        if (pxPerSec > 120) {
            return `${m}:${String(s).padStart(2, '0')}.${ms}`;
        }
        return `${m}:${String(s).padStart(2, '0')}`;
    }
    
    function renderBlocks() {
        if (!subtitleTrack) return;
        
        subtitleTrack.innerHTML = '';
        const fragment = document.createDocumentFragment();
        
        subtitles.forEach(sub => {
            const startX = sub.start * pxPerSec;
            const width = (sub.end - sub.start) * pxPerSec;
            
            const block = document.createElement('div');
            block.className = 'timeline-block';
            if (sub.id === activeSubId) {
                block.classList.add('active');
            }
            if (selectedSubIds.includes(sub.id)) {
                block.classList.add('selected');
            }
            block.dataset.id = sub.id;
            block.style.left = `${startX}px`;
            block.style.width = `${width}px`;
            
            // Clean subtitle text for visual display (remove breaks)
            const cleanText = sub.text.replace(/\n/g, ' ');
            block.textContent = cleanText;
            
            // Add resize handles
            const leftHandle = document.createElement('div');
            leftHandle.className = 'resize-handle left';
            
            const rightHandle = document.createElement('div');
            rightHandle.className = 'resize-handle right';
            
            block.appendChild(leftHandle);
            block.appendChild(rightHandle);
            
            fragment.appendChild(block);
        });
        
        subtitleTrack.appendChild(fragment);
    }
    
    function updatePlayhead(time) {
        if (!playheadElement || !playheadHandle) return;
        
        const x = time * pxPerSec;
        playheadElement.style.left = `${x}px`;
        playheadHandle.style.left = `${x}px`;
        
        // Auto scroll timeline container to keep playhead in view when playing
        if (window.MediaPlayer && window.MediaPlayer.isPlaying() && !isDragging) {
            const containerWidth = scrollContainer.clientWidth;
            const currentScroll = scrollContainer.scrollLeft;
            const padding = 100; // Keep 100px padding from right edge
            
            if (x > currentScroll + containerWidth - padding) {
                scrollContainer.scrollLeft = x - containerWidth / 2;
            } else if (x < currentScroll) {
                scrollContainer.scrollLeft = Math.max(0, x - padding);
            }
        }
    }
    
    function isPlayheadDragging() {
        return isDragging && dragType === 'playhead';
    }
    
    async function loadAudioWaveform(url, filename) {
        console.log("loadAudioWaveform triggered for:", url);
        if (!url) {
            audioPeaks = null;
            currentWaveformUrl = null;
            clearWaveformCanvas();
            setWaveformStatus("");
            return;
        }
        
        currentWaveformUrl = url;
        setWaveformStatus("Loading audio track...");
        clearWaveformCanvas();
        
        try {
            console.log("Fetching media data for timeline waveform...");
            const response = await fetch(url);
            if (!response.ok) throw new Error("Failed to load file: " + response.statusText);
            const arrayBuffer = await response.arrayBuffer();
            console.log("Media data fetched. Size:", arrayBuffer.byteLength, "bytes");
            
            // Abort if another file was loaded in the meantime
            if (currentWaveformUrl !== url) {
                console.log("Abort: Loaded URL changed during download.");
                return;
            }
            
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            const audioCtx = new AudioContextClass();
            
            setWaveformStatus("Decoding waveform...");
            console.log("Decoding audio data buffer...");
            
            let audioBuffer;
            try {
                audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
                console.log("Audio decoded successfully. Channels:", audioBuffer.numberOfChannels, "Duration:", audioBuffer.duration, "s");
            } catch (decodeErr) {
                console.error("Browser native audio decoding failed:", decodeErr);
                throw decodeErr;
            }
            
            audioCtx.close();
            
            if (currentWaveformUrl !== url) {
                console.log("Abort: Loaded URL changed during decode.");
                return;
            }
            
            setWaveformStatus("Generating peaks...");
            audioPeaks = downsampleAudio(audioBuffer, samplesPerSec);
            console.log("Downsampled audio peaks. Count:", audioPeaks.length);
            
            setWaveformStatus(""); // Ready
            renderWaveform();
        } catch (err) {
            console.error("Waveform rendering failed:", err);
            if (currentWaveformUrl === url) {
                setWaveformStatus("Waveform unavailable");
                audioPeaks = null;
                clearWaveformCanvas();
            }
        }
    }
    
    function downsampleAudio(audioBuffer, samplesPerSec) {
        const channelData = audioBuffer.getChannelData(0);
        const sampleRate = audioBuffer.sampleRate;
        const duration = audioBuffer.duration;
        
        const totalOutputSamples = Math.ceil(duration * samplesPerSec);
        const samplesPerBucket = Math.max(1, Math.floor(channelData.length / totalOutputSamples));
        const peaks = new Float32Array(totalOutputSamples);
        
        for (let i = 0; i < totalOutputSamples; i++) {
            const startIdx = Math.floor(i * samplesPerBucket);
            const endIdx = Math.min(channelData.length, startIdx + samplesPerBucket);
            
            let maxVal = 0;
            for (let j = startIdx; j < endIdx; j++) {
                const val = Math.abs(channelData[j]);
                if (val > maxVal) {
                    maxVal = val;
                }
            }
            peaks[i] = maxVal;
        }
        
        return peaks;
    }
    
    function renderWaveform() {
        if (!waveformCanvas || !audioPeaks) return;
        
        const ctx = waveformCanvas.getContext('2d');
        const width = duration * pxPerSec;
        const height = waveformCanvas.clientHeight || 72;
        
        waveformCanvas.width = width;
        waveformCanvas.height = height;
        
        ctx.clearRect(0, 0, width, height);
        
        const centerY = height / 2;
        
        // 1. Draw Zero-Level Baseline (through the center)
        ctx.beginPath();
        ctx.moveTo(0, centerY);
        ctx.lineTo(width, centerY);
        ctx.strokeStyle = '#0059b3'; // Darker blue baseline
        ctx.lineWidth = 1.5;
        ctx.stroke();
        
        // 2. Draw Digital Waveform Columns (Crisp, spikier texture)
        ctx.fillStyle = '#0084ff'; // Bright audio blue
        
        const barWidth = 1; // High detail: 1px thin lines
        const gap = 1;      // 1px gap
        const stride = barWidth + gap; // 2px stride (double density)
        
        for (let x = 0; x < width; x += stride) {
            const time = x / pxPerSec;
            const peakIdx = Math.floor(time * samplesPerSec);
            
            let peak = 0;
            if (peakIdx >= 0 && peakIdx < audioPeaks.length) {
                peak = audioPeaks[peakIdx];
            }
            
            const amplitude = Math.max(0.015, peak);
            // Math.round ensures crisp drawing on integer pixel boundaries (no subpixel blur)
            const peakHeight = Math.round(Math.min(height * 0.43, amplitude * height * 0.78));
            
            const y = centerY - peakHeight;
            const barHeight = peakHeight * 2;
            
            ctx.fillRect(x, y, barWidth, barHeight);
        }
    }
    
    function clearWaveformCanvas() {
        if (!waveformCanvas) return;
        waveformCanvas.width = 0;
    }
    
    function setWaveformStatus(msg) {
        if (!waveformStatus) return;
        waveformStatus.textContent = msg;
        if (msg) {
            waveformStatus.style.display = 'block';
        } else {
            waveformStatus.style.display = 'none';
        }
    }
    
    return {
        init: init,
        on: on,
        setZoom: setZoom,
        getZoom: function() { return pxPerSec; },
        setDuration: setDuration,
        setSubtitles: setSubtitles,
        setActiveSubtitle: setActiveSubtitle,
        setSelectedSubtitles: setSelectedSubtitles,
        updatePlayhead: updatePlayhead,
        isPlayheadDragging: isPlayheadDragging,
        getPxPerSec: function() { return pxPerSec; },
        loadAudioWaveform: loadAudioWaveform
    };
})();
