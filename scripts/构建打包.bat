@echo off
rem MdReader build launcher. ASCII-only content: delegates UTF-8 logic to build-package.ps1.
rem Optional env: NOPAUSE=1 to skip the final pause.
setlocal
chcp 65001 >nul
set "SCRIPT_DIR=%~dp0"
set "PS1=%SCRIPT_DIR%build-package.ps1"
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
  echo [FAILED] Build failed with exit code %RC%.
  if /i not "%NOPAUSE%"=="1" pause
  exit /b %RC%
)
echo.
echo [OK] Build completed. Output: release\
if /i not "%NOPAUSE%"=="1" pause
exit /b 0
