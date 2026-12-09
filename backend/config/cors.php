<?php

$allowedOrigins = array_filter([
    env('FRONTEND_URL'),
    env('VERCEL_FRONTEND_URL', 'https://wolfgladius-frontend.vercel.app'),
]);

// Local browser origins are permitted only in local development, never in production.
if (env('APP_ENV', 'production') === 'local') {
    $allowedOrigins = array_merge($allowedOrigins, [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
    ]);
}

return [
    'paths' => ['api/*', 'sanctum/csrf-cookie'],
    'allowed_methods' => ['*'],
    'allowed_origins' => array_values(array_unique(array_filter($allowedOrigins))),
    // Explicit origins only; do not trust every Vercel tenant or preview deployment.
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['*'],
    'exposed_headers' => ['Content-Disposition'],
    'max_age' => 3600,
    'supports_credentials' => false,
];
