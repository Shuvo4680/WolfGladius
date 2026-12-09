$ErrorActionPreference = 'Stop'

# This script is intentionally restricted to a disposable database whose name ends in _test.
$required = @('DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_USERNAME', 'DB_PASSWORD')
foreach ($key in $required) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($key))) {
        throw "Missing environment variable $key. Set it to your dedicated MySQL TEST database connection."
    }
}

if ($env:DB_DATABASE -notmatch '(^|_)test$') {
    throw "Safety stop: DB_DATABASE must end with '_test' (current: $env:DB_DATABASE). No migrations were run."
}

$php = Get-Command php -ErrorAction SilentlyContinue
if (-not $php) { throw 'PHP CLI was not found. Install PHP 8.3+ and add php.exe to PATH.' }
$modules = & php -m
if ($LASTEXITCODE -ne 0 -or ($modules -notcontains 'pdo_mysql')) {
    throw 'PHP extension pdo_mysql is missing. Enable/install pdo_mysql, then retry.'
}

if (-not (Test-Path '.\vendor\autoload.php')) {
    throw 'Composer dependencies are missing. Run: composer install'
}

Write-Host "Running Laravel auth feature tests against MySQL database '$env:DB_DATABASE'..." -ForegroundColor Cyan
$env:APP_ENV = 'testing'
& php artisan test --configuration=phpunit.mysql.xml --filter=AuthenticationFlowTest
if ($LASTEXITCODE -ne 0) { throw "Laravel MySQL authentication tests failed (exit $LASTEXITCODE)." }
Write-Host 'PASS: Laravel authentication feature tests completed on MySQL.' -ForegroundColor Green
