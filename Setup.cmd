@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" python -m venv --system-site-packages .venv
if errorlevel 1 exit /b 1
".venv\Scripts\python.exe" -c "import psutil, fastapi, uvicorn"
if errorlevel 1 ".venv\Scripts\python.exe" -m pip install -r requirements.txt

