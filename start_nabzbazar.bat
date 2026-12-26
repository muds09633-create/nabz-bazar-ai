@echo off
chcp 65001 >nul
title NabzBazar AI Server
echo ================================================
echo   NabzBazar AI - Iranian Market Analytics
echo   Starting server at http://127.0.0.1:8050
echo ================================================
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://127.0.0.1:8050"
python "%~dp0server.py"
pause
