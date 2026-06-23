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
                emit('select', subId);
                return;
            }
            
            // Check if clicking a subtitle block body to drag or select
            const block = e.target.closest('.timeline-block');
            if (block) {
                e.stopPropagation();
                const subId = block.dataset.id;
                const left = parseFloat(block.style.left);
                const width = parseFloat(block.style.width);
                
                startDrag('block-move', subId, clientX, left, width);
                emit('select', subId);
                return;
            }
            
            // Clicked empty tracks area -> Seek playhead
            if (tracksElement.contains(e.target)) {
                const targetTime = clickX / pxPerSec;
                updatePlayhead(targetTime);
                emit('seek-throttled', targetTime);
                // Also trigger drag for playhead to make it scrubbable
                startDrag('playhead', null, clientX);
            }
        });
        
        // Global Mouse Move and Mouse Up (attached to window for out-of-bounds drag reliability)
        window.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            handleDrag(e);
        });
        
        window.addEventListener('mouseup', () => {
            if (!isDragging) return;
            endDrag();
        });
    }
    
    function startDrag(type, subId, mouseX, currentLeftVal = 0, currentWidthVal = 0) {
        isDragging = true;
        dragType = type;
        dragSubId = subId;
        dragStartMouseX = mouseX;
        dragStartLeft = currentLeftVal;
        dragStartWidth = currentWidthVal;
        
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
            const sub = subtitles.find(s => s.id === dragSubId);
            if (!sub) return;
            
            const subDuration = sub.end - sub.start;
            const newLeftPx = Math.max(0, dragStartLeft + dx);
            let newStart = newLeftPx / pxPerSec;
            let newEnd = newStart + subDuration;
            
            // Snapping to neighboring parts or playhead
            const snapThresholdPx = 8;
            const snapThresholdSecs = isShift ? 0 : (snapThresholdPx / pxPerSec);
            const playheadTime = window.MediaPlayer ? window.MediaPlayer.getCurrentTime() : null;
            
            if (snapThresholdSecs > 0) {
                if (Math.abs(newStart - dragMaxLeftEnd) < snapThresholdSecs) {
                    newStart = dragMaxLeftEnd;
                    newEnd = newStart + subDuration;
                } else if (playheadTime !== null && Math.abs(newStart - playheadTime) < snapThresholdSecs && playheadTime >= dragMaxLeftEnd && playheadTime + subDuration <= dragMinRightStart) {
                    newStart = playheadTime;
                    newEnd = newStart + subDuration;
                } else if (Math.abs(newEnd - dragMinRightStart) < snapThresholdSecs) {
                    newEnd = dragMinRightStart;
                    newStart = newEnd - subDuration;
                } else if (playheadTime !== null && Math.abs(newEnd - playheadTime) < snapThresholdSecs && playheadTime - subDuration >= dragMaxLeftEnd && playheadTime <= dragMinRightStart) {
                    newEnd = playheadTime;
                    newStart = newEnd - subDuration;
                }
            }
            
            // Enforce constraints to strictly prevent overlapping
            if (newStart < dragMaxLeftEnd) {
                newStart = dragMaxLeftEnd;
                newEnd = newStart + subDuration;
            }
            if (newEnd > dragMinRightStart) {
                newEnd = dragMinRightStart;
                newStart = newEnd - subDuration;
            }
            
            // Visually update block in DOM instantly
            const block = document.querySelector(`.timeline-block[data-id="${dragSubId}"]`);
            if (block) {
                block.style.left = `${newStart * pxPerSec}px`;
            }
            
            // Temporarily update timestamps in local memory
            sub.start = newStart;
            sub.end = newEnd;
            
            emit('update-sub-times', { id: dragSubId, start: newStart, end: newEnd, dragging: true });
            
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
        } else if (dragType === 'block-move' || dragType.startsWith('block-resize')) {
            const sub = subtitles.find(s => s.id === dragSubId);
            if (sub) {
                const block = document.querySelector(`.timeline-block[data-id="${dragSubId}"]`);
                if (block) {
                    block.classList.remove('grabbing');
                }
                // Save final changes and refresh sidebar
                emit('update-sub-times', { id: dragSubId, start: sub.start, end: sub.end, dragging: false });
            }
        }
        
        isDragging = false;
        dragType = null;
        dragSubId = null;
        dragMaxLeftEnd = 0;
        dragMinRightStart = 0;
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
        updatePlayhead: updatePlayhead,
        isPlayheadDragging: isPlayheadDragging,
        getPxPerSec: function() { return pxPerSec; },
        loadAudioWaveform: loadAudioWaveform
    };
})();
