@echo off
rem Overland booking helper (TDIS). Keep this window open; Edge opens by itself for each booking.
title Overland booking helper - keep open
cd /d "%~dp0.."
if "%OVERLAND_ENV%"=="" set OVERLAND_ENV=C:\TDIS\.env
set NODE_PATH=%CD%\connector-service\node_modules
:again
node --env-file="%OVERLAND_ENV%" connector-service\node_modules\tsx\dist\cli.mjs scripts\overland-helper.ts
rem 0: another helper is already running. Anything else: start again.
if %ERRORLEVEL%==0 exit /b 0
timeout /t 10 /nobreak >nul
goto again
