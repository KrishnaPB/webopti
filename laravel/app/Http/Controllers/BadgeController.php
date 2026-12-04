<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class BadgeController extends Controller
{
    /** Latest completed composite score for the site owning this badge token. */
    public static function latestCompletedScore(string $token): ?int
    {
        $row = DB::table('scans as s')
            ->join('websites as w', 'w.id', '=', 's.website_id')
            ->where('w.badge_token', $token)
            ->where('s.status', 'completed')
            ->orderByDesc('s.id')
            ->first(['s.score_composite']);
        return $row && $row->score_composite !== null ? (int) $row->score_composite : null;
    }

    /** GET /badge/{token}.svg — dynamic score badge (real, live data). */
    public function svg(string $token)
    {
        $score = self::latestCompletedScore($token);
        $label = $score === null ? 'no scan yet' : ($score . '/100');
        $color = $score === null ? '#64748b' : ($score >= 90 ? '#16a34a' : ($score >= 70 ? '#ca8a04' : '#dc2626'));
        $valueWidth = max(38, 7 * strlen($label) + 10);
        $width = 82 + $valueWidth;
        $center = 82 + intdiv($valueWidth, 2);
        $svg = <<<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="{$width}" height="20" role="img" aria-label="WebOpti: {$label}">
<title>WebOpti: {$label}</title>
<rect width="82" height="20" fill="#0f172a"/>
<rect x="82" width="{$valueWidth}" height="20" fill="{$color}"/>
<g fill="#fff" text-anchor="middle" font-family="ui-sans-serif,Verdana,sans-serif" font-size="11">
<text x="41" y="14">WebOpti</text>
<text x="{$center}" y="14">{$label}</text>
</g>
</svg>
SVG;
        return response($svg, 200, [
            'Content-Type' => 'image/svg+xml',
            'Cache-Control' => 'public, max-age=300',
        ]);
    }

    /** GET /embed/{token} — iframe-embeddable live score card. */
    public function embed(string $token)
    {
        $score = self::latestCompletedScore($token);
        $label = $score === null ? 'not scanned' : ($score . ' / 100');
        $color = $score === null ? '#64748b' : ($score >= 90 ? '#16a34a' : ($score >= 70 ? '#ca8a04' : '#dc2626'));
        $scoreText = $score === null ? '—' : (string) $score;
        $html = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>WebOpti score</title>
<style>
  body{margin:0;font-family:ui-sans-serif,system-ui,sans-serif;background:#0b1120;color:#e2e8f0;display:flex;align-items:center;gap:10px;padding:10px 12px;height:100vh;box-sizing:border-box}
  .dot{width:10px;height:10px;border-radius:99px;background:{$color};box-shadow:0 0 8px {$color}}
  .score{font-weight:800;font-size:18px;color:#fff}
  .label{font-size:10px;color:#94a3b8;text-transform:uppercase;letter-spacing:.14em}
</style></head>
<body><div class="dot"></div><div><div class="score">{$scoreText} <span style="font-size:11px;color:#94a3b8">{$label}</span></div><div class="label">WebOpti live score</div></div></body>
</html>
HTML;
        return response($html, 200, [
            'Content-Type' => 'text/html; charset=utf-8',
            'Content-Security-Policy' => "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors *",
            'Cache-Control' => 'public, max-age=300',
        ]);
    }
}
