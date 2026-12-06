@echo off
REM ==========================================================
REM  VR3D TEST - avvio con doppio click.
REM
REM    avvia.bat              stanza "prova"
REM    avvia.bat duello       stanza "duello"
REM
REM  Fa tre cose:
REM    1. avvia il server (file + relay) su questo PC;
REM    2. mostra il QR CODE dell'indirizzo del GIOCATORE: lo inquadri
REM       col telefono e si apre play.html gia' nella stanza giusta;
REM    3. apre la REGIA (studio.html) nel browser di questo PC.
REM
REM  Il telefono deve essere sulla stessa rete Wi-Fi del PC. Usa
REM  l'https (porta 8795): senza, Chrome non da' i sensori. Il PC usa
REM  http://localhost:8794, che e' gia' un contesto sicuro.
REM
REM  Al primo avvio crea un virtualenv in dev\.venv con 'cryptography'
REM  (certificati) e 'qrcode' (il codice). Poi lo riusa e parte subito.
REM  Chiudendo questa finestra (o Ctrl+C) il server si ferma.
REM ==========================================================
setlocal
cd /d "%~dp0"

set STANZA=%1
if "%STANZA%"=="" set STANZA=prova
set PORTA=8794
set PORTAS=8795

REM --- cerco l'interprete: prima "python", poi il launcher "py" ---
set PY=
python --version >nul 2>&1
if not errorlevel 1 set PY=python
if not defined PY (
  py --version >nul 2>&1
  if not errorlevel 1 set PY=py
)
if not defined PY (
  echo.
  echo  [ERRORE] Python non trovato nel PATH.
  echo  Serve Python 3.10 o piu' recente: https://www.python.org/downloads/
  echo  ^(spunta "Add python.exe to PATH" durante l'installazione^).
  echo.
  pause
  exit /b 1
)

set VENV=dev\.venv
set VPY=%VENV%\Scripts\python.exe

REM --- virtualenv: creato una volta, poi riusato ---
if not exist "%VPY%" (
  echo.
  echo  [setup] primo avvio: creo l'ambiente in %VENV%
  %PY% -m venv "%VENV%"
  if errorlevel 1 (
    echo.
    echo  [ERRORE] creazione del virtualenv fallita.
    echo.
    pause
    exit /b 1
  )
  echo  [setup] installo le dipendenze ^(cryptography, qrcode^)...
  "%VPY%" -m pip install --upgrade pip >nul 2>&1
  "%VPY%" -m pip install cryptography qrcode
  if errorlevel 1 (
    echo.
    echo  [ERRORE] installazione delle dipendenze fallita ^(serve internet^).
    echo  Intanto puoi provare sul solo PC con:   %PY% dev\server.py
    echo.
    pause
    exit /b 1
  )
  echo  [setup] fatto.
)

echo.
echo   VR3D TEST - stanza "%STANZA%"
echo   ----------------------------------------------------------------
echo    regia su questo PC (si apre da sola): http://localhost:%PORTA%/studio.html?stanza=%STANZA%
echo    giocatore sul telefono:               inquadra il QR qui sotto
echo   ----------------------------------------------------------------
echo.

"%VPY%" dev\server.py %PORTA% --https %PORTAS% --apri %STANZA%

echo.
echo  [server fermato]
pause
endlocal
