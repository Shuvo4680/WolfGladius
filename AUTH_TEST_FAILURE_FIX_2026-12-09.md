# Authentication test failure corrections — 2026-12-09

## Corrections

- Registration normalizes email before validation and explicitly checks for an existing email using `LOWER(email)` so duplicate detection is consistent across case-sensitive and case-insensitive database collations. The unique database index remains the final concurrency protection.
- The duplicate-registration feature test now verifies the seeded account exists before making the duplicate request.
- The logout test verifies that the Sanctum personal access token is deleted, clears Laravel's in-process auth guard cache, and then checks that the revoked bearer token receives HTTP 401 on a fresh guard resolution.
- Added `backend/scripts/test-auth-mysql.cmd` for users running Windows Command Prompt. The previous `$env:NAME = value` syntax is PowerShell-only and does not work at a `C:\...>` CMD prompt.
- Documented the CMD command sequence in `backend/README.md`.

## Verification limits

These changes were made by source inspection and static editing. Laravel feature tests and a real MySQL connection were not executed in this build environment because PHP/Composer/MySQL runtime dependencies are unavailable here. Run `composer install`, confirm PHP `pdo_mysql`, and execute the test commands in the backend directory to obtain runtime results.
