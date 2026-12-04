<?php

namespace App\Http\Controllers;

use App\Jobs\RunScanJob;
use App\Services\Crawler\CrawlManager;
use App\Support\UrlTools;
use Database\Seeders\RuleSeeder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class SiteController extends Controller
{
    private const PRIVATE_HOST = '/^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)/i';

    private function allowPrivate(): bool
    {
        return env('WEBOPTI_ALLOW_PRIVATE') === '1';
    }

    public function index(): JsonResponse
    {
        $sites = DB::table('websites')->orderBy('id')->get();
        $out = [];
        foreach ($sites as $s) {
            $s = (array) $s;
            $s['crawl_config'] = is_string($s['crawl_config']) ? json_decode($s['crawl_config'], true) : $s['crawl_config'];
            $latest = DB::table('scans')->where('website_id', $s['id'])->orderByDesc('id')->first();
            $s['latest_scan'] = $latest ? [
                'id' => (int) $latest->id,
                'status' => $latest->status,
                'score_composite' => $latest->score_composite !== null ? (int) $latest->score_composite : null,
                'grade' => $latest->grade,
                'pages_count' => $latest->pages_count !== null ? (int) $latest->pages_count : null,
                'finished_at' => $latest->finished_at,
            ] : null;
            $out[] = $s;
        }
        return response()->json(['sites' => $out]);
    }

    public function show(int $id): JsonResponse
    {
        $s = DB::table('websites')->where('id', $id)->first();
        if (! $s) {
            return response()->json(['error' => 'site not found'], 404);
        }
        $s = (array) $s;
        $s['crawl_config'] = is_string($s['crawl_config']) ? json_decode($s['crawl_config'], true) : $s['crawl_config'];
        $latest = DB::table('scans')->where('website_id', $id)->orderByDesc('id')->first();
        $sum = null;
        if ($latest) {
            $row = DB::table('scan_summaries')->where('scan_id', $latest->id)->first();
            if ($row) {
                $sum = (array) $row;
                foreach (['issues_by_severity', 'category_scores', 'top_fixes'] as $k) {
                    if (isset($sum[$k]) && is_string($sum[$k])) {
                        $sum[$k] = json_decode($sum[$k], true);
                    }
                }
            }
        }
        $s['latest_scan'] = $latest ? (array) $latest : null;
        return response()->json(['site' => $s, 'latest_scan' => $s['latest_scan'], 'summary' => $sum]);
    }

    /** POST /api/v1/sites — create (or return existing) website row for a root URL. */
    public function store(Request $request): JsonResponse
    {
        $raw = trim((string) ($request->input('url') ?? $request->input('root_url') ?? ''));
        if ($raw === '') {
            return response()->json(['error' => 'url is required'], 422);
        }
        if (! preg_match('#^[a-z][a-z0-9+.-]*://#i', $raw)) {
            $raw = 'https://' . $raw;
        }
        if (! preg_match('#^https?://#i', $raw)) {
            return response()->json(['error' => 'only http(s) URLs are allowed'], 422);
        }
        $n = UrlTools::normalize($raw);
        $host = parse_url($n['normalized'], PHP_URL_HOST) ?? '';
        if (! $this->allowPrivate() && preg_match(self::PRIVATE_HOST, (string) $host)) {
            return response()->json(['error' => 'private/loopback hosts are refused (set WEBOPTI_ALLOW_PRIVATE=1 to allow)'], 403);
        }
        $existing = DB::table('websites')->where('url_hash', $n['hash'])->first();
        if ($existing) {
            return response()->json(['site_id' => (int) $existing->id, 'siteId' => (int) $existing->id, 'existing' => true]);
        }
        RuleSeeder::ensureSeeded();
        $name = mb_substr(trim((string) $request->input('name', '')) ?: ($host ?: $n['normalized']), 0, 200);
        $maxPages = (int) $request->input('maxPages', 0);
        $maxDepth = (int) $request->input('maxDepth', 0);
        $id = (int) DB::table('websites')->insertGetId([
            'name' => $name,
            'root_url' => $n['normalized'],
            'url_hash' => $n['hash'],
            'crawl_config' => json_encode(['maxPages' => $maxPages > 0 ? $maxPages : 500, 'maxDepth' => $maxDepth > 0 ? $maxDepth : 10, 'concurrency' => 4, 'respectRobots' => true]),
            'status' => 'active',
            'badge_token' => bin2hex(random_bytes(16)),
        ]);
        return response()->json(['site_id' => $id, 'siteId' => $id, 'root_url' => $n['normalized']], 201);
    }

    /** POST /api/v1/sites/:id/scans — queue a scan (or run inline when WEBOPTI_SCAN_SYNC=1). */
    public function startScan(Request $request, int $id): JsonResponse
    {
        $site = DB::table('websites')->where('id', $id)->first();
        if (! $site) {
            return response()->json(['error' => 'site not found'], 404);
        }
        $host = parse_url((string) $site->root_url, PHP_URL_HOST) ?? '';
        if (! $this->allowPrivate() && preg_match(self::PRIVATE_HOST, (string) $host)) {
            return response()->json(['error' => 'private/loopback hosts are refused (set WEBOPTI_ALLOW_PRIVATE=1 to allow)'], 403);
        }
        $maxPages = (int) $request->input('maxPages', 0);
        $scanId = CrawlManager::startScan($id, ['trigger' => 'api', 'maxPages' => $maxPages > 0 ? $maxPages : null]);

        if (env('WEBOPTI_SCAN_SYNC') === '1' || env('QUEUE_CONNECTION', 'database') === 'sync') {
            try {
                CrawlManager::runScanById($scanId);
            } catch (\Throwable $e) {
                return response()->json(['scanId' => $scanId, 'scan_id' => $scanId, 'error' => $e->getMessage()], 500);
            }
            return response()->json(['scanId' => $scanId, 'scan_id' => $scanId, 'ran' => 'inline'], 202);
        }

        RunScanJob::dispatch($scanId);
        return response()->json(['scanId' => $scanId, 'scan_id' => $scanId, 'ran' => 'queued'], 202);
    }
}
