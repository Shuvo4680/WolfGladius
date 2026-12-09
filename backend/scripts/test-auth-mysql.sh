#!/usr/bin/env bash
set -euo pipefail

: "${DB_HOST:?Set DB_HOST for a disposable MySQL test database}"
: "${DB_PORT:?Set DB_PORT (normally 3306)}"
: "${DB_DATABASE:?Set DB_DATABASE to a disposable database ending in _test}"
: "${DB_USERNAME:?Set DB_USERNAME}"
: "${DB_PASSWORD:?Set DB_PASSWORD}"

if [[ ! "$DB_DATABASE" =~ (^|_)test$ ]]; then
  echo "Safety stop: DB_DATABASE must end in _test (got: $DB_DATABASE). No migrations were run." >&2
  exit 2
fi
command -v php >/dev/null || { echo 'PHP CLI is required.' >&2; exit 2; }
php -m | grep -qi '^pdo_mysql$' || { echo 'PHP pdo_mysql extension is required.' >&2; exit 2; }
[[ -f vendor/autoload.php ]] || { echo 'Composer dependencies missing; run composer install.' >&2; exit 2; }

export APP_ENV=testing
php artisan test --configuration=phpunit.mysql.xml --filter=AuthenticationFlowTest
