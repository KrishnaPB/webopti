<?php

namespace App\Services\Crawler;

use App\Support\UrlTools;

/**
 * Post-crawl, site-wide checks — faithful PHP port of server/analyse/rules-site.mjs.
 * Broken internal links, orphans, crawl depth, duplicate titles/descriptions,
 * exact & near-duplicate content, canonical-target validation, noindex-linked pages.
 */
final class SiteAuditor
{
    private static function shaNorm(?string $s): string
    {
        return preg_replace('/\s+/u', ' ', strtolower(trim((string) $s))) ?? '';
    }

    private static function jaccardWordSets(string $a, string $b): float
    {
        $toks = function (string $s): array {
            return array_values(array_unique(array_filter(explode(' ', self::shaNorm($s)), fn ($w) => strlen($w) > 3)));
        };
        $ta = $toks($a);
        $tb = $toks($b);
        if ($ta === [] || $tb === []) {
            return 0.0;
        }
        $inter = count(array_intersect($ta, $tb));
        return $inter / (count($ta) + count($tb) - $inter);
    }

    /**
     * @param  array<int, array<string,mixed>>  $pages     rows from pages table (as arrays)
     * @param  array<int, array<string,mixed>>  $links     rows from links table
     * @param  array<int, array{pageId:int, url:string, sha:?string, text:string}>  $pageTexts
     * @return array<int, array{ruleId:string, severity:string, title:string, pageId:?int, detail:array}>
     */
    public static function evaluateSite(array $pages, array $links, array $pageTexts): array
    {
        $findings = [];
        $F = function (string $ruleId, string $severity, string $title, ?int $pageId, array $detail = []) use (&$findings): void {
            $findings[] = ['ruleId' => $ruleId, 'severity' => $severity, 'title' => $title, 'pageId' => $pageId, 'detail' => $detail];
        };

        $byHash = [];
        $byId = [];
        foreach ($pages as $p) {
            $byHash[$p['url_hash']] = $p;
            $byId[$p['id']] = $p;
        }

        // Broken internal links + internal redirects
        foreach ($links as $l) {
            $target = $byHash[$l['to_url_hash']] ?? null;
            if (! $target) {
                continue;
            }
            $from = $byId[$l['from_page_id']]['url'] ?? null;
            if ((int) $target['http_status'] >= 400) {
                $F('TECH-029', 'critical', 'Broken internal link → HTTP ' . $target['http_status'], (int) $l['from_page_id'], ['from' => $from, 'to' => $target['url'], 'anchor' => $l['anchor_text'] ?? null]);
            }
            $chain = $target['redirect_chain'] ?? null;
            if ($chain && is_array($chain) && count($chain) > 0) {
                $F('TECH-028', 'warning', 'Internal link points to a redirecting URL', (int) $l['from_page_id'], ['from' => $from, 'to' => $target['url']]);
            }
        }

        // Orphans + crawl depth
        $inbound = [];
        foreach ($links as $l) {
            $inbound[$l['to_url_hash']] = true;
        }
        foreach ($pages as $p) {
            if ((int) $p['depth'] > 0 && ! isset($inbound[$p['url_hash']])) {
                $F('TECH-026', 'warning', 'Orphan page — no internal links point to it', (int) $p['id'], ['url' => $p['url']]);
            }
            if ((int) $p['depth'] > 3) {
                $F('TECH-027', 'notice', 'Crawl depth ' . $p['depth'] . ' (>3)', (int) $p['id'], ['depth' => (int) $p['depth']]);
            }
        }

        // Duplicate titles / meta descriptions among indexable pages
        $indexable = array_values(array_filter($pages, fn ($p) => ($p['indexability'] ?? '') === 'indexable'));
        $groupBy = function (array $rows, string $key): array {
            $map = [];
            foreach ($rows as $r) {
                $k = self::shaNorm($r[$key] ?? null);
                if ($k === '') {
                    continue;
                }
                $map[$k][] = $r;
            }
            return $map;
        };
        foreach ($groupBy($indexable, 'title') as $rows) {
            if (count($rows) > 1) {
                foreach ($rows as $r) {
                    $F('ONPAGE-004', 'warning', 'Duplicate title across pages', (int) $r['id'], ['pages' => array_slice(array_map(fn ($x) => $x['url'], $rows), 0, 10)]);
                }
            }
        }
        foreach ($groupBy($indexable, 'meta_description') as $rows) {
            if (count($rows) > 1) {
                foreach ($rows as $r) {
                    $F('ONPAGE-009', 'warning', 'Duplicate meta description across pages', (int) $r['id'], ['pages' => array_slice(array_map(fn ($x) => $x['url'], $rows), 0, 10)]);
                }
            }
        }

        // Exact duplicates (content hash)
        $bySha = [];
        foreach ($pages as $p) {
            if (empty($p['content_sha256'])) {
                continue;
            }
            $bySha[$p['content_sha256']][] = $p;
        }
        foreach ($bySha as $rows) {
            if (count($rows) > 1) {
                foreach ($rows as $r) {
                    $F('TECH-032', 'warning', 'Exact duplicate content', (int) $r['id'], ['pages' => array_slice(array_map(fn ($x) => $x['url'], $rows), 0, 10)]);
                }
            }
        }

        // Near duplicates (word Jaccard), capped for cost
        $texts = array_slice($pageTexts, 0, 120);
        $n = count($texts);
        for ($i = 0; $i < $n; $i++) {
            for ($j = $i + 1; $j < $n; $j++) {
                if (($texts[$i]['sha'] ?? null) === ($texts[$j]['sha'] ?? null)) {
                    continue;
                }
                $sim = self::jaccardWordSets($texts[$i]['text'], $texts[$j]['text']);
                if ($sim > 0.9) {
                    $F('TECH-033', 'notice', 'Near-duplicate content (Jaccard ' . number_format($sim, 2) . ')', (int) $texts[$i]['pageId'], ['similarTo' => $texts[$j]['url']]);
                    $F('CONTENT-007', 'notice', 'Content substantially duplicated elsewhere on site', (int) $texts[$i]['pageId'], ['similarTo' => $texts[$j]['url'], 'similarity' => round($sim, 2)]);
                }
            }
        }

        // Canonical targets must exist and be 200
        foreach ($pages as $p) {
            if (empty($p['canonical'])) {
                continue;
            }
            $targetUrl = $p['canonical'];
            if (! preg_match('#^https?://#i', $targetUrl)) {
                $targetUrl = self::resolveRelative((string) $p['url'], $targetUrl);
            }
            $targetHash = UrlTools::normalize($targetUrl)['hash'];
            $target = $byHash[$targetHash] ?? null;
            if (! $target) {
                continue;
            }
            if ((int) $target['http_status'] >= 400) {
                $F('TECH-008', 'critical', 'Canonical points to a non-200 URL', (int) $p['id'], ['canonical' => $p['canonical'], 'targetStatus' => (int) $target['http_status']]);
            } elseif (! empty($target['redirect_chain']) && is_array($target['redirect_chain']) && count($target['redirect_chain']) > 0) {
                $F('TECH-009', 'warning', 'Canonical points to a redirecting URL', (int) $p['id'], ['canonical' => $p['canonical']]);
            }
        }

        return $findings;
    }

