<?php

// WebOpti serves a same-origin dashboard and a deliberately open JSON API
// (no auth in this edition — see README). CORS mirrors the Node runtime.

return [

    'paths' => ['api/*', 'badge/*', 'embed/*'],

    'allowed_methods' => ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],

    'allowed_origins' => ['*'],

    'allowed_origins_patterns' => [],

    'allowed_headers' => ['*'],

    'exposed_headers' => [],

    'max_age' => 0,

    'supports_credentials' => false,

];
