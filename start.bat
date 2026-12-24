@echo off
title ValMusic Server
cd /d "%~dp0"
echo Menyalakan ValMusic di http://localhost:3456 ...
echo Overlay OBS: http://localhost:3456/overlay
start "" "http://localhost:3456"
node server.js
pause
