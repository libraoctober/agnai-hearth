@echo off
title Agnai backup
cd /d "%~dp0"
app\node.exe app\server\backup.js
pause
