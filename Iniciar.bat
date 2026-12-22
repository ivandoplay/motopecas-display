@echo off
setlocal
cd /d "%~dp0"
title Motopeças Display - servidor local
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js nao foi encontrado.
  echo Instale Node.js 22.13 ou superior em https://nodejs.org/
  pause
  exit /b 1
)
node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo Esta versao do Node.js nao oferece suporte ao modulo node:sqlite.
  echo Instale Node.js 22.13 ou superior e tente novamente.
  pause
  exit /b 1
)
echo Iniciando Motopecas Display...
node server.js
if errorlevel 1 pause
endlocal