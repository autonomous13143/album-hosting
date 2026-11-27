@echo off
cd /d "%~dp0"
title AlbumHosting + Cloudflare Tunnel

if not exist ".next\BUILD_ID" (
    echo No production build found. Running npm run build...
    call npm run build
    if errorlevel 1 (
        echo Build failed.
        pause
        exit /b 1
    )
)

set "CF_EXE=%USERPROFILE%\.cloudflared\cloudflared.exe"
if not exist "%CF_EXE%" (
    echo cloudflared.exe not found at "%CF_EXE%".
    pause
    exit /b 1
)

echo Freeing port 3000 if already in use...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000 " ^| findstr "LISTENING"') do taskkill /PID %%a /F >nul 2>&1

echo Starting AlbumHosting server on http://127.0.0.1:3000...
start "AlbumHosting Server" cmd /k "cd /d "%~dp0" && npm run start"

timeout /t 3 /nobreak >nul

echo.
echo Starting Cloudflare Tunnel... Copy the https://....trycloudflare.com link below:
echo.
"%CF_EXE%" tunnel --url http://127.0.0.1:3000
pause
