@echo off
setlocal EnableExtensions
cd /d "%~dp0"

title Avatar Palito - OBS
echo ========================================
echo  Avatar de palito - modo OBS
echo ========================================
echo.

REM --- Locate Node / npm (PATH or common Windows installs) ---
set "NPM_CMD="
where npm >nul 2>&1 && set "NPM_CMD=npm"

if not defined NPM_CMD if exist "%ProgramFiles%\nodejs\npm.cmd" set "NPM_CMD=%ProgramFiles%\nodejs\npm.cmd"
if not defined NPM_CMD if exist "%ProgramFiles(x86)%\nodejs\npm.cmd" set "NPM_CMD=%ProgramFiles(x86)%\nodejs\npm.cmd"
if not defined NPM_CMD if exist "%LocalAppData%\Programs\nodejs\npm.cmd" set "NPM_CMD=%LocalAppData%\Programs\nodejs\npm.cmd"
if not defined NPM_CMD if exist "%APPDATA%\nvm\npm.cmd" set "NPM_CMD=%APPDATA%\nvm\npm.cmd"

if not defined NPM_CMD (
  echo [ERRO] Node.js / npm nao encontrados no PATH.
  echo Instale em https://nodejs.org e reabra este .bat,
  echo ou adicione a pasta do Node ao PATH do Windows.
  echo.
  pause
  exit /b 1
)

if not exist "dist\obs.html" (
  echo [ERRO] Pasta dist\obs.html nao encontrada.
  echo Gere o build antes com: npm run build
  echo Depois rode este .bat de novo.
  echo.
  pause
  exit /b 1
)

echo Usando npm: %NPM_CMD%
echo Servindo dist em http://localhost:4173
echo Modo OBS: http://localhost:4173/obs.html
echo.
echo Browser Source no OBS precisa das flags no atalho do OBS:
echo   --enable-media-stream --use-fake-ui-for-media-stream
echo Sem isso o getUserMedia trava ^(sem prompt de permissao^).
echo Alternativa: Chrome em /obs.html + Captura de janela.
echo.
echo Deixe esta janela aberta enquanto usar o OBS.
echo Feche a janela ^(ou Ctrl+C^) para parar o servidor.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start \"\" \"http://localhost:4173/obs.html\""

call "%NPM_CMD%" run preview -- --host 127.0.0.1 --port 4173 --strictPort

echo.
echo Servidor encerrado.
pause
endlocal
