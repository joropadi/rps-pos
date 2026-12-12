@echo off
rem Doble clic en Windows para leer placas con la camara de la laptop (con la demo ya abierta).
chcp 65001 >nul
cd /d "%~dp0.."
where node >nul 2>nul || (echo No se encontro Node.js. Instalelo desde https://nodejs.org ^(version LTS^) y vuelva a ejecutar. & pause & exit /b 1)
node scripts\iniciar-camara.mjs %*
if errorlevel 1 pause
