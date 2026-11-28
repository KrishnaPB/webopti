<?php

use App\Http\Controllers\RuleController;
use Illuminate\Support\Facades\Route;

// WebOpti serves its JSON API from web.php so the dashboard SPA works with
// zero cookies/CSRF ceremony (same-origin fetch, CORS-open by design — no
// auth in this edition). This file stays minimal so `bootstrap/app.php`'s
// api: routing param remains valid; /api/v1/health lives here as well.

Route::prefix('v1')->group(function (): void {
    Route::get('/health', function () {
        return response()->json([
            'ok' => true,
            'dialect' => config('database.default') === 'mysql' ? 'mysql' : config('database.default'),
            'time' => gmdate('c'),
        ]);
    });

    Route::get('/rules', [RuleController::class, 'index']);
});
