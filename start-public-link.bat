@echo off
cd /d "%~dp0"
echo Starting Namma Fresh Veg Mart Server...
start "FreshVegServer" cmd /k "node server/index.js"
timeout /t 2 /nobreak >nul
echo Starting Public HTTPS Link (copy the trycloudflare.com URL to send to customers)...
.\tools\cloudflared.exe tunnel --url http://localhost:4000 --no-autoupdate
