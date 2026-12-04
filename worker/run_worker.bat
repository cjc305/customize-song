@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0..\ACE-Step-1.5"
python -m uv run python "%~dp0worker.py" %*
