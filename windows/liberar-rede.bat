@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Casillas Fabrica - liberar acesso pela rede

net session >nul 2>nul
if errorlevel 1 (
  echo Este arquivo precisa ser executado como administrador.
  echo Clique com o botao direito nele e escolha "Executar como administrador".
  pause
  exit /b 1
)

set "PORTA=3000"
cd /d "%~dp0.."
for /f "tokens=1,* delims==" %%a in ('findstr /b "PORT=" .env 2^>nul') do set "PORTA=%%b"

netsh advfirewall firewall delete rule name="Casillas Fabrica" >nul 2>nul
netsh advfirewall firewall add rule name="Casillas Fabrica" dir=in action=allow protocol=TCP localport=%PORTA% profile=private,domain
if errorlevel 1 (
  echo Nao foi possivel criar a regra do firewall.
  pause
  exit /b 1
)

echo.
echo Porta %PORTA% liberada na rede privada da fabrica.
echo Enderecos deste computador:
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { '   http://' + $_.IPAddress + ':%PORTA%' }"
echo.
pause
