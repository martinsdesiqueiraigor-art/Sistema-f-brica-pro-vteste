@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Casillas Fabrica - Instalacao

rem Vai para a pasta do sistema (a pasta acima de "windows")
cd /d "%~dp0.."

echo.
echo ==========================================================
echo   Casillas Fabrica - instalacao no Windows
echo ==========================================================
echo.

rem ---------- 1. Node.js 22.13 ou mais novo ----------
call :checar_node
if errorlevel 1 (
  echo Node.js 22.13 ou mais novo nao foi encontrado.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo.
    echo Instale o Node.js LTS em https://nodejs.org e rode este instalador de novo.
    start "" "https://nodejs.org/pt-br/download"
    goto :erro
  )
  echo Instalando o Node.js LTS pelo winget. Aceite as perguntas do Windows, se aparecerem...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  rem O PATH novo so vale em um terminal novo: tenta o caminho padrao
  set "PATH=%ProgramFiles%\nodejs;%PATH%"
  call :checar_node
  if errorlevel 1 (
    echo.
    echo O Node.js foi instalado, mas este terminal ainda nao o enxerga.
    echo Feche esta janela e rode o instalar.bat de novo.
    goto :erro
  )
)
for /f "delims=" %%v in ('node -v') do echo Node.js encontrado: %%v

rem ---------- 2. Dependencias ----------
echo.
echo [1/4] Baixando as dependencias (pode levar alguns minutos)...
call npm install --no-audit --no-fund
if errorlevel 1 goto :erro

rem ---------- 3. Arquivo .env com chave de login ----------
echo.
echo [2/4] Configurando o arquivo .env...
if exist ".env" (
  echo .env ja existe: mantido como esta.
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b);" ^
    "$k = -join ($b | ForEach-Object { $_.ToString('x2') });" ^
    "Set-Content -Path '.env' -Encoding ascii -Value @('# Gerado pelo instalador', ('JWT_SECRET=' + $k), 'PORT=3000')"
  if errorlevel 1 goto :erro
  echo .env criado com uma chave de login nova.
)

rem ---------- 4. Build ----------
echo.
echo [3/4] Preparando as telas (build)...
call npm run build
if errorlevel 1 goto :erro

rem ---------- 5. Atalhos ----------
echo.
echo [4/4] Criando o atalho "Casillas Fabrica" na area de trabalho...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Casillas Fabrica.lnk');" ^
  "$s.TargetPath = '%CD%\windows\iniciar.bat'; $s.WorkingDirectory = '%CD%'; $s.Description = 'Iniciar o Casillas Fabrica'; $s.Save()"

echo.
choice /c SN /n /m "Iniciar o sistema junto com o Windows? (S/N) "
if errorlevel 2 goto :fim_atalhos
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Casillas Fabrica.lnk');" ^
  "$s.TargetPath = '%CD%\windows\iniciar.bat'; $s.WorkingDirectory = '%CD%'; $s.WindowStyle = 7; $s.Save()"
echo Atalho de inicializacao criado.
:fim_atalhos

echo.
echo ==========================================================
echo   Instalacao concluida!
echo.
echo   - Neste computador: atalho "Casillas Fabrica" na area de trabalho.
echo   - Outros aparelhos da rede (celular, tablet, TV):
echo       http://IP-deste-computador:3000
echo     Para liberar o acesso pela rede, rode como administrador:
echo       windows\liberar-rede.bat
echo ==========================================================
echo.
choice /c SN /n /m "Abrir o sistema agora? (S/N) "
if errorlevel 2 goto :eof
start "" "%CD%\windows\iniciar.bat"
goto :eof

:checar_node
where node >nul 2>nul || exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" >nul 2>nul
exit /b %errorlevel%

:erro
echo.
echo *** A instalacao parou por causa do erro acima. ***
echo Tire um print desta janela e envie para o suporte.
pause
exit /b 1
