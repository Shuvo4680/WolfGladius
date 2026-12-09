<?php

return [
    'ai' => [
        'url' => env('AI_SERVICE_URL', 'http://127.0.0.1:8002'),
        'token' => env('AI_SERVICE_TOKEN', ''),
    ],

    'arena' => [
        'url' => env('ARENA_URL', 'http://127.0.0.1:8001'),
        'token' => env('ARENA_INTERNAL_TOKEN', ''),
    ],
];
