@echo off
rem Run the worker against the local wrangler dev API (secret from api\.dev.vars)
for /f "tokens=1,* delims==" %%a in (%~dp0..\api\.dev.vars) do if "%%a"=="WORKER_SECRET" set "WORKER_SECRET=%%b"
set API_BASE=http://127.0.0.1:8787
call "%~dp0run_worker.bat" %*
