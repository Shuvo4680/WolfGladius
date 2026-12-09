@echo off
setlocal
if not defined DB_HOST goto missing_env
if not defined DB_PORT goto missing_env
if not defined DB_DATABASE goto missing_env
if not defined DB_USERNAME goto missing_env
if not defined DB_PASSWORD goto missing_env

if /I not "%DB_DATABASE:~-5%"=="_test" (
  echo Safety stop: DB_DATABASE must end with _test. No migrations were run.
  exit /b 2
)

where php >nul 2>&1 || (echo PHP CLI not found in PATH.& exit /b 2)
php -r "exit(extension_loaded('pdo_mysql') ? 0 : 1);" || (echo PHP pdo_mysql extension is missing.& exit /b 2)
if not exist vendor\autoload.php (echo Composer dependencies missing. Run composer install first.& exit /b 2)

echo Running Laravel authentication feature tests against MySQL database %DB_DATABASE%...
set APP_ENV=testing
vendor\bin\phpunit --configuration=phpunit.mysql.xml --filter=AuthenticationFlowTest
if errorlevel 1 exit /b 1
echo PASS: Laravel authentication feature tests completed on MySQL.
exit /b 0

:missing_env
echo Missing one or more required variables: DB_HOST DB_PORT DB_DATABASE DB_USERNAME DB_PASSWORD.
exit /b 2
