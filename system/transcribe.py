#!/usr/bin/env python3
import os
import sys

# Windows DLL loader for pip-installed nvidia packages (CUDA 12)
if sys.platform == "win32":
    try:
        import site
        site_dirs = []
        venv_site = os.path.normpath(os.path.join(os.path.dirname(sys.executable), "..", "Lib", "site-packages"))
        if os.path.isdir(venv_site):
            site_dirs.append(venv_site)
        try:
            user_site = site.getusersitepackages()
            if os.path.isdir(user_site):
                site_dirs.append(user_site)
        except Exception:
            pass
            
        for site_dir in site_dirs:
            for pkg_subpath in ["nvidia/cuda_runtime", "nvidia/cublas", "nvidia/cudnn", "nvidia/cufft"]:
                bin_path = os.path.normpath(os.path.join(site_dir, pkg_subpath, "bin"))
                if os.path.isdir(bin_path):
                    os.add_dll_directory(bin_path)
    except Exception:
        pass

import subprocess
import urllib.request
import argparse
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(SCRIPT_DIR, "models")
VAD_MODEL_PATH = os.path.join(MODELS_DIR, "silero_vad.onnx")
ASR_MODEL_DIR = os.path.join(MODELS_DIR, "parakeet-tdt-0.6b-v3")

def check_dependencies():
    missing = []
    try:
        import numpy
    except ImportError:
        missing.append("numpy")
    try:
        import huggingface_hub
    except ImportError:
        missing.append("huggingface-hub")
    try:
        import sherpa_onnx
    except ImportError:
        missing.append("sherpa-onnx")
        
    if missing:
        print("Error: Missing required Python packages.")
        print(f"Please install them by running: pip install {' '.join(missing)}")
        print("Or run the setup portion of transcribe.bat.")
        sys.exit(1)

