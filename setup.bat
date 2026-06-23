@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ===================================================
echo           TikTok Transcriber Setup Wizard
echo ===================================================
echo.

:: Check Python installation
call python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo Error: Python is not installed or not in your PATH.
    echo Please install Python 3.10+ and add it to your PATH before running this setup.
    pause
    exit /b 1
)

:: Check FFmpeg installation
call ffmpeg -version >nul 2>&1
if %errorlevel% neq 0 (
    if not exist "bin\ffmpeg.exe" (
        echo Note: FFmpeg was not detected in your PATH.
        echo A portable version of FFmpeg will be downloaded automatically during step [4/4].
        echo.
    )
)

:: Create virtual environment
if not exist "venv" (
    echo [1/4] Creating Python virtual environment (venv)...
    call python -m venv venv
    if !errorlevel! neq 0 (
        echo Failed to create virtual environment.
        pause
        exit /b 1
    )
) else (
    echo [1/4] Python virtual environment (venv) already exists.
)

:: Upgrade pip
echo [2/4] Upgrading pip inside virtual environment...
call venv\Scripts\python.exe -m pip install --upgrade pip

:: Install dependencies
echo [3/4] Installing dependencies...
echo (numpy, huggingface-hub, CUDA 12 runtime DLLs, and sherpa-onnx)
call venv\Scripts\python.exe -m pip install numpy huggingface-hub nvidia-cuda-runtime-cu12 nvidia-cublas-cu12 nvidia-cudnn-cu12 nvidia-cufft-cu12
call venv\Scripts\python.exe -m pip install sherpa-onnx -f https://k2-fsa.github.io/sherpa/onnx/cuda.html

:: Download model weights
echo [4/4] Pre-downloading transcription model weights...
call venv\Scripts\python.exe download_models.py

echo.
echo ===================================================
echo               SETUP COMPLETED SUCCESS!
echo ===================================================
echo.
echo The transcriber environment is fully set up.
echo.
echo You can now transcribe video and audio files by:
echo.
echo   1. Dragging and dropping an MP4/MP3 onto 'transcribe.bat'
echo   2. Or running in command line:
echo      transcribe.bat "C:\path\to\your_video.mp4"
echo.
echo Press any key to exit setup.
pause >nul
