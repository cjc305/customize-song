@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
set "VENV_PY=%~dp0..\ACE-Step-1.5\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" (
  echo ACE-Step venv not found. Run: cd ACE-Step-1.5 ^&^& python -m uv sync
  exit /b 1
)
cd /d "%~dp0..\ACE-Step-1.5"
"%VENV_PY%" "%~dp0worker.py" %*
