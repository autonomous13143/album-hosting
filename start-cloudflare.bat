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
start "AlbumHosting Server" /D "%~dp0" cmd /k "npm run start -- -H 127.0.0.1 -p 3000"

echo Waiting for Next.js server to listen on 127.0.0.1:3000...
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 3000); $c.Close(); exit 0 } catch { Start-Sleep -Milliseconds 500 } }; exit 1"
if errorlevel 1 (
    echo Server did not start on 127.0.0.1:3000. Check the "AlbumHosting Server" window for errors.
    pause
    exit /b 1
)

echo.
echo Starting Cloudflare Tunnel... Copy the https://....trycloudflare.com link below:
echo.
"%CF_EXE%" tunnel --url http://127.0.0.1:3000
if errorlevel 1 (
    echo.
    echo Quick Tunnel exited with an error. Retrying with HTTP/2 protocol...
    "%CF_EXE%" tunnel --protocol http2 --url http://127.0.0.1:3000
)
pause
