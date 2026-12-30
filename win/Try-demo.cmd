@echo off
setlocal
set "APP=%~dp0TurnPerch.exe"
if not exist "%APP%" (
  echo Extract the full portable archive. For source builds, run TurnPerch.exe --demo in the repository root.
  pause
  exit /b 1
)
start "" "%APP%" --demo
