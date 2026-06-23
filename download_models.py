import os
import sys
import urllib.request
import shutil
import zipfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(SCRIPT_DIR, "models")
VAD_MODEL_PATH = os.path.join(MODELS_DIR, "silero_vad.onnx")
ASR_MODEL_DIR = os.path.join(MODELS_DIR, "parakeet-tdt-0.6b-v3")
BIN_DIR = os.path.join(SCRIPT_DIR, "bin")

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

def ensure_ffmpeg():
    # 1. Check if FFmpeg is already installed globally in PATH
    if shutil.which("ffmpeg") is not None:
        print("FFmpeg is already installed globally and available in PATH.")
        return True
        
    # 2. Check if FFmpeg is already installed locally in the bin folder
    local_ffmpeg = os.path.normpath(os.path.join(BIN_DIR, "ffmpeg.exe"))
    if os.path.exists(local_ffmpeg):
        print(f"FFmpeg is already installed locally at: {local_ffmpeg}")
        return True
        
    print("\nFFmpeg was not detected in system PATH.")
    print("Downloading a portable version of FFmpeg (~100MB) to run locally...")
    
    zip_path = os.path.join(SCRIPT_DIR, "ffmpeg-release-essentials.zip")
    url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
    
    # Download the zip archive
    download_with_progress(url, zip_path, "portable FFmpeg ZIP archive")
    
    # Extract only ffmpeg.exe
    print("\nExtracting ffmpeg.exe from zip...")
    try:
        os.makedirs(BIN_DIR, exist_ok=True)
        with zipfile.ZipFile(zip_path, 'r') as zip_ref:
            ffmpeg_member = None
            for name in zip_ref.namelist():
                if name.endswith("ffmpeg.exe"):
                    ffmpeg_member = name
                    break
                    
            if ffmpeg_member:
                with zip_ref.open(ffmpeg_member) as source, open(local_ffmpeg, 'wb') as target:
                    shutil.copyfileobj(source, target)
                print(f"Successfully extracted local FFmpeg to: {local_ffmpeg}")
            else:
                print("Error: Could not locate 'ffmpeg.exe' in the downloaded ZIP archive.")
                sys.exit(1)
    except Exception as e:
        print(f"Error extracting ZIP file: {e}")
        sys.exit(1)
    finally:
        # Clean up zip
        if os.path.exists(zip_path):
            try:
                os.remove(zip_path)
            except Exception:
                pass
    return True

def main():
    print("=== Downloading Subtitle Tools & Models ===")
    
    # 0. Ensure FFmpeg is available locally or globally
    ensure_ffmpeg()
    
    # 1. Silero VAD
    if not os.path.exists(VAD_MODEL_PATH):
        url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
        download_with_progress(url, VAD_MODEL_PATH, "Silero VAD model")
    else:
        print("VAD model already exists.")
        
    # 2. Parakeet ASR
    required_files = ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt", "encoder.weights"]
    missing = [f for f in required_files if not os.path.exists(os.path.join(ASR_MODEL_DIR, f))]
    
    if missing:
        print("\nDownloading NVIDIA Parakeet ASR model from Hugging Face (approx. 2.9 GB total)...")
        try:
            from huggingface_hub import snapshot_download, hf_hub_download
            snapshot_download(
                repo_id="csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3",
                local_dir=ASR_MODEL_DIR,
                local_dir_use_symlinks=False
            )
            
            if "encoder.weights" in missing:
                print("\nDownloading ASR model weights file...")
                hf_hub_download(
                    repo_id="csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3",
                    filename="encoder.weights",
                    local_dir=ASR_MODEL_DIR,
                    local_dir_use_symlinks=False
                )
            print("ASR model downloaded successfully!")
        except Exception as e:
            print(f"Error downloading ASR model: {e}")
            sys.exit(1)
    else:
        print("ASR model files already exist.")
        
    print("\nAll dependencies and models are downloaded and ready!")

if __name__ == "__main__":
    main()
