<?php

namespace App\Http\Controllers;

use App\Services\ReportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Illuminate\Support\Facades\DB;

class ScanController extends Controller
{
    private function scanOr404(int $id): ?object
    {
        return DB::table('scans')->where('id', $id)->first();
    }

    private function site(int $websiteId): ?object
    {
        return DB::table('websites')->where('id', $websiteId)->first();
    }

    public function show(int $id): JsonResponse
    {
        $scan = $this->scanOr404($id);
        if (! $scan) {
            return response()->json(['error' => 'scan not found'], 404);
        }
        $s = (array) $scan;
        $s['summary_json'] = is_string($s['summary_json']) ? json_decode($s['summary_json'], true) : $s['summary_json'];
        $counts = DB::table('issues')->where('scan_id', $id)->select('severity', DB::raw('COUNT(*) as c'))->groupBy('severity')->pluck('c', 'severity');
        return response()->json(['scan' => $s, 'issue_counts' => $counts]);
    }

    /**
     * Server-Sent Events stream of scan progress.
     * The crawl runs in a queue worker (or inline), so progress is read from the
     * scans table by polling — the event NAMES and payload keys match the Node
     * runtime contract the dashboard SPA relies on:
     *   progress  { committed, budget }
     *   completed { scanId, composite, grade, pages, issues, durationMs }
     *   failed    { message }
     */
    public function events(Request $request, int $id): Response
    {
        $callback = function () use ($id) {
            // EventSource reconnects on EOF; keep each response shorter than the worker timeout.
            $deadline = time() + 20;
            while (! connection_aborted() && time() < $deadline) {
                $scan = DB::table('scans')->where('id', $id)->first();
                if (! $scan) {
                    echo 'data: {"type":"failed","message":"scan not found"}' . "\n\n";
                    @ob_flush(); @flush();
                    break;
                }
                $status = (string) $scan->status;
                if ($status === 'completed') {
                    $summary = is_string($scan->summary_json) ? json_decode((string) $scan->summary_json, true) : (array) $scan->summary_json;
                    $issues = DB::table('issues')->where('scan_id', $id)->count();
                    $durationMs = is_array($summary) ? ($summary['durationMs'] ?? null) : null;
                    $payload = [
                        'type' => 'completed',
                        'scanId' => (int) $id,
                        'composite' => $scan->score_composite !== null ? (int) $scan->score_composite : null,
                        'grade' => $scan->grade,
                        'pages' => (int) $scan->pages_count,
                        'issues' => $issues,
                        'durationMs' => $durationMs,
                    ];
                    echo 'data: ' . json_encode($payload) . "\n\n";
                    @ob_flush(); @flush();
                    break;
                }
                if ($status === 'failed') {
                    echo 'data: ' . json_encode(['type' => 'failed', 'message' => mb_substr((string) ($scan->error ?? 'scan failed'), 0, 500)]) . "\n\n";
                    @ob_flush(); @flush();
                    break;
                }
                echo 'data: ' . json_encode([
                    'type' => 'progress',
                    'committed' => (int) $scan->pages_committed,
                    'budget' => (int) $scan->budget_pages,
                    'status' => $status,
                ]) . "\n\n";
                @ob_flush(); @flush();
                sleep(1);
            }
        };
        return response()->stream($callback, 200, [
            'Content-Type' => 'text/event-stream',
            'Cache-Control' => 'no-cache',
            'X-Accel-Buffering' => 'no',
        ]);
    }

    public function pages(Request $request, int $id): JsonResponse
    {
        $q = trim((string) $request->query('q', ''));
        $status = trim((string) $request->query('status', ''));
        $query = DB::table('pages as p')
            ->leftJoin('page_audits as a', 'a.page_id', '=', 'p.id')
            ->where('p.scan_id', $id)
            ->select('p.id', 'p.url', 'p.path', 'p.depth', 'p.http_status', 'p.ttfb_ms', 'p.bytes', 'p.title', 'p.word_count', 'p.indexability', 'p.score_composite', 'p.fetched_at', 'a.measurements', DB::raw('(SELECT COUNT(*) FROM issues i WHERE i.page_id = p.id) AS issue_count'))
            ->orderBy('p.depth')->orderBy('p.url')
            ->limit(500);
        if ($q !== '') {
            $query->where(fn ($w) => $w->where('p.url', 'like', "%{$q}%")->orWhere('p.title', 'like', "%{$q}%"));
        }
        if ($status !== '' && ctype_digit($status)) {
            $query->where('p.http_status', (int) $status);
        }
        return response()->json(['pages' => $query->get()->map(function ($p) {
            $p->measurements = $p->measurements ? json_decode($p->measurements, true) : null;
            return $p;
        })]);
    }

