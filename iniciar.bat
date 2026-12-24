@echo off
chcp 65001 >nul
title Bot Ferrari
cd /d "%~dp0"
node iniciar.js
echo.
echo El bot se detuvo. Presiona una tecla para cerrar.
pause >nul
