<?php

use App\Http\Controllers\RuleController;
use App\Http\Controllers\ScanController;
use App\Http\Controllers\SiteController;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\DB;

Route::prefix('v1')->group(function (): void {
    Route::get('/health', function () {
        try {
            DB::selectOne('SELECT 1 AS ready');
        } catch (\Illuminate\Database\QueryException $e) {
            return response()->json(['ok' => false, 'error' => 'database unavailable'], 503);
        }
        return response()->json([
            'ok' => true,
            'dialect' => config('database.default') === 'mysql' ? 'mysql' : config('database.default'),
            'time' => gmdate('c'),
        ]);
    });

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

    Route::get('/rules', [RuleController::class, 'index']);
});
