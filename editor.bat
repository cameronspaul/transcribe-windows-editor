@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ===================================================
echo             TikTok Subtitle Editor Launcher
echo ===================================================
echo.

:: Check Python installation
call python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo Error: Python is not installed or not in your PATH.
    echo Please install Python and try again.
    pause
    exit /b 1
)

:: Select Python executable
set "PYTHON_EXE=python"
if exist "system\venv\Scripts\python.exe" (
    set "PYTHON_EXE=system\venv\Scripts\python.exe"
)

echo Starting editor backend...
call %PYTHON_EXE% editor\server.py

if %errorlevel% neq 0 (
    echo.
    echo Editor server exited with error code %errorlevel%.
    pause
)
