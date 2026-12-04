<?php

namespace App\Services;

use App\Models\Recommendation;
use App\Support\RuleCatalog;
use Illuminate\Support\Facades\DB;
use ZipArchive;

/**
 * Report builders — port of server/report.mjs (and the Node zipStore).
 *
 *   - buildHtml()       printable executive + technical report (browser → PDF)
 *   - buildCsv()        one row per finding
 *   - buildJson()       machine export
 *   - buildPackZip()    flagship Optimization Pack (README + per-rule fixes + configs)
 */
final class ReportService
{
    private const NGINX_SNIPPET = <<<'NGINX'
# WebOpti security + performance headers (nginx)
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
brotli on;
brotli_types text/plain text/css application/javascript application/json image/svg+xml;
location ~* \.(js|css|png|jpe?g|webp|avif|woff2?)$ {
  add_header Cache-Control "public, max-age=31536000, immutable";
}
NGINX;

    private const HTACCESS_SNIPPET = <<<'HTACCESS'
# WebOpti security + performance defaults (.htaccess)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
</IfModule>
<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/css application/javascript application/json image/svg+xml
</IfModule>
HTACCESS;

    /** @return array<int, array<string,mixed>> issues with page_url joined */
    public static function issuesWithPages(int $scanId): array
    {
        return DB::table('issues as i')
            ->leftJoin('pages as p', 'p.id', '=', 'i.page_id')
            ->where('i.scan_id', $scanId)
            ->orderByRaw("FIELD(i.severity,'critical','warning','notice')")
            ->orderBy('i.id')
            ->get(['i.*', 'p.url as page_url'])
            ->map(fn ($r) => (array) $r)
            ->all();
    }

    /** @return array<int, array<string,mixed>> */
    public static function recommendationsByIssue(int $scanId): array
    {
        return Recommendation::query()
            ->join('issues', 'issues.id', '=', 'recommendations.issue_id')
            ->where('issues.scan_id', $scanId)
            ->get(['recommendations.*'])
            ->keyBy('issue_id')
            ->map(fn ($r) => $r->toArray())
            ->all();
    }

    public static function measurements(int $scanId): array
    {
        return DB::table('pages as p')->leftJoin('page_audits as a', 'a.page_id', '=', 'p.id')
            ->where('p.scan_id', $scanId)->orderBy('p.id')->get(['p.url', 'a.measurements'])
            ->map(fn ($row) => ['url' => $row->url, 'measurements' => $row->measurements === null ? null : json_decode($row->measurements, true)])->all();
    }

    private static function originOf(string $url): string
    {
        $parts = parse_url($url);
        $scheme = $parts['scheme'] ?? 'https';
        $host = $parts['host'] ?? 'example.com';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        return "{$scheme}://{$host}{$port}";
    }

