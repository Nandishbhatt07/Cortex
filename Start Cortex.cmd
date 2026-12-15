@echo off
cd /d "%~dp0"
echo Starting Cortex on http://127.0.0.1:8030/
echo Keep this window open while using Cortex. Press Ctrl+C to stop the app.
".venv\Scripts\python.exe" start_cortex.py
if errorlevel 1 pause
