@echo off
rem MdReader one-click release launcher. ASCII-only content: delegates UTF-8 logic to publish-release.ps1.
rem Optional env: GH_TOKEN or GITHUB_TOKEN for GitHub Release upload; NOPAUSE=1 to skip the final pause.
rem Usage: double-click, or: yi-jian-fa-bu.bat [-Version 1.2.0] [-DryRun] [-Yes] [-SkipTests]
setlocal
chcp 65001 >nul
set "SCRIPT_DIR=%~dp0"
set "PS1=%SCRIPT_DIR%publish-release.ps1"
if not exist "%PS1%" (
  echo [ERROR] Missing script: "%PS1%"
  if /i not "%NOPAUSE%"=="1" pause
  exit /b 1
)
where powershell >nul 2>nul
if errorlevel 1 (
  echo [ERROR] powershell.exe was not found in PATH.
  if /i not "%NOPAUSE%"=="1" pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo [FAILED] Publish aborted with exit code %RC%. See messages above.
  if /i not "%NOPAUSE%"=="1" pause
  exit /b %RC%
)
echo.
echo [OK] Publish finished.
if /i not "%NOPAUSE%"=="1" pause
exit /b 0
