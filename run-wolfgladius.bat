@echo off
setlocal
cd /d "%~dp0"
if not exist .env (
  echo ERROR: .env not found. Copy .env.example to .env and set unique secrets first.
  pause
  exit /b 1
)
if not exist .venv (py -m venv .venv)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r gateway\requirements.txt
pip install -r arena\requirements.txt
pip install -r ai-service\requirements.txt

start "WolfGladius Arena (8001)" cmd /k "cd /d %~dp0arena && ..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001"
start "WolfGladius AI (8002)" cmd /k "cd /d %~dp0ai-service && ..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8002"
if exist backend\vendor\autoload.php (
  start "WolfGladius Laravel API (8010)" cmd /k "cd /d %~dp0backend && php artisan serve --host=127.0.0.1 --port=8010"
) else (
  echo NOTICE: backend\vendor not found. Run "cd backend && composer install && php artisan migrate" to start Laravel API on port 8010.
)
if exist runner\package.json start "WolfGladius Runner (3001)" cmd /k "cd /d %~dp0runner && npm.cmd install && node server.js"
start "WolfGladius Frontend (5173)" cmd /k "cd /d %~dp0frontend && node serve.mjs 5173"
echo Services are starting. FastAPI Gateway will run in this window on port 8000.
.venv\Scripts\python.exe -m uvicorn gateway.app:app --host 127.0.0.1 --port 8000
