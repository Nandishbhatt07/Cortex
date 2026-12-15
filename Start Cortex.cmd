@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist ".local\tmp" mkdir ".local\tmp" || exit /b 1
set "TEMP=%CD%\.local\tmp"
set "TMP=%TEMP%"
set "PYTHONHOME="
set "PYTHONPATH="
set "PYTHONNOUSERSITE=1"
set "PATH=%CD%\.local\runtime;%SystemRoot%\System32;%SystemRoot%"
set "PYTHON_EXE=.venv\Scripts\python.exe"
if exist "portable-release.json" set "PYTHON_EXE=.local\runtime\python\python.exe"
if not exist "%PYTHON_EXE%" (
  echo Missing Python environment. See the Cortex installation guide.
  exit /b 1
)
if not defined CORTEX_PORT set "CORTEX_PORT=8030"
echo Starting Cortex on loopback. Keep this window open. Press Ctrl+C to stop.
"%PYTHON_EXE%" -E -s start_cortex.py
if errorlevel 1 (
  echo Cortex could not start. Check the error above.
  exit /b 1
)
endlocal
