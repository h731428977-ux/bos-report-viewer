@echo off
setlocal
cd /d "%~dp0"
echo BOS Report Viewer - Chinese fast loader
choice /C CIR /M "Check / Install / Rollback"
if errorlevel 4 exit /b 1
if errorlevel 3 (set "MODE=Rollback") else if errorlevel 2 (set "MODE=Install") else if errorlevel 1 (set "MODE=Check") else exit /b 1
powershell.exe -NoProfile -File "%~dp0deploy.ps1" -Mode %MODE%
pause
