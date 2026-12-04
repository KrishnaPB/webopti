<?php

use App\Http\Controllers\BadgeController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\DemoController;
use App\Http\Controllers\ScanController;
use Illuminate\Support\Facades\Route;

// Bundled demo site (served via the app so services.html carries its intentional insecure Set-Cookie).
// Must be registered before the dashboard root so `/demo-site/...` never hits the SPA.
Route::get('/demo-site/{path?}', [DemoController::class, 'serve'])->where('path', '.*');

// Printable report (browser → PDF) — deliberately outside /api (it is a page, not JSON).
Route::get('/scan/{id}/report', [ScanController::class, 'reportHtml'])->whereNumber('id');

Route::get('/', [DashboardController::class, 'index']);

// Badge + embed (SVG/HTML, no CSP-hostile third-party assets)
Route::get('/badge/{token}.svg', [BadgeController::class, 'svg'])->where('token', '[A-Za-z0-9_-]{6,128}');
Route::get('/embed/{token}', [BadgeController::class, 'embed'])->where('token', '[A-Za-z0-9_-]{6,128}');
