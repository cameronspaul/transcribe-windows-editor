/**
 * SRT (SubRip Subtitle) Parser & Writer Utility
 */
window.SRT = (function() {
    
    /**
     * Parse seconds from HH:MM:SS,mmm or HH:MM:SS.mmm
     * @param {string} timeStr 
     * @returns {number} seconds
     */
    function parseTime(timeStr) {
        if (!timeStr) return 0;
        timeStr = timeStr.trim().replace(',', '.');
        const parts = timeStr.split(':');
        if (parts.length < 3) return 0;
        
        const hrs = parseFloat(parts[0]) || 0;
        const mins = parseFloat(parts[1]) || 0;
        const secs = parseFloat(parts[2]) || 0;
        
        return (hrs * 3600) + (mins * 60) + secs;
    }

    /**
     * Format seconds to HH:MM:SS,mmm
     * @param {number} totalSeconds 
     * @returns {string} SRT timestamp
     */
    function formatTime(totalSeconds) {
        if (isNaN(totalSeconds) || totalSeconds < 0) totalSeconds = 0;
        
        const hrs = Math.floor(totalSeconds / 3600);
        const mins = Math.floor((totalSeconds % 3600) / 60);
        const secs = Math.floor(totalSeconds % 60);
        const ms = Math.round((totalSeconds % 1) * 1000);
        
        const hrsStr = String(hrs).padStart(2, '0');
        const minsStr = String(mins).padStart(2, '0');
        const secsStr = String(secs).padStart(2, '0');
        const msStr = String(ms).padStart(3, '0').slice(0, 3);
        
        return `${hrsStr}:${minsStr}:${secsStr},${msStr}`;
    }

    /**
     * Parses an SRT file content string
     * @param {string} srtText 
     * @returns {Array<Object>} List of subtitles
     */
    function parse(srtText) {
        if (!srtText) return [];
        
        // Normalize line endings
        const normalizedText = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        
        // Split by empty lines
        const rawBlocks = normalizedText.split(/\n\s*\n/);
        const subtitles = [];
        let idCounter = 1;
        
        for (const block of rawBlocks) {
            const lines = block.split('\n').map(line => line.trim()).filter(line => line !== "");
            if (lines.length < 2) continue;
            
            // Check if first line is index. If not, it might be timestamps (missing index)
            let index = parseInt(lines[0], 10);
            let timestampLineIndex = 1;
            
            if (isNaN(index)) {
                // First line might be timestamp itself
                index = idCounter;
                timestampLineIndex = 0;
            }
            
            const timestampLine = lines[timestampLineIndex];
            if (!timestampLine || !timestampLine.includes('-->')) continue;
            
            const [startStr, endStr] = timestampLine.split('-->');
            if (!startStr || !endStr) continue;
            
            const start = parseTime(startStr);
            const end = parseTime(endStr);
            
            // Text contents are all lines after the timestamp line
            const textLines = lines.slice(timestampLineIndex + 1);
            const text = textLines.join('\n');
            
            subtitles.push({
                id: `sub-${idCounter++}`, // Unique ID for DOM manipulation
                index: index,
                start: start,
                end: end,
                text: text
            });
        }
        
        // Sort subtitles by start time just in case
        subtitles.sort((a, b) => a.start - b.start);
        
        // Re-index to ensure sequential integers
        subtitles.forEach((sub, i) => {
            sub.index = i + 1;
        });
        
        return subtitles;
    }

    /**
     * Converts subtitle objects back to an SRT file content string
     * @param {Array<Object>} subtitles 
     * @returns {string} SRT text
     */
    function stringify(subtitles) {
        if (!subtitles || subtitles.length === 0) return '';
        
        // Sort by start time before exporting
        const sorted = [...subtitles].sort((a, b) => a.start - b.start);
        
        return sorted.map((sub, index) => {
            const srtIndex = index + 1;
            const startStr = formatTime(sub.start);
            const endStr = formatTime(sub.end);
            return `${srtIndex}\n${startStr} --> ${endStr}\n${sub.text}`;
        }).join('\n\n') + '\n';
    }

    return {
        parse: parse,
        stringify: stringify,
        parseTime: parseTime,
        formatTime: formatTime
    };

})();
