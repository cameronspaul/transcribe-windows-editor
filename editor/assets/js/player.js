/**
 * Media Player Controller
 */
window.MediaPlayer = (function() {
    let mediaElement = null;
    let visualizerContainer = null;
    let visualizerCanvas = null;
    let canvasCtx = null;
    let audioCtx = null;
    let analyser = null;
    let sourceNode = null;
    let animationFrameId = null;
    let callbacks = {};
    let isAudioOnly = false;
    
    function init(videoElementId, visualizerId, canvasId) {
        mediaElement = document.getElementById(videoElementId);
        visualizerContainer = document.getElementById(visualizerId);
        visualizerCanvas = document.getElementById(canvasId);
        if (visualizerCanvas) {
            canvasCtx = visualizerCanvas.getContext('2d');
        }
        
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
        mediaElement.addEventListener('timeupdate', () => {
            emit('timeupdate', mediaElement.currentTime);
        });
        
        mediaElement.addEventListener('durationchange', () => {
            emit('durationchange', mediaElement.duration);
        });
        
        mediaElement.addEventListener('play', () => {
            emit('play');
            startVisualizer();
        });
        
        mediaElement.addEventListener('pause', () => {
            emit('pause');
            stopVisualizer();
        });
        
        mediaElement.addEventListener('volumechange', () => {
            emit('volumechange', {
                volume: mediaElement.volume,
                muted: mediaElement.muted
            });
        });
        
        mediaElement.addEventListener('ended', () => {
            emit('ended');
            stopVisualizer();
        });
    }
    
    function loadMedia(url, filename) {
        // Detect if it is audio only based on file extension
        const audioExtensions = ['.mp3', '.m4a', '.wav', '.ogg'];
        isAudioOnly = audioExtensions.some(ext => filename.toLowerCase().endsWith(ext));
        
        stopVisualizer();
        
        mediaElement.src = url;
        mediaElement.load();
        
        if (isAudioOnly) {
            visualizerContainer.style.display = 'flex';
            mediaElement.style.display = 'none';
            resizeCanvas();
        } else {
            visualizerContainer.style.display = 'none';
            mediaElement.style.display = 'block';
        }
    }
    
    function play() {
        if (mediaElement.src) {
            mediaElement.play().catch(err => {
                console.log("Playback error, waiting for interaction:", err);
            });
        }
    }
    
    function pause() {
        mediaElement.pause();
    }
    
    function togglePlay() {
        if (mediaElement.paused) {
            play();
        } else {
            pause();
        }
    }
    
    function seek(seconds) {
        if (mediaElement.duration) {
            let target = seconds;
            if (target < 0) target = 0;
            if (target > mediaElement.duration) target = mediaElement.duration;
            mediaElement.currentTime = target;
        }
    }
    
    function stepBackward(seconds = 5) {
        seek(mediaElement.currentTime - seconds);
    }
    
    function stepForward(seconds = 5) {
        seek(mediaElement.currentTime + seconds);
    }
    
    function setVolume(volume) {
        mediaElement.volume = Math.max(0, Math.min(1, volume));
    }
    
    function getVolume() {
        return mediaElement.volume;
    }
    
    function getCurrentTime() {
        return mediaElement.currentTime;
    }
    
    function getDuration() {
        return mediaElement.duration || 0;
    }
    
    function isPlaying() {
        return !mediaElement.paused;
    }
    
    // --- Web Audio Visualizer ---
    
    function initAudioContext() {
        if (audioCtx) return;
        
        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            audioCtx = new AudioContextClass();
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            
            sourceNode = audioCtx.createMediaElementSource(mediaElement);
            sourceNode.connect(analyser);
            analyser.connect(audioCtx.destination);
        } catch (e) {
            console.error("Web Audio API not supported or blocked: ", e);
        }
    }
    
    function resizeCanvas() {
        if (!visualizerCanvas) return;
        const rect = visualizerContainer.getBoundingClientRect();
        visualizerCanvas.width = rect.width;
        visualizerCanvas.height = rect.height;
    }
    
    function startVisualizer() {
        if (!isAudioOnly || !visualizerCanvas) return;
        
        // Setup context on first user play interaction
        initAudioContext();
        
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
        
        if (animationFrameId) {
            cancelAnimationFrame(animationFrameId);
        }
        
        resizeCanvas();
        drawVisualizer();
    }
    
    function stopVisualizer() {
        if (animationFrameId) {
            cancelAnimationFrame(animationFrameId);
            animationFrameId = null;
        }
        
        // Clear canvas to dark gradient
        if (canvasCtx && visualizerCanvas) {
            const w = visualizerCanvas.width;
            const h = visualizerCanvas.height;
            canvasCtx.clearRect(0, 0, w, h);
            
            const gradient = canvasCtx.createRadialGradient(w/2, h/2, 0, w/2, h/2, Math.max(w, h)/2);
            gradient.addColorStop(0, '#1a1c24');
            gradient.addColorStop(1, '#0c0d12');
            canvasCtx.fillStyle = gradient;
            canvasCtx.fillRect(0, 0, w, h);
        }
    }
    
    function drawVisualizer() {
        if (!isAudioOnly || !visualizerCanvas) return;
        
        animationFrameId = requestAnimationFrame(drawVisualizer);
        
        const w = visualizerCanvas.width;
        const h = visualizerCanvas.height;
        
        // Setup base background
        const bgGradient = canvasCtx.createRadialGradient(w/2, h/2, 0, w/2, h/2, Math.max(w, h)/2);
        bgGradient.addColorStop(0, '#1a1c24');
        bgGradient.addColorStop(1, '#0c0d12');
        canvasCtx.fillStyle = bgGradient;
        canvasCtx.fillRect(0, 0, w, h);
        
        let dataArray = [];
        let bufferLength = 64;
        
        if (analyser) {
            bufferLength = analyser.frequencyBinCount;
            dataArray = new Uint8Array(bufferLength);
            analyser.getByteFrequencyData(dataArray);
        } else {
            // Mock visualization values if audio context failed
            bufferLength = 64;
            dataArray = new Array(bufferLength);
            const time = Date.now() * 0.004;
            for (let i = 0; i < bufferLength; i++) {
                dataArray[i] = Math.max(0, Math.sin(time + i * 0.1) * 60 + 80 + Math.sin(time * 2.3 + i * 0.3) * 30);
            }
        }
        
        // Draw elegant symmetric wave
        const barWidth = (w / bufferLength) * 1.8;
        let barHeight;
        let x = 0;
        
        canvasCtx.save();
        canvasCtx.shadowBlur = 15;
        canvasCtx.shadowColor = 'rgba(0, 240, 255, 0.4)';
        
        // We will draw it mirrored in the center
        const centerY = h / 2;
        
        for (let i = 0; i < bufferLength; i++) {
            // scale down standard audio bytes (0-255)
            const value = analyser ? (dataArray[i] / 255) : (dataArray[i] / 200);
            barHeight = value * (h * 0.5); // max half screen height
            if (barHeight < 4) barHeight = 4;
            
            // Neon gradient style for the frequencies
            const barGradient = canvasCtx.createLinearGradient(0, centerY - barHeight, 0, centerY + barHeight);
            barGradient.addColorStop(0, '#00f0ff');
            barGradient.addColorStop(0.5, '#a200ff');
            barGradient.addColorStop(1, '#00f0ff');
            
            canvasCtx.fillStyle = barGradient;
            
            // Mirror left and right from center
            const halfW = w / 2;
            const blockX1 = halfW + x;
            const blockX2 = halfW - x - barWidth;
            
            // Draw rounded bars
            drawRoundedRect(canvasCtx, blockX1, centerY - barHeight/2, barWidth - 2, barHeight, 3);
            drawRoundedRect(canvasCtx, blockX2, centerY - barHeight/2, barWidth - 2, barHeight, 3);
            
            x += barWidth;
            if (x > halfW) break;
        }
        canvasCtx.restore();
    }
    
    function drawRoundedRect(ctx, x, y, width, height, radius) {
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + width - radius, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
        ctx.lineTo(x + width, y + height - radius);
        ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
        ctx.lineTo(x + radius, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
        ctx.fill();
    }
    
    return {
        init: init,
        on: on,
        loadMedia: loadMedia,
        play: play,
        pause: pause,
        togglePlay: togglePlay,
        seek: seek,
        stepBackward: stepBackward,
        stepForward: stepForward,
        setVolume: setVolume,
        getVolume: getVolume,
        getCurrentTime: getCurrentTime,
        getDuration: getDuration,
        isPlaying: isPlaying,
        isAudioOnly: function() { return isAudioOnly; }
    };
})();
