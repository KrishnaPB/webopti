<?php

return [

    'default' => env('VIEW_DRIVER', 'blade'),

    'paths' => [
        realpath(resource_path('views')) ?: resource_path('views'),
    ],

    'compiled' => env(
        'VIEW_COMPILED_PATH',
        realpath(storage_path('framework/views')) ?: storage_path('framework/views')
    ),

];
