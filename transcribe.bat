@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ===================================================
echo             TikTok Video Transcriber
echo ===================================================

:: Check Python installation
call python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo Error: Python is not installed or not in your PATH.
    echo Please install Python and try again.
    pause
    exit /b 1
)

:: Create virtual environment if it doesn't exist
if not exist "venv" (
    echo Creating Python virtual environment...
    call python -m venv venv
    if !errorlevel! neq 0 (
        echo Failed to create virtual environment.
        pause
        exit /b 1
    )
    
    echo Installing/Upgrading pip inside virtual environment...
    call venv\Scripts\python.exe -m pip install --upgrade pip
    
    echo Installing numpy, huggingface-hub and CUDA runtime libraries...
    call venv\Scripts\python.exe -m pip install numpy huggingface-hub nvidia-cuda-runtime-cu12 nvidia-cublas-cu12 nvidia-cudnn-cu12 nvidia-cufft-cu12
    
    echo Installing CUDA-enabled sherpa-onnx...
    echo This will query the k2-fsa index for the GPU-accelerated package
    call venv\Scripts\python.exe -m pip install sherpa-onnx -f https://k2-fsa.github.io/sherpa/onnx/cuda.html
    
    echo Setup completed!
    echo ===================================================
)

:: Check if a file was dropped or passed as argument
if "%~1"=="" (
    echo.
    echo Usage: Drag and drop an MP4 or MP3 file onto this batch file,
    echo        or run it from the command line:
    echo        transcribe.bat "C:\path\to\your_video.mp4"
    echo.
    echo Running dependency verification...
    call venv\Scripts\python.exe transcribe.py --help
    echo.
    echo Verification finished.
    pause
    exit /b 0
)

echo Transcribing file: "%~1"
call venv\Scripts\python.exe transcribe.py "%~1"

if %errorlevel% neq 0 (
    echo.
    echo Transcribe failed with error code %errorlevel%.
) else (
    echo.
    echo Transcribe completed successfully!
)

echo.
echo Press any key to close this window.
pause >nul
