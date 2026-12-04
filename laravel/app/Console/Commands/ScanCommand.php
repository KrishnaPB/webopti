<?php

namespace App\Console\Commands;

use App\Services\Crawler\CrawlManager;
use App\Support\UrlTools;
use Database\Seeders\RuleSeeder;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * php artisan webopti:scan <url> [--max-pages=N]
 *
 * Creates (or reuses) the website row for <url> and runs a full crawl
 * synchronously in the terminal — equivalent of the Node CLI.
 */
class ScanCommand extends Command
{
    protected $signature = 'webopti:scan {url : Root URL to audit} {--max-pages=500 : Page budget}';
    protected $description = 'Crawl every page of a site and audit it (WebOpti)';

    public function handle(): int
    {
        RuleSeeder::ensureSeeded();
        $url = (string) $this->argument('url');
        if (! preg_match('#^https?://#i', $url)) {
            $this->error('URL must start with http:// or https://');
            return self::INVALID;
        }
        $maxPages = (int) $this->option('max-pages');
        $n = UrlTools::normalize($url);

        $site = DB::table('websites')->where('url_hash', $n['hash'])->first();
        if (! $site) {
            $id = (int) DB::table('websites')->insertGetId([
                'name' => parse_url($n['normalized'], PHP_URL_HOST) ?: $n['normalized'],
                'root_url' => $n['normalized'],
                'url_hash' => $n['hash'],
                'crawl_config' => json_encode(['maxPages' => $maxPages, 'maxDepth' => 10, 'concurrency' => 4]),
                'status' => 'active',
            ]);
        } else {
            $id = (int) $site->id;
        }

        $scanId = CrawlManager::startScan($id, ['trigger' => 'cli', 'maxPages' => $maxPages]);
        $this->info("▶ scan #{$scanId} started for {$n['normalized']}");

        try {
            CrawlManager::runScanById($scanId);
        } catch (\Throwable $e) {
            $this->error('✖ failed: ' . $e->getMessage());
            return self::FAILURE;
        }

        $scan = DB::table('scans')->where('id', $scanId)->first();
        $this->info("✔ done — {$scan->pages_count} pages, score {$scan->score_composite} ({$scan->grade})");
        $pages = DB::table('pages')->where('scan_id', $scanId)->orderBy('score_composite')->get();
        foreach ($pages as $p) {
            $this->line(sprintf('  %3s  %d  %s', $p->score_composite ?? '—', $p->http_status ?? 0, $p->url));
        }
        $criticals = DB::table('issues')->where('scan_id', $scanId)->where('severity', 'critical')->orderBy('id')->limit(25)->get();
        $this->newLine();
        $this->info('Top critical findings:');
        foreach ($criticals as $c) {
            $page = $c->page_id ? DB::table('pages')->where('id', $c->page_id)->value('url') : 'site-wide';
            $this->line("  [critical] {$c->rule_id}  {$c->title}  → {$page}");
        }
        return self::SUCCESS;
    }
}