def check_ffmpeg():
    local_ffmpeg = os.path.normpath(os.path.join(SCRIPT_DIR, "bin", "ffmpeg.exe"))
    if os.path.exists(local_ffmpeg):
        return
        
    try:
        subprocess.run(["ffmpeg", "-version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    except (subprocess.CalledProcessError, FileNotFoundError):
        print("Error: FFmpeg is not installed or not in your system PATH.")
        print("Please install FFmpeg, add it to your PATH, or run setup.bat to download it automatically.")
        sys.exit(1)

def download_with_progress(url: str, dest_path: str, desc: str):
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    print(f"Downloading {desc}...")
    
    def progress_callback(count, block_size, total_size):
        percent = int(count * block_size * 100 / total_size)
        percent = min(100, percent)
        downloaded = count * block_size / 1024 / 1024
        total = total_size / 1024 / 1024
        sys.stdout.write(f"\rProgress: {percent}% [{downloaded:.1f} MB / {total:.1f} MB]")
        sys.stdout.flush()
        
    try:
        urllib.request.urlretrieve(url, dest_path, reporthook=progress_callback)
        print("\nDownload completed successfully!")
    except Exception as e:
        print(f"\nError downloading {desc}: {e}")
        sys.exit(1)

def ensure_models():
    # 1. Ensure VAD Model exists
    if not os.path.exists(VAD_MODEL_PATH):
        print("Silero VAD model not found.")
        url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
        download_with_progress(url, VAD_MODEL_PATH, "Silero VAD model")
        
    # 2. Ensure ASR Model exists
    required_files = ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt", "encoder.weights"]
    model_missing = False
    for f in required_files:
        if not os.path.exists(os.path.join(ASR_MODEL_DIR, f)):
            model_missing = True
            break
            
    if model_missing:
        print("\nNVIDIA Parakeet-TDT 0.6B v3 model files not found locally.")
        print("Downloading from Hugging Face Hub (this will take a few minutes, ~600MB)...")
        try:
            from huggingface_hub import snapshot_download
            snapshot_download(
                repo_id="csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3",
                local_dir=ASR_MODEL_DIR,
                local_dir_use_symlinks=False
            )
            print("ASR model downloaded successfully!")
        except Exception as e:
            print(f"Error downloading ASR model: {e}")
            sys.exit(1)

def load_audio(file_path: str, target_sr: int = 16000):
    print(f"Extracting and resampling audio from: {os.path.basename(file_path)}")
    local_ffmpeg = os.path.normpath(os.path.join(SCRIPT_DIR, "bin", "ffmpeg.exe"))
    ffmpeg_exe = local_ffmpeg if os.path.exists(local_ffmpeg) else "ffmpeg"
    cmd = [
        ffmpeg_exe,
        "-v", "quiet",
        "-i", file_path,
        "-f", "f32le",
        "-acodec", "pcm_f32le",
        "-ar", str(target_sr),
        "-ac", "1",
        "-"
    ]
    try:
        import numpy as np
        process = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        stdout, stderr = process.communicate()
        
        if process.returncode != 0:
            print(f"FFmpeg error: {stderr.decode('utf-8', errors='ignore')}")
            raise RuntimeError("ffmpeg failed to process the file.")
            
        return np.frombuffer(stdout, dtype=np.float32)
    except Exception as e:
        print(f"Error reading audio: {e}")
        sys.exit(1)

def contains_cjk(text: str) -> bool:
    for char in text:
        if '\u4e00' <= char <= '\u9fff':
            return True
    return False

def parse_tokens_to_words(tokens, timestamps):
    has_cjk = any(contains_cjk(t) for t in tokens)
    words = []
    current_word = ""
    word_start = None
    
    for token, timestamp in zip(tokens, timestamps):
        token_clean = token.strip()
        if not token_clean:
            continue
            
        if has_cjk:
            token_clean = token_clean.replace(" ", "").replace(" ", "")
            if token_clean:
                words.append({
                    "word": token_clean,
                    "start": timestamp,
                    "end": timestamp + 0.30
                })
            continue
            
        is_continuation = token_clean.startswith("##")
        if is_continuation:
            token_clean = token_clean[2:]
            
        starts_with_space = token.startswith(" ") or token.startswith(" ")
        
        if starts_with_space:
            if current_word:
                words.append({
                    "word": current_word,
                    "start": word_start,
                    "end": timestamp
                })
            current_word = token.replace(" ", "").replace(" ", "").strip()
            word_start = timestamp
        elif is_continuation:
            current_word += token_clean
        else:
            if not current_word:
                current_word = token_clean
                word_start = timestamp
            elif token_clean in [".", ",", "!", "?", "'", '"', "-", ";", ":"]:
                current_word += token_clean
            else:
                current_word += token_clean
                
    if not has_cjk and current_word:
        words.append({
            "word": current_word,
            "start": word_start,
            "end": word_start + 0.35
        })
        
    return words

def group_words_into_segments(words, max_chars=35, max_words=6, max_duration=2.5, max_gap=1.0):
    segments = []
    current_segment = []
    
    for word_info in words:
        word = word_info["word"]
        start = word_info["start"]
        end = word_info["end"]
        
        if not current_segment:
            current_segment.append(word_info)
            continue
            
        prev_word = current_segment[-1]
        seg_text = " ".join([w["word"] for w in current_segment]) + " " + word
        
        if (len(seg_text) > max_chars or 
            len(current_segment) >= max_words or 
            (end - current_segment[0]["start"]) > max_duration or 
            (start - prev_word["end"]) > max_gap):
            
            segments.append({
                "text": " ".join([w["word"] for w in current_segment]),
                "start": current_segment[0]["start"],
                "end": prev_word["end"]
            })
            current_segment = [word_info]
        else:
            current_segment.append(word_info)
            
    if current_segment:
        segments.append({
            "text": " ".join([w["word"] for w in current_segment]),
            "start": current_segment[0]["start"],
            "end": current_segment[-1]["end"]
        })
        
    return segments

def format_srt_time(seconds: float) -> str:
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    millis = int(round((seconds - int(seconds)) * 1000))
    if millis == 1000:
        secs += 1
        millis = 0
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"

def write_srt(segments, output_file):
    with open(output_file, "w", encoding="utf-8") as f:
        for idx, seg in enumerate(segments, 1):
            f.write(f"{idx}\n")
            start_str = format_srt_time(seg["start"])
            end_str = format_srt_time(seg["end"])
            f.write(f"{start_str} --> {end_str}\n")
            f.write(f"{seg['text']}\n\n")

def main():
    parser = argparse.ArgumentParser(description="Transcribe audio/video to SRT using NVIDIA Parakeet-TDT 0.6B v3 and CUDA acceleration.")
    parser.add_argument("input_file", help="Path to the mp4 or mp3 file to transcribe.")
    parser.add_argument("--max-words", type=int, default=5, help="Max words per subtitle line (TikTok default: 5)")
    parser.add_argument("--max-chars", type=int, default=30, help="Max characters per subtitle line (TikTok default: 30)")
    parser.add_argument("--force-cpu", action="store_true", help="Force running on CPU instead of GPU/CUDA")
    parser.add_argument("--output-dir", help="Directory to save the SRT file. Defaults to 'output' in the project root.")
    args = parser.parse_args()
    
    check_dependencies()
    check_ffmpeg()
    ensure_models()
    
    import numpy as np
    import sherpa_onnx
    
    # 1. Load Audio
    audio = load_audio(args.input_file, target_sr=16000)
    
    # 2. Setup VAD
    print("Initializing Voice Activity Detector...")
    vad_config = sherpa_onnx.VadModelConfig()
    vad_config.silero_vad.model = VAD_MODEL_PATH
    vad_config.silero_vad.threshold = 0.5
    vad_config.silero_vad.min_silence_duration = 0.25
    vad_config.silero_vad.min_speech_duration = 0.20
    vad_config.sample_rate = 16000
    
    vad = sherpa_onnx.VoiceActivityDetector(vad_config, buffer_size_in_seconds=120)
    
    # 3. Setup ASR Model (CUDA first, with fallback to CPU)
    encoder_path = os.path.join(ASR_MODEL_DIR, "encoder.onnx")
    decoder_path = os.path.join(ASR_MODEL_DIR, "decoder.onnx")
    joiner_path = os.path.join(ASR_MODEL_DIR, "joiner.onnx")
    tokens_path = os.path.join(ASR_MODEL_DIR, "tokens.txt")
    
    recognizer = None
    if not args.force_cpu:
        try:
            print("Initializing NVIDIA Parakeet-TDT ASR with CUDA support...")
            recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
                encoder=encoder_path,
                decoder=decoder_path,
                joiner=joiner_path,
                tokens=tokens_path,
                num_threads=4,
                decoding_method="modified_beam_search",
                provider="cuda",
                model_type="nemo_transducer"
            )
            print("Successfully loaded model with CUDA GPU acceleration!")
        except Exception as e:
            print(f"Warning: CUDA initialization failed ({e}).")
            print("Falling back to CPU mode...")
            
    if recognizer is None:
        print("Initializing NVIDIA Parakeet-TDT ASR on CPU...")
        recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=encoder_path,
            decoder=decoder_path,
            joiner=joiner_path,
            tokens=tokens_path,
            num_threads=4,
            decoding_method="modified_beam_search",
            provider="cpu",
            model_type="nemo_transducer"
        )
        print("Model loaded on CPU successfully.")
        
    # 4. Detect speech segments using VAD
    print("Detecting speech segments...")
    start_time = time.time()
    
    # Process waveform in chunks of 512 samples to satisfy VAD windowing
    window_size = 512
    segments = []
    
    for i in range(0, len(audio), window_size):
        chunk = audio[i:i+window_size]
        if len(chunk) < window_size:
            chunk = np.pad(chunk, (0, window_size - len(chunk)))
        vad.accept_waveform(chunk)
        
        while not vad.empty():
            segment = vad.front
            segments.append({
                "samples": segment.samples,
                "start_sec": segment.start / 16000.0
            })
            vad.pop()
            
    vad.flush()
    while not vad.empty():
        segment = vad.front
        segments.append({
            "samples": segment.samples,
            "start_sec": segment.start / 16000.0
        })
        vad.pop()
        
    print(f"Detected {len(segments)} speech segments.")
    
    # 5. Transcribe segments
    all_words = []
    print("Transcribing speech segments...")
    
    for idx, seg in enumerate(segments, 1):
        # Create offline stream for this segment
        stream = recognizer.create_stream()
        stream.accept_waveform(16000, seg["samples"])
        recognizer.decode_stream(stream)
        
        result = stream.result
        if not result.text.strip():
            continue
            
        # Extract tokens and timestamps
        tokens = result.tokens
        timestamps = result.timestamps
        
        # Some segments might have text but empty timestamps (fallback)
        if not timestamps:
            # Distribute words evenly if timestamps are not returned
            words_in_seg = result.text.strip().split()
            seg_duration = len(seg["samples"]) / 16000.0
            for w_idx, w in enumerate(words_in_seg):
                word_start = seg["start_sec"] + (w_idx * seg_duration / len(words_in_seg))
                word_end = word_start + (seg_duration / len(words_in_seg))
                all_words.append({
                    "word": w,
                    "start": word_start,
                    "end": word_end
                })
            continue
            
        # Parse tokens to words
        parsed_words = parse_tokens_to_words(tokens, timestamps)
        
        # Adjust timestamps relative to the whole audio file
        for w in parsed_words:
            w["start"] += seg["start_sec"]
            w["end"] += seg["start_sec"]
            all_words.append(w)
            
        # Show progress
        sys.stdout.write(f"\rProgress: Segment {idx}/{len(segments)} processed")
        sys.stdout.flush()
        
    print("\nTranscription completed!")
    
    if not all_words:
        print("Warning: No speech or words were detected in the audio file.")
        print("An empty subtitle file will be generated.")
        
    # 6. Group words into TikTok-friendly subtitle segments
    srt_segments = group_words_into_segments(
        all_words,
        max_chars=args.max_chars,
        max_words=args.max_words,
        max_duration=2.0, # short duration for snappy tiktok style
        max_gap=0.8
    )
    
    # 7. Write to SRT
    if args.output_dir:
        output_dir = os.path.abspath(args.output_dir)
    else:
        # Default to output/ in the project root (one level up from system/ where transcribe.py runs)
        output_dir = os.path.normpath(os.path.join(os.path.dirname(SCRIPT_DIR), "output"))
    
    os.makedirs(output_dir, exist_ok=True)
    base_name = os.path.splitext(os.path.basename(args.input_file))[0]
    output_file = os.path.normpath(os.path.join(output_dir, f"{base_name}.srt"))
    
    write_srt(srt_segments, output_file)
    
    duration = time.time() - start_time
    print(f"\nSuccessfully transcribed in {duration:.2f} seconds!")
    print(f"SRT subtitles saved to: {output_file}")

if __name__ == "__main__":
    main()
