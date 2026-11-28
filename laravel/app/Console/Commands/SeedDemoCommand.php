<?php

namespace App\Console\Commands;

use App\Services\Crawler\CrawlManager;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/**
 * php artisan webopti:demo
 *
 * Seeds the bundled demo website (public/demo-site/) and scans it synchronously.
 * Requires WEBOPTI_ALLOW_PRIVATE=1 in .env (the target is loopback).
 */
class SeedDemoCommand extends Command
{
    protected $signature = 'webopti:demo';
    protected $description = 'Seed and scan the bundled demo website';

    public function handle(): int
    {
        if (env('WEBOPTI_ALLOW_PRIVATE') !== '1') {
            $this->error('Set WEBOPTI_ALLOW_PRIVATE=1 in .env — the demo site is served on loopback.');
            return self::FAILURE;
        }
        if (! File::exists(resource_path('demo-site/index.html'))) {
            $this->error('Bundled demo site missing at resources/demo-site/.');
            return self::FAILURE;
        }
        \Database\Seeders\RuleSeeder::ensureSeeded();

        $base = rtrim((string) config('app.url'), '/');
        $root = $base . '/demo-site/';
        $hash = hash('sha256', $root);
        $site = DB::table('websites')->where('url_hash', $hash)->first();
        if ($site) {
            $id = (int) $site->id;
            $this->info("Demo website already exists (id {$id}).");
        } else {
            $id = (int) DB::table('websites')->insertGetId([
                'name' => 'Acme Widgets (bundled demo)',
                'root_url' => $root,
                'url_hash' => $hash,
                'badge_token' => 'demo-badge-token',
                'crawl_config' => json_encode(['maxPages' => 50, 'maxDepth' => 4, 'concurrency' => 2, 'respectRobots' => true]),
                'status' => 'active',
            ]);
            $this->info("Created demo website id {$id}.");
        }

        $scanId = CrawlManager::startScan($id, ['trigger' => 'cli', 'maxPages' => 50]);
        $this->info("▶ scanning demo site (scan #{$scanId})…");
        try {
            CrawlManager::runScanById($scanId);
        } catch (\Throwable $e) {
            $this->error('Demo scan failed: ' . $e->getMessage());
            return self::FAILURE;
        }
        $scan = DB::table('scans')->where('id', $scanId)->first();
        $this->info("✔ demo scan complete — {$scan->pages_count} pages, composite {$scan->score_composite} ({$scan->grade}). Open {$base}/");
        return self::SUCCESS;
    }
}
