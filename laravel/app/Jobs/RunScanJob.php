<?php

namespace App\Jobs;

use App\Services\Crawler\CrawlManager;
use Illuminate\Bus\Queueable;
use Illuminate\Support\Facades\DB;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Runs a full crawl for an existing scan row. Dispatched by the HTTP API;
 * the CLI command and the demo seeder run inline instead (simpler for demos).
 */
class RunScanJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $timeout = 3600;      // big sites: let the crawl take its time
    public int $tries = 1;           // no retries — a failed crawl stays visibly failed

    public function __construct(public int $scanId)
    {
    }

    public function failed(?\Throwable $error): void
    {
        DB::table('scans')->where('id', $this->scanId)->whereIn('status', ['queued','crawling','analyzing'])
            ->update(['status' => 'failed', 'finished_at' => now(), 'error' => mb_substr($error?->getMessage() ?? 'Worker stopped', 0, 2000)]);
    }

    public function handle(): void
    {
        CrawlManager::runScanById($this->scanId);
    }
}
