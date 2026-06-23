# 🎬 TikTok Video Transcriber (CUDA Enabled)

A high-performance, local, 1-click Windows CLI tool built specifically for transcribing video and audio files (like TikToks, Reels, or Shorts) into `.srt` subtitles. It uses NVIDIA's high-throughput **Parakeet-TDT 0.6B v3** ASR model, Silero VAD (Voice Activity Detector), and GPU execution via CUDA execution providers.

Everything installs locally into a single directory, meaning **zero global installation** or host environment pollution.

---

## ✨ Features

- **🚀 CUDA GPU Acceleration**: Automatically detects and loads pip-installed NVIDIA CUDA 12 runtime DLLs directly. Runs native GPU execution on Windows with **zero** global CUDA Toolkit installs.
- **⚡ Auto Setup**: Running the main `transcribe.bat` tool automatically checks for dependencies and runs the setup script if they are missing.
- **📁 Portable & Self-Contained**: All system files, virtual environments, models, and local FFmpeg binaries are kept inside the `system/` directory. If FFmpeg is not found in your system `PATH`, the setup downloads a portable static `ffmpeg.exe` locally.
- **🎯 TikTok-Style Subtitles**: Captions are formatted to be short, snappy, and readable (defaults to max 5 words / 30 characters per line, splitting on 0.8s of silence).
- **🖱️ Drag-and-Drop Support**: Simply drag any `.mp4`, `.mp3`, or `.m4a` file and drop it onto `transcribe.bat` to instantly generate subtitles.
- **🧹 Git-Clean Design**: A pre-configured `.gitignore` prevents virtual environments, local binaries, models (~3 GB), and generated subtitles from cluttering your repository.

---

## 🛠️ System Requirements

- **Operating System**: Windows 10 / 11 (64-bit)
- **Python**: [Python 3.10+](https://www.python.org/downloads/) (Make sure **"Add Python to PATH"** is checked during installation)
- **NVIDIA GPU**: GeForce GTX 10-series or newer (e.g., GTX 1660, RTX 20/30/40 series) with at least 4-6 GB VRAM.
- **Graphics Driver**: NVIDIA Game Ready Driver (version 525+ recommended for CUDA 12 compatibility).

---

## 📥 Quick Setup (1-Click)

1. Clone or download this repository to a folder on your Windows PC.
2. Run **`transcribe.bat`** (it will automatically prompt and set up dependencies for you on the first run, or you can double-click `system/setup.bat` to run it manually).

**What the setup wizard does:**
- Verifies Python is installed and in your environment PATH.
- Creates a localized virtual environment inside `system/venv/`.
- Installs Python dependencies (`numpy`, `huggingface-hub`, `sherpa-onnx`).
- Installs pip-packaged CUDA runtimes (`nvidia-cuda-runtime-cu12`, `nvidia-cublas-cu12`, `nvidia-cudnn-cu12`, `nvidia-cufft-cu12`).
- Detects if FFmpeg is installed; if missing, automatically downloads a portable static build of `ffmpeg.exe` into a local `system/bin/` folder.
- Pre-downloads the **Silero VAD** and **NVIDIA Parakeet-TDT 0.6B v3** ASR weights (approx. 2.9 GB total) into the local `system/models/` folder.

---

## 🎙️ How to Transcribe

### Method A: Drag-and-Drop (Recommended)
1. Open File Explorer.
2. Drag your video (`.mp4`, `.mov`) or audio (`.mp3`, `.m4a`, `.wav`) file.
3. Drop it directly onto **`transcribe.bat`**.

A command window will launch, run the transcription on your GPU, output statistics, write the `.srt` file inside the `output/` folder, and keep the console open for your review.

### Method B: Command Line
Open a terminal (Command Prompt or PowerShell) inside the directory and run:
```cmd
transcribe.bat "C:\Path\To\your_video.mp4"
```

---

## ⚙️ Customizing & Tuning

You can adjust subtitle timing, word wraps, and length limits directly by editing the default arguments in **`system/transcribe.py`**, or by passing them as options via the virtual environment:

```cmd
system\venv\Scripts\python.exe system\transcribe.py --max-words 6 --max-chars 35 "C:\Path\To\your_video.mp4"
```

### Supported Arguments:
*   `--max-words <num>`: Maximum words per subtitle block (Default: `5` for rapid, engaging TikTok subtitles).
*   `--max-chars <num>`: Maximum characters per subtitle block (Default: `30`).
*   `--force-cpu`: Force the engine to run on CPU even if a CUDA-enabled GPU is present.

---

## 📂 Project Directory Structure

```text
tiktok-transcriber/
├── .gitignore            # Keeps your Git repository clean (ignores system/models, system/venv, etc.)
├── README.md             # Project documentation (this file)
├── transcribe.bat        # Drag-and-drop batch script (Main Tool)
├── output/               # Default output directory for generated subtitles (.srt files)
│
└── system/               # System dependencies and setup scripts
    ├── setup.bat         # Setup/installer script (run automatically by transcribe.bat if needed)
    ├── transcribe.py     # Main transcription script
    ├── download_models.py # Downloads model files and local FFmpeg binary
    │
    ├── bin/              # Downloaded portable ffmpeg.exe (Git-ignored)
    ├── models/           # Local model checkpoints (Git-ignored)
    │   ├── silero_vad.onnx
    │   └── parakeet-tdt-0.6b-v3/
    └── venv/             # Local Python virtual environment (Git-ignored)
```

---

## 📤 Uploading to GitHub

This repository is pre-configured to be uploaded to GitHub. 

1. Create a new repository on your GitHub account.
2. Run the following Git commands in this directory:
```bash
git init
git add .
git commit -m "Initial commit of TikTok Transcriber"
git branch -M main
git remote add origin https://github.com/your-username/your-repo-name.git
git push -u origin main
```
*Note: Due to the `.gitignore` configuration, the virtual environment (`system/venv/`), downloaded model binaries (`system/models/`), portable FFmpeg (`system/bin/`), and generated subtitle files inside `output/` will **not** be uploaded. This keeps the repository extremely lightweight (~30 KB) and ready for anyone to clone and run in 1-click!*

---

## 🛠️ Troubleshooting

### Warning: CUDA initialization failed
If the log outputs `Warning: CUDA initialization failed... Falling back to CPU mode...`, verify that:
1. You have an NVIDIA GPU.
2. Your GPU graphics drivers are updated. Run `nvidia-smi` in your command prompt to verify that your GPU supports CUDA 12.0 or higher.
3. If it still falls back, the system will run successfully on your CPU (though transcription will take slightly longer).
