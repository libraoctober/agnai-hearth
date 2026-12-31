@echo off
title Agnai restore
if "%~1"=="" (
  echo To restore a backup, close Agnai and drag a folder from "backups" onto this file.
  pause
  exit /b 1
)
"%~dp0app\node.exe" "%~dp0app\server\backup.js" restore "%~f1"
pause
