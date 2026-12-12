@echo off
rem Doble clic en Windows para arrancar la demo del POS Republic Parking.
chcp 65001 >nul
cd /d "%~dp0.."
where node >nul 2>nul || (echo No se encontro Node.js. Instalelo desde https://nodejs.org ^(version LTS^) y vuelva a ejecutar. & pause & exit /b 1)
node scripts\iniciar-demo.mjs %*
if errorlevel 1 pause
