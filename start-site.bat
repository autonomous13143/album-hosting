@echo off
cd /d "%~dp0"
title AlbumHosting Server

if not exist ".next\BUILD_ID" (
    echo No production build found. Running npm run build...
    call npm run build
    if errorlevel 1 (
        echo Build failed.
        pause
        exit /b 1
    )
)

echo.
echo Freeing port 3000 if already in use...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000 " ^| findstr "LISTENING"') do taskkill /PID %%a /F >nul 2>&1

echo Starting AlbumHosting...
echo Tailscale URL: https://msi-student.taild2e835.ts.net/albums
echo Press Ctrl+C to stop the server.
echo.

call npm run start
pause
