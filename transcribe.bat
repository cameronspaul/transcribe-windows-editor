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

:: Run setup if virtual environment doesn't exist
if not exist "system\venv" (
    echo.
    echo ===================================================
    echo             First-Time Setup Initiated
    echo ===================================================
    echo Dependencies or virtual environment not found.
    echo Setting up the environment automatically...
    echo.
    
    call system\setup.bat
    cd /d "%~dp0"
    
    if not exist "system\venv" (
        echo.
        echo Setup failed or was aborted. Cannot continue.
        pause
        exit /b 1
    )
    echo ===================================================
)

:: Check if a file was dropped or passed as argument
if "%~1"=="" (
    echo.
    echo Usage: Drag and drop an MP4, MP3, or MOV file onto this batch file,
    echo        or run it from the command line:
    echo        transcribe.bat "C:\path\to\your_video.mp4"
    echo.
    echo Running dependency verification...
    call system\venv\Scripts\python.exe system\transcribe.py --help
    echo.
    echo Verification finished.
    pause
    exit /b 0
)

echo Transcribing file: "%~1"
call system\venv\Scripts\python.exe system\transcribe.py "%~1"

if %errorlevel% neq 0 (
    echo.
    echo Transcribe failed with error code %errorlevel%.
) else (
    echo.
    echo ===================================================
    echo Transcribe completed successfully!
    echo The subtitles have been saved in the 'output' directory.
    echo ===================================================
)

echo.
echo Press any key to close this window.
pause >nul
