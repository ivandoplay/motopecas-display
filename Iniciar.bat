@echo off
setlocal
cd /d "%~dp0"
title Motopeças Display - servidor local
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js nao foi encontrado neste computador.
  echo Instale a versao LTS em https://nodejs.org/ e tente novamente.
  pause
  exit /b 1
)
echo Iniciando Motopecas Display no navegador...
node server.js
if errorlevel 1 pause
endlocal