@echo off
rem VectorMol 2: starts the small test server on this computer and opens the lab journal test page.
rem Needs Node.js. Closing this window stops the server.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed: https://nodejs.org & pause & exit /b 1)
start "" "http://localhost:8000/test/labjournal.html"
node test\serve.mjs
pause
