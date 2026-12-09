<?php

return [
    'report_disk' => env('WOLFGLADIUS_REPORT_DISK', 'reports'),
    'signing_key_path' => storage_path(env('WOLFGLADIUS_SIGNING_KEY_PATH', 'app/private/keys/report-signing-private.pem')),
    'signature_algorithm' => 'ECDSA P-256 / SHA-256',
    'default_weights' => ['coverage' => 35, 'passRate' => 30, 'performance' => 20, 'dataSafety' => 15],
    'max_srs_characters' => 200000,
    'git_repo_path' => env('WOLFGLADIUS_GIT_REPO_PATH', base_path('..')),
    'sms' => [
        'url' => env('SMS_GATEWAY_URL', ''),
        'token' => env('SMS_GATEWAY_TOKEN', ''),
        'sender_id' => env('SMS_SENDER_ID', 'WolfGladius'),
    ],
];
