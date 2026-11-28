<?php

use App\Http\Controllers\BadgeController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\DemoController;
use App\Http\Controllers\ScanController;
use App\Http\Controllers\SiteController;
use Illuminate\Support\Facades\Route;

// Bundled demo site (served via the app so services.html carries its intentional insecure Set-Cookie).
// Must be registered before the dashboard root so `/demo-site/...` never hits the SPA.
Route::get('/demo-site/{path?}', [DemoController::class, 'serve'])->where('path', '.*');

// Printable report (browser → PDF) — deliberately outside /api (it is a page, not JSON).
Route::get('/scan/{id}/report', [ScanController::class, 'reportHtml'])->whereNumber('id');

Route::get('/', [DashboardController::class, 'index']);

// API v1 (CORS is open on these by design — same as the Node edition; no auth yet)
Route::prefix('api/v1')->group(function (): void {
    Route::get('/sites', [SiteController::class, 'index']);
    Route::post('/sites', [SiteController::class, 'store']);
    Route::get('/sites/{id}', [SiteController::class, 'show'])->whereNumber('id');
    Route::post('/sites/{id}/scans', [SiteController::class, 'startScan'])->whereNumber('id');

    Route::get('/scans/{id}', [ScanController::class, 'show'])->whereNumber('id');
    Route::get('/scans/{id}/events', [ScanController::class, 'events'])->whereNumber('id');
    Route::get('/scans/{id}/pages', [ScanController::class, 'pages'])->whereNumber('id');
    Route::get('/scans/{id}/issues', [ScanController::class, 'issues'])->whereNumber('id');
    Route::get('/scans/{id}/issues/{issueId}', [ScanController::class, 'showIssue'])->whereNumber(['id', 'issueId']);
    Route::patch('/scans/{id}/issues/{issueId}', [ScanController::class, 'updateIssue'])->whereNumber(['id', 'issueId']);
    Route::get('/scans/{id}/report.csv', [ScanController::class, 'reportCsv'])->whereNumber('id');
    Route::get('/scans/{id}/report.json', [ScanController::class, 'reportJson'])->whereNumber('id');
    Route::get('/reports/{id}', [ScanController::class, 'reportHtml'])->whereNumber('id');
    Route::get('/scans/{id}/optimization-pack', [ScanController::class, 'optimizationPack'])->whereNumber('id');
    Route::get('/scans/{id}/optimization-pack.zip', [ScanController::class, 'optimizationPack'])->whereNumber('id');
});

// Badge + embed (SVG/HTML, no CSP-hostile third-party assets)
Route::get('/badge/{token}.svg', [BadgeController::class, 'svg'])->where('token', '[A-Za-z0-9_-]{6,128}');
Route::get('/embed/{token}', [BadgeController::class, 'embed'])->where('token', '[A-Za-z0-9_-]{6,128}');