    // ---------- printable HTML report ----------
    public static function buildHtml(\stdClass $scan, \stdClass $site, array $issues, array $pages): string
    {
        $summary = is_array($scan->summary_json) ? $scan->summary_json : json_decode((string) $scan->summary_json, true) ?? [];
        $sev = $summary['sevCount'] ?? ['critical' => 0, 'warning' => 0, 'notice' => 0];
        $avgCat = $summary['avgCat'] ?? [];
        $esc = fn ($s) => htmlspecialchars((string) $s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $bar = function (string $label, int $value): string {
            $hue = $value >= 90 ? '#34d399' : ($value >= 70 ? '#fbbf24' : '#f87171');
            return '<div class="row"><span>' . htmlspecialchars($label) . '</span><div class="bar"><div style="width:' . $value . '%;background:' . $hue . '"></div></div><b>' . $value . '</b></div>';
        };
        $issueRows = '';
        foreach (array_slice($issues, 0, 400) as $i) {
            $issueRows .= '<tr><td><span class="sev sev-' . $esc($i['severity']) . '">' . strtoupper($esc($i['severity'])) . '</span></td><td>' . $esc($i['rule_id']) . '</td><td>' . $esc($i['title']) . '</td><td class="url">' . $esc($i['page_url'] ?? 'site-wide') . '</td></tr>';
        }
        $pageRows = '';
        foreach ($pages as $p) {
            $pageRows .= '<tr><td><b>' . $esc($p['score_composite'] ?? '—') . '</b></td><td class="url">' . $esc($p['url']) . '</td><td>' . $esc($p['http_status'] ?? '—') . '</td><td>' . $esc($p['word_count'] ?? '—') . '</td></tr>';
        }
        $bars = '';
        foreach ($avgCat as $cat => $value) {
            $bars .= $bar(ucwords(str_replace('_', ' ', $cat)), (int) $value);
        }

        $pageCount = count($pages);
        $issueCount = count($issues);
        return <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WebOpti Report — {$esc($site->name)} — Scan #{$scan->id}</title>
<style>
  body{font-family:ui-sans-serif,system-ui,sans-serif;max-width:1080px;margin:2rem auto;padding:0 1.5rem;color:#111827}
  h1{font-size:1.6rem;letter-spacing:-.02em} h2{font-size:1.05rem;text-transform:uppercase;letter-spacing:.12em;color:#475569;border-bottom:2px solid #e2e8f0;padding-bottom:.35rem;margin-top:2.2rem}
  .hero{display:flex;gap:2rem;align-items:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;padding:1.2rem 1.6rem}
  .big{font-size:3.4rem;font-weight:800} .grade{font-size:.8rem;letter-spacing:.2em;color:#64748b}
  .row{display:grid;grid-template-columns:170px 1fr 40px;gap:.8rem;align-items:center;margin:.45rem 0}
  .bar{height:10px;background:#e2e8f0;border-radius:99px;overflow:hidden}.bar div{height:100%}
  table{width:100%;border-collapse:collapse;font-size:.8rem;margin-top:.4rem}
  th{text-align:left;background:#f1f5f9;padding:.4rem .5rem;font-size:.68rem;letter-spacing:.08em;text-transform:uppercase}
  td{padding:.38rem .5rem;border-bottom:1px solid #e5e7eb}.url{font-family:ui-monospace,monospace;font-size:.72rem;word-break:break-all}
  .sev{font-size:.62rem;font-weight:800;border-radius:4px;padding:.1rem .35rem}
  .sev-critical{background:#fee2e2;color:#991b1b}.sev-warning{background:#fef3c7;color:#92400e}.sev-notice{background:#e0f2fe;color:#075985}
  @media print { body{margin:0} .no-print{display:none} }
</style>
<script defer src="/assets/js/report.js"></script>
</head>
<body>
<p class="no-print" style="text-align:right"><button data-print-report>🖨 Print / Save as PDF</button></p>
<h1>WebOpti — Website Optimization Report</h1>
<div class="hero">
  <div><div class="big">{$esc($scan->score_composite)}</div><div class="grade">COMPOSITE / GRADE {$esc($scan->grade)}</div></div>
  <div>
    <div><b>{$esc($site->name)}</b></div>
    <div class="url">{$esc($site->root_url)}</div>
    <div>Scan #{$scan->id} · {$esc($scan->pages_count)} pages · {$sev['critical']} critical · {$sev['warning']} warning · {$sev['notice']} notice</div>
  </div>
</div>
<h2>Category scores</h2>
{$bars}
<h2>Pages ({$pageCount})</h2>
<table><thead><tr><th>Score</th><th>URL</th><th>HTTP</th><th>Words</th></tr></thead><tbody>{$pageRows}</tbody></table>
<h2>Issues ({$issueCount})</h2>
<table><thead><tr><th>Sev</th><th>Rule</th><th>Finding</th><th>Page</th></tr></thead><tbody>{$issueRows}</tbody></table>
<p style="color:#94a3b8;font-size:.7rem;margin-top:2rem">Generated by WebOpti · scores are calculated from observed findings. See the JSON export for lab, field and unavailable measurements.</p>
</body></html>
HTML;
    }

    // ---------- CSV export ----------
    public static function buildCsv(array $issues): string
    {
        $rows = [['rule_id', 'severity', 'category', 'title', 'page_url', 'status']];
        foreach ($issues as $i) {
            $rows[] = [$i['rule_id'], $i['severity'], $i['category'], $i['title'], $i['page_url'] ?? 'site-wide', $i['status'] ?? 'open'];
        }
        $fh = fopen('php://temp', 'r+');
        foreach ($rows as $r) {
            fputcsv($fh, $r, ',', '"', '');
        }
        rewind($fh);
        return stream_get_contents($fh);
    }

    // ---------- Optimization Pack ZIP ----------
    public static function buildPackZip(\stdClass $scan, \stdClass $site, array $issues, array $pages): string
    {
        $recs = self::recommendationsByIssue((int) $scan->id);
        $rules = RuleCatalog::byId();
        $sevRank = ['critical' => 0, 'warning' => 1, 'notice' => 2];

        $unique = [];
        foreach ($issues as $i) {
            $unique[$i['rule_id']][] = $i;
        }
        uksort($unique, function ($a, $b) use ($sevRank, $unique) {
            $sa = $sevRank[$unique[$a][0]['severity']] ?? 3;
            $sb = $sevRank[$unique[$b][0]['severity']] ?? 3;
            if ($sa !== $sb) {
                return $sa <=> $sb;
            }
            return count($unique[$b]) <=> count($unique[$a]);
        });

        $summary = is_array($scan->summary_json) ? $scan->summary_json : json_decode((string) $scan->summary_json, true) ?? [];
        $sev = $summary['sevCount'] ?? ['critical' => 0, 'warning' => 0, 'notice' => 0];
        $origin = self::originOf((string) $site->root_url);

        $tmp = tempnam(sys_get_temp_dir(), 'webopti-pack-');
        $zip = new ZipArchive();
        if ($zip->open($tmp, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException('Cannot create optimization pack ZIP at ' . $tmp);
        }

        $readme = "# WebOpti — Optimization Pack\n\n"
            . "## {$site->name} ({$site->root_url})\n\n"
            . "Scan #{$scan->id} · Grade **{$scan->grade}** · Composite score **{$scan->score_composite}** / 100\n\n"
            . "| Severity | Count |\n|---|---|\n| 🔴 Critical | {$sev['critical']} |\n| 🟠 Warning | {$sev['warning']} |\n| 🔵 Notice | {$sev['notice']} |\n\n"
            . "Pages audited: {$scan->pages_count}\n\n"
            . "## How to use this pack\n\n"
            . "1. Work through `fixes/` in numbered order (critical → notice, highest penalty first).\n"
            . "2. Apply the web-server snippets (nginx / Apache / Laravel) as appropriate.\n"
            . "3. Deploy `_headers`, `nginx-security.conf` or `.htaccess` at your web server.\n"
            . "4. Publish `sitemap-suggested.xml` and `robots-suggested.txt`, then submit the sitemap to Google Search Console / Bing Webmaster Tools.\n"
            . "5. Re-run WebOpti after deploying — scores should move.\n\n"
            . "Generated by WebOpti — every number above was measured by the crawl.\n";
        $zip->addFromString('README.md', $readme . "\nSee measurements.json for sources and unavailable observations. Lab TBT is not field INP.\n");
        $zip->addFromString('measurements.json', json_encode(self::measurements((int) $scan->id), JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

        $issuesJson = array_map(function (array $i) {
            $detail = $i['detail'] ?? null;
            if (is_string($detail)) {
                $decoded = json_decode($detail, true);
                $detail = is_array($decoded) ? $decoded : $detail;
            }
            $i['detail'] = $detail;
            return $i;
        }, $issues);
        $zip->addFromString('issues.json', json_encode($issuesJson, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        $i = 0;
        foreach ($unique as $ruleId => $list) {
            $i++;
            $rec = $recs[$list[0]['id']] ?? null;
            $meta = $rules[$ruleId] ?? null;
            $sevLabel = strtoupper($list[0]['severity']);
            $names = array_slice(array_map(fn ($x) => $x['page_url'] ?? 'site-wide', $list), 0, 50);
            $snippets = '';
            if ($rec && ! empty($rec['snippets_json'])) {
                $decoded = is_string($rec['snippets_json']) ? json_decode($rec['snippets_json'], true) : $rec['snippets_json'];
                if (is_array($decoded)) {
                    foreach ($decoded as $stack => $snippet) {
                        $snippets .= "\n### {$stack}\n```\n{$snippet}\n```\n";
                    }
                }
            }
            if ($snippets === '' && $rec && ! empty($rec['snippet'])) {
                $snippets = "\n## Suggested fix\n```\n{$rec['snippet']}\n```\n";
            }
            $md = "# {$ruleId} — {$list[0]['title']}\n\n"
                . "- **Severity:** {$sevLabel}\n"
                . "- **Category:** " . ($meta['category'] ?? $list[0]['category'] ?? 'technical') . "\n"
                . "- **Affected pages:** " . count($list) . "\n"
                . "- **Recommended fix:** " . ($rec['fix_title'] ?? 'See docs') . "\n"
                . "- **Effort:** " . ($rec['effort'] ?? 'M') . " · **Impact:** " . ($rec['impact'] ?? 'medium') . "\n\n"
                . "## Why it matters\nThis finding affects " . count($list) . " page(s). Resolving it improves crawl efficiency, rankings potential, user experience and/or security depending on the category.\n\n"
                . "## Applicable pages\n" . implode("\n", array_map(fn ($u) => "- {$u}", $names)) . "\n"
                . $snippets . "\n";
            $zip->addFromString(sprintf('fixes/%02d-%s.md', $i, strtolower($ruleId)), $md);
        }

        $okPages = array_values(array_map(
            fn ($p) => $p['url'],
            array_filter($pages, fn ($p) => ($p['http_status'] ?? 0) === 200 && ($p['indexability'] ?? '') === 'indexable')
        ));
        $sitemap = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n"
            . implode("\n", array_map(fn ($u) => '  <url><loc>' . htmlspecialchars($u, ENT_XML1, 'UTF-8') . '</loc></url>', $okPages))
            . "\n</urlset>\n";
        $zip->addFromString('sitemap-suggested.xml', $sitemap);
        $zip->addFromString('robots-suggested.txt', "User-agent: *\nAllow: /\nSitemap: {$origin}/sitemap.xml\n");
        $zip->addFromString('_headers', implode("\n", [
            '/*',
            '  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
            '  X-Content-Type-Options: nosniff',
            '  X-Frame-Options: SAMEORIGIN',
            '  Referrer-Policy: strict-origin-when-cross-origin',
            '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
            "  Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'self'",
        ]));
        $zip->addFromString('nginx-security.conf', self::NGINX_SNIPPET);
        $zip->addFromString('.htaccess', self::HTACCESS_SNIPPET);
        $zip->close();

        $bytes = file_get_contents($tmp);
        unlink($tmp);
        return $bytes;
    }
}
