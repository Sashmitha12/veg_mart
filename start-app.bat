@echo off
cd /d "%~dp0"
echo Starting Namma Fresh Veg Mart...
start "" "http://localhost:4000/"
node server/index.js
