@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Casillas Fabrica - servidor (nao feche esta janela)
cd /d "%~dp0.."

if not exist "dist\index.html" (
  echo O sistema ainda nao foi instalado. Rode windows\instalar.bat primeiro.
  pause
  exit /b 1
)

set "PORTA=3000"
for /f "tokens=1,* delims==" %%a in ('findstr /b "PORT=" .env 2^>nul') do set "PORTA=%%b"

rem Abre o navegador alguns segundos depois de o servidor subir
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 4; Start-Process 'http://localhost:%PORTA%'"

echo Casillas Fabrica rodando em http://localhost:%PORTA%
echo Para desligar, feche esta janela.
echo.
call npm run start
echo.
echo O servidor parou. Veja a mensagem acima.
pause