    /**
     * noindex pages that receive internal links — attributed to the linking page.
     *
     * @return array<int, array{ruleId:string, severity:string, title:string, pageId:?int, detail:array}>
     */
    public static function evaluateNoindexLinked(array $pages, array $links): array
    {
        $findings = [];
        $byHash = [];
        $byId = [];
        foreach ($pages as $p) {
            $byHash[$p['url_hash']] = $p;
            $byId[$p['id']] = $p;
        }
        foreach ($links as $l) {
            $target = $byHash[$l['to_url_hash']] ?? null;
            if ($target
                && ! empty($target['meta_robots'])
                && preg_match('/noindex/i', (string) $target['meta_robots'])
                && (int) $target['depth'] > 0) {
                $findings[] = [
                    'ruleId' => 'TECH-013', 'severity' => 'critical',
                    'title' => 'noindex page receives internal links',
                    'pageId' => (int) $l['from_page_id'],
                    'detail' => ['from' => $byId[$l['from_page_id']]['url'] ?? null, 'to' => $target['url']],
                ];
            }
        }
        return $findings;
    }

    private static function resolveRelative(string $base, string $relative): string
    {
        $parts = parse_url($base);
        $scheme = $parts['scheme'] ?? 'http';
        $host = $parts['host'] ?? 'localhost';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        if (str_starts_with($relative, '/')) {
            return "{$scheme}://{$host}{$port}{$relative}";
        }
        $dir = preg_replace('#/[^/]*$#', '/', $parts['path'] ?? '/') ?? '/';
        return "{$scheme}://{$host}{$port}{$dir}{$relative}";
    }
}