    public function issues(Request $request, int $id): JsonResponse
    {
        $sev = (string) $request->query('severity', '');
        $cat = (string) $request->query('category', '');
        $status = (string) $request->query('status', '');
        $q = trim((string) $request->query('q', ''));
        $query = DB::table('issues as i')
            ->leftJoin('pages as p', 'p.id', '=', 'i.page_id')
            ->where('i.scan_id', $id)
            ->select('i.*', 'p.url as page_url', 'p.title as page_title', 'p.http_status')
            ->orderByRaw("FIELD(i.severity,'critical','warning','notice')")
            ->orderBy('i.category')->orderBy('i.rule_id')
            ->limit(1000);
        if ($sev !== '') {
            $query->where('i.severity', $sev);
        }
        if ($cat !== '') {
            $query->where('i.category', $cat);
        }
        if ($status !== '') {
            $query->where('i.status', $status);
        }
        if ($q !== '') {
            $query->where(fn ($w) => $w->where('i.title', 'like', "%{$q}%")->orWhere('i.rule_id', 'like', "%{$q}%")->orWhere('p.url', 'like', "%{$q}%"));
        }
        $rows = $query->get()->map(function ($r) {
            $a = (array) $r;
            $a['detail'] = is_string($a['detail']) ? json_decode($a['detail'], true) : $a['detail'];
            return $a;
        });
        return response()->json(['issues' => $rows]);
    }

    public function showIssue(Request $request, int $scanId, int $issueId): JsonResponse
    {
        $issue = DB::table('issues')->where('id', $issueId)->where('scan_id', $scanId)->first();
        if (! $issue) {
            return response()->json(['error' => 'issue not found'], 404);
        }
        $it = (array) $issue;
        $it['detail'] = is_string($it['detail']) ? json_decode($it['detail'], true) : $it['detail'];
        $it['page_url'] = $it['page_id'] ? DB::table('pages')->where('id', $it['page_id'])->value('url') : null;
        $rec = DB::table('recommendations')->where('issue_id', $issueId)->first();
        $it['recommendation'] = $rec ? array_merge((array) $rec, ['snippets' => json_decode((string) $rec->snippets_json, true)]) : null;
        return response()->json(['issue' => $it]);
    }

    public function updateIssue(Request $request, int $scanId, int $issueId): JsonResponse
    {
        $data = $request->validate(['status' => ['required', 'string', 'in:open,in_progress,ignored,wontfix,fixed']]);
        $query = DB::table('issues')->where('id', $issueId)->where('scan_id', $scanId);
        if (! $query->update(['status' => $data['status']]) && ! $query->exists()) {
            return response()->json(['error' => 'issue not found'], 404);
        }
        return response()->json(['ok' => true]);
    }

    public function reportCsv(int $id): Response
    {
        if (! $this->scanOr404($id)) {
            return response('scan not found', 404, ['Content-Type' => 'text/plain']);
        }
        $issues = ReportService::issuesWithPages($id);
        return response(ReportService::buildCsv($issues), 200, [
            'Content-Type' => 'text/csv; charset=utf-8',
            'Content-Disposition' => 'attachment; filename="webopti-scan-' . $id . '.csv"',
        ]);
    }

    public function reportJson(int $id): Response
    {
        if (! $this->scanOr404($id)) {
            return response()->json(['error' => 'scan not found'], 404);
        }
        $issues = ReportService::issuesWithPages($id);
        $payload = ['scan_id' => $id, 'generated_at' => gmdate('c'), 'issues' => $issues, 'pages' => ReportService::measurements($id)];
        return response(json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), 200, [
            'Content-Type' => 'application/json',
            'Content-Disposition' => 'attachment; filename="webopti-scan-' . $id . '.json"',
        ]);
    }

    public function reportHtml(int $id): Response
    {
        $scan = $this->scanOr404($id);
        if (! $scan) {
            return response('scan not found', 404, ['Content-Type' => 'text/plain']);
        }
        $site = $this->site((int) $scan->website_id);
        $issues = ReportService::issuesWithPages($id);
        $pages = DB::table('pages')->where('scan_id', $id)->get()->map(fn ($p) => (array) $p)->all();
        return response(ReportService::buildHtml($scan, $site, $issues, $pages), 200, ['Content-Type' => 'text/html; charset=utf-8']);
    }

    public function optimizationPack(int $id): Response
    {
        $scan = $this->scanOr404($id);
        if (! $scan) {
            return response('scan not found', 404, ['Content-Type' => 'text/plain']);
        }
        $site = $this->site((int) $scan->website_id);
        $issues = ReportService::issuesWithPages($id);
        $pages = DB::table('pages')->where('scan_id', $id)->get()->map(fn ($p) => (array) $p)->all();
        $zipBytes = ReportService::buildPackZip($scan, $site, $issues, $pages);
        return response($zipBytes, 200, [
            'Content-Type' => 'application/zip',
            'Content-Length' => strlen($zipBytes),
            'Content-Disposition' => 'attachment; filename="webopti-optimization-pack-' . $id . '.zip"',
        ]);
    }
}
