<?php

namespace App\Services\Crawler;

use App\Support\Scoring;
use App\Support\UrlTools;
use App\Support\RuleCatalog;
use Database\Seeders\RuleSeeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Scan orchestrator — faithful PHP port of server/scan.mjs.
 *
 *   robots.txt + sitemap seeds → BFS frontier (batched, maxDepth + budget)
 *   → per-page fetch/parse/audit → site-level audit → persist + score.
 *
 * Frontier batching note (fixed after a Node-side bug was found): the cursor
 * advances by the number of items actually sliced, never by the concurrency
 * constant — newly enqueued pages must not be skipped.
 */
final class CrawlManager
{
    /** Create the scan row and return its id. The crawl itself runs in runScanById(). */
    public static function startScan(int $websiteId, array $opts = []): int
    {
        RuleSeeder::ensureSeeded(); // issues.rule_id is FK → rules.id
        $site = DB::table('websites')->where('id', $websiteId)->first();
        if (! $site) {
            throw new \RuntimeException('Website not found: ' . $websiteId);
        }
        $cfg = self::parseConfig(is_string($site->crawl_config) ? json_decode($site->crawl_config, true) : (array) $site->crawl_config, $opts['config'] ?? []);
        $budget = (int) min((int) ($opts['maxPages'] ?? $cfg['maxPages'] ?? 500), (int) env('SCAN_MAX_PAGES_HARD', 10000));

        return (int) DB::table('scans')->insertGetId([
            'website_id' => $websiteId,
            'type' => $opts['type'] ?? 'full',
            'trigger_type' => $opts['trigger'] ?? 'manual',
            'status' => 'queued',
            'budget_pages' => $budget,
            'started_at' => Carbon::now('UTC'),
        ]);
    }

    /** Execute the crawl for an existing scan row. Designed to run inside a queue job or artisan command. */
    public static function runScanById(int $scanId): void
    {
        $scan = DB::table('scans')->where('id', $scanId)->first();
        if (! $scan) {
            throw new \RuntimeException('Scan not found: ' . $scanId);
        }
        $site = DB::table('websites')->where('id', $scan->website_id)->first();
        $cfg = self::parseConfig(is_string($site->crawl_config) ? json_decode($site->crawl_config, true) : (array) $site->crawl_config, []);
        $budget = (int) $scan->budget_pages;
        $maxDepth = (int) ($cfg['maxDepth'] ?? 10);
        $concurrency = (int) ($cfg['concurrency'] ?? 4);
        $t0 = microtime(true);

        DB::table('scans')->where('id', $scanId)->update(['status' => 'crawling']);

        try {
            self::crawl($scanId, $site, $cfg, $budget, $maxDepth, $concurrency, $t0);
        } catch (\Throwable $e) {
            DB::table('scans')->where('id', $scanId)->update([
                'status' => 'failed',
                'error' => mb_substr($e->getMessage() . "\n" . $e->getTraceAsString(), 0, 2000),
                'finished_at' => Carbon::now('UTC'),
            ]);
            throw $e;
        }
    }

    /** @param array<string,mixed>|null $crawlConfig @param array<string,mixed> $override */
    private static function parseConfig($crawlConfig, array $override): array
    {
        $base = is_array($crawlConfig) ? $crawlConfig : [];
        return [...$base, ...$override];
    }

    private static function crawl(int $scanId, object $site, array $cfg, int $budget, int $maxDepth, int $concurrency, float $t0): void
    {
        $root = new \stdClass;
        $root->url = (string) $site->root_url;
        $root->parts = parse_url($site->root_url);
        $rootHost = strtolower($root->parts['host'] ?? '');
        $isPrivate = UrlTools::isLoopbackHost($rootHost);
        $includeSubdomains = (bool) ($cfg['includeSubdomains'] ?? false);
        $rootBare = preg_replace('/^www\./', '', $rootHost);
        $sameSite = function (string $url) use ($rootHost, $includeSubdomains, $rootBare): bool {
            $h = strtolower(parse_url($url, PHP_URL_HOST) ?? '');
            if ($h === '') {
                return false;
            }
            if ($h === $rootHost) {
                return true;
            }
            if ($includeSubdomains && (str_ends_with($h, '.' . $rootBare) || $h === $rootBare)) {
                return true;
            }
            return false;
        };

        // ---------- seeds: robots.txt + sitemaps ----------
        $robots = Fetcher::fetch(self::joinUrl($root->url, '/robots.txt'), 'GET', 3);
        $robotsStatus = $robots['status'];
        $robotsBody = $robotsStatus === 200 ? $robots['body'] : '';

        $sitemapUrls = [];
        $sitemapSeeds = [];
        if ($robotsBody !== '') {
            if (preg_match_all('/^\s*sitemap:\s*(\S+)/im', $robotsBody, $m)) {
                foreach ($m[1] as $sm) {
                    $sitemapSeeds[] = trim($sm);
                }
            }
        }
        $sitemapSeeds[] = self::joinUrl($root->url, '/sitemap.xml');
        // Subpath-rooted sites (e.g. /demo-site/) often keep their sitemap next to the app — try both.
        $rootPath = rtrim((string) ($root->parts['path'] ?? '/'), '/');
        if ($rootPath !== '') {
            $sitemapSeeds[] = self::joinUrl($root->url, $rootPath . '/sitemap.xml');
        }
        $sitemapSeeds = array_values(array_unique($sitemapSeeds));
        foreach ($sitemapSeeds as $sm) {
            if (count($sitemapUrls) > 20000) {
                break;
            }
            $r = Fetcher::fetch($sm, 'GET', 3);
            if ($r['status'] !== 200) {
                continue;
            }
            $body = $r['body'];
            if (strlen($body) > 2 && ord($body[0]) === 0x1f && ord($body[1]) === 0x8b) {
                $body = @gzdecode($body) ?: '';
                if ($body === '') {
                    continue;
                }
            }
            $prev = libxml_use_internal_errors(true);
            $xml = simplexml_load_string($body);
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
            if ($xml === false) {
                continue;
            }
            $isIndex = $xml->getName() === 'sitemapindex';
            $locs = [];
            foreach ($xml->url ?? $xml->sitemap ?? [] as $node) {
                $loc = trim((string) ($node->loc ?? ''));
                if ($loc !== '') {
                    $locs[] = $loc;
                }
            }
            if ($isIndex) {
                $sitemapSeeds = array_merge(array_slice($locs, 0, 50), []); // expand child sitemaps once
                continue;
            }
            foreach ($locs as $loc) {
                $sitemapUrls[] = $loc;
            }
        }
        $sitemapUrls = array_values(array_unique($sitemapUrls));

        $siteIssues = [];
        $addSiteIssue = function (string $ruleId, string $severity, string $title, ?int $pageId, array $detail = []) use (&$siteIssues): void {
            $siteIssues[] = ['ruleId' => $ruleId, 'severity' => $severity, 'title' => $title, 'pageId' => $pageId, 'detail' => $detail];
        };
        if ($robotsStatus === 404) {
            $addSiteIssue('TECH-019', 'warning', 'robots.txt missing (404)', null, ['url' => self::joinUrl($root->url, '/robots.txt')]);
        }
        if ($robotsBody !== '') {
            if (preg_match('/disallow:\s*\/\s*($|\n)/i', $robotsBody)) {
                $addSiteIssue('TECH-021', 'critical', 'robots.txt disallows the entire site (Disallow: /)', null);
            }
            if (preg_match('/disallow:[^\n]*(\.css|\.js|\/assets?\/|\/static\/|\/wp-content\/)/i', $robotsBody)) {
                $addSiteIssue('TECH-020', 'critical', 'robots.txt blocks CSS/JS/static assets (breaks rendering for crawlers)', null);
            }
        } elseif ($robotsStatus >= 500) {
            $addSiteIssue('TECH-019', 'warning', "robots.txt returned HTTP {$robotsStatus}", null);
        }

        // ---------- frontier ----------
        /** @var array<string,bool> $visited */
        $visited = [];
        $frontier = [];
        $siteHostBare = preg_replace('/^www\./', '', $rootHost);
        $enqueue = function (string $url, int $depth, string $via, ?string $parentUrl) use (&$frontier, &$visited, $maxDepth, $sameSite): void {
            $n = UrlTools::normalize($url);
            if ($depth > $maxDepth) {
                return;
            }
            if (isset($visited[$n['hash']])) {
                return;
            }
            if (! $sameSite($n['normalized'])) {
                return;
            }
            $path = parse_url($n['normalized'], PHP_URL_PATH) ?? '/';
            if (preg_match('/\.(pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp[34]|wav|avi|mov|mkv|webm|json|xml|rss|csv|txt|md)$/i', $path)) {
                return;
            }
            $visited[$n['hash']] = true;
            $frontier[] = ['url' => $n['normalized'], 'hash' => $n['hash'], 'depth' => $depth, 'via' => $via, 'parentUrl' => $parentUrl];
        };
        $enqueue($root->url, 0, 'seed', null);
        foreach ($sitemapUrls as $u) {
            $enqueue($u, 1, 'sitemap', null);
        }

        $pages = [];
        $pageTexts = [];
        $committed = 0;
        $ok = 0;
        $failed = 0;
        $bytesTotal = 0;
        $requestsTotal = 0;

        $i = 0;
        while ($i < count($frontier) && $committed < $budget) {
            $batch = array_slice($frontier, $i, min(max(1, $concurrency), $budget - $committed));
            $i += count($batch); // advance by what we actually sliced — frontier grows while we crawl
            foreach ($batch as $item) {
                try {
                    $res = self::fetchAndPersistPage($scanId, $site, $item, $rootHost);
                } catch (\Throwable $e) {
                    logger()->warning('Page fetch failed', ['scan_id' => $scanId, 'reason' => $e->getMessage()]);
                    $failed++;
                    continue;
                }
                if ($res === null) {
                    continue; // non-HTML resource — neither ok nor failed
                }
                $committed++;
                $ok++;
                $pages[] = $res['pageRow'];
                $pageTexts[] = ['pageId' => $res['pageRow']['id'], 'url' => $res['pageRow']['url'], 'sha' => $res['pageRow']['content_sha256'] ?? null, 'text' => $res['textSample']];
                $bytesTotal += (int) ($res['pageRow']['bytes'] ?? 0);
                $requestsTotal += (int) $res['resourceCount'];
                foreach ($res['internalLinks'] as $link) {
                    $enqueue($link, ((int) $res['pageRow']['depth']) + 1, 'link', $res['pageRow']['url']);
                }
            }
            DB::table('scans')->where('id', $scanId)->update(['pages_committed' => $committed]);
        }

        // ---------- exposed-files probe (loopback only, or explicitly enabled) ----------
        if ($isPrivate || env('WEBOPTI_ALLOW_EXPOSED_PROBE') === '1') {
            foreach (['/.env', '/.git/HEAD'] as $p) {
                $r = Fetcher::fetch(self::joinUrl($root->url, $p), 'HEAD', 3);
                if ($r['status'] === 200) {
                    $addSiteIssue('SEC-024', 'critical', "Sensitive file exposed: {$p}", null, ['url' => $p, 'status' => 200]);
                }
            }
        }

        // ---------- HTTPS enforcement (https sites, non-loopback) ----------
        if (($root->parts['scheme'] ?? '') === 'https' && ! $isPrivate) {
            $http = Fetcher::fetch('http://' . ($root->parts['host'] ?? '') . '/', 'HEAD', 0);
            if ($http['status'] === 200) {
                $addSiteIssue('TECH-042', 'critical', 'HTTP endpoint returns 200 — HTTPS not enforced', null);
                $addSiteIssue('SEC-001', 'critical', 'HTTP served without redirect', null);
            }
        }

        // ---------- site-level rules ----------
        $linkRows = DB::table('links')->where('scan_id', $scanId)->get()->map(fn ($r) => (array) $r)->all();
        $siteIssues = array_merge($siteIssues, SiteAuditor::evaluateSite($pages, $linkRows, $pageTexts));
        $siteIssues = array_merge($siteIssues, SiteAuditor::evaluateNoindexLinked($pages, $linkRows));

        $seenSite = [];
        foreach ($siteIssues as $si) {
            $key = $si['ruleId'] . '|' . ($si['pageId'] ?? 0) . '|' . mb_substr(json_encode($si['detail']), 0, 300);
            if (isset($seenSite[$key])) {
                continue;
            }
            $seenSite[$key] = true;
            self::insertIssue($scanId, $site->id, $si['pageId'], $si);
        }

        if (! $committed && $failed) {
            throw new \RuntimeException('No pages could be audited. See the scan worker log.');
        }
        self::aggregateAndFinalize($scanId, $site->id, $ok, $failed, $bytesTotal, $requestsTotal, $t0);
    }

    /** @return array{pageRow:array<string,mixed>, textSample:string, internalLinks:array<int,string>, resourceCount:int}|null */
    private static function fetchAndPersistPage(int $scanId, object $site, array $item, string $siteHost): ?array
    {
        $res = Fetcher::fetch($item['url']);
        if ($res['error'] && ! $res['redirectChain']) {
            throw new \RuntimeException($res['error']);
        }
        $ct = strtolower($res['headers']['content-type'] ?? '');
        $chain = $res['redirectChain'];

        // Redirect-only row: first-hop status, 0 bytes, target crawled separately as its own page.
        $final = UrlTools::normalize($res['finalUrl'] ?? $item['url']);
        if (! empty($res['finalUrl']) && $final['hash'] !== $item['hash']) {
            $hopStatus = $chain !== [] ? (int) $chain[0]['status'] : ($res['status'] ?: 301);
            $pageId = (int) DB::table('pages')->insertGetId([
                'scan_id' => $scanId, 'website_id' => $site->id,
                'url' => $item['url'], 'url_hash' => $item['hash'],
                'path' => parse_url($item['url'], PHP_URL_PATH) ?: '/',
                'depth' => $item['depth'], 'discovered_via' => $item['via'], 'parent_url' => $item['parentUrl'] ?? null,
                'http_status' => $hopStatus, 'content_type' => mb_substr($ct, 0, 127) ?: null,
                'final_url' => $res['finalUrl'], 'redirect_chain' => json_encode($chain),
                'bytes' => 0, 'compression' => 'unknown', 'indexability' => 'canonicalized',
                'fetched_at' => Carbon::now('UTC'),
            ]);
            if (count($chain) > 1) {
                try {
                    self::insertIssue($scanId, $site->id, $pageId, [
                        'ruleId' => 'TECH-004', 'severity' => 'warning',
                        'title' => 'Redirect chain of ' . count($chain) . ' hops',
                        'detail' => ['chain' => array_map(fn ($h) => $h['status'] . ' → ' . ($h['location'] ?? ''), $chain)],
                    ]);
                } catch (\Throwable $e) {
                    logger()->error('issue insert failed TECH-004', ['error' => $e->getMessage()]);
                }
            }
            $sameHost = strtolower(parse_url($res['finalUrl'], PHP_URL_HOST) ?? '') === $siteHost;
            $pageRow = (array) DB::table('pages')->where('id', $pageId)->first();
            $pageRow['redirect_chain'] = $chain; // decode for site rules
            return ['pageRow' => $pageRow, 'textSample' => '', 'internalLinks' => $sameHost ? [$res['finalUrl']] : [], 'resourceCount' => 1];
        }

        $isHtml = (bool) preg_match('/text\/html|application\/xhtml/i', $ct);
        if (! $isHtml) {
            return null; // e.g. linked asset — not an auditable page
        }

        $html = $res['body'];
        $parser = new HtmlParser($html);
        $text = trim(preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?? '');
        $words = UrlTools::wordCount($text);
        $titleEls = $parser->elements('title');
        $title = $titleEls !== [] ? (html_entity_decode(trim($parser->text($titleEls[0])), ENT_QUOTES | ENT_HTML5, 'UTF-8') ?: null) : null;
        $metaDescription = self::metaContent($parser, 'name', 'description');
        $metaRobots = self::metaContent($parser, 'name', 'robots');
        $h1Els = $parser->elements('h1');
        $h1 = $h1Els !== [] ? ($parser->text($h1Els[0]) ?: null) : null;
        $canonicalRaw = (($el = $parser->elements('link[rel="canonical"]')[0] ?? null) !== null) ? $parser->attr($el, 'href') : null;
        $canonical = $canonicalRaw ? self::resolveUrl($item['url'], $canonicalRaw) : null;
        $lang = (($el = $parser->elements('html')[0] ?? null) !== null) ? $parser->attr($el, 'lang') : null;
        $hasViewport = self::metaContent($parser, 'name', 'viewport') !== null;

        $jsonLd = [];
        foreach ($parser->elements('script[type="application/ld+json"]') as $el) {
            $raw = $parser->innerHtml($el);
            $decoded = json_decode($raw, true);
            $jsonLd[] = is_array($decoded) ? $decoded : ['__parseError' => true, '__raw' => $raw];
        }

        // ---------- links & resources ----------
        $internalLinks = [];
        $linkRows = [];
        $siteCfg = is_object($site->crawl_config) ? (array) $site->crawl_config : json_decode((string) $site->crawl_config, true) ?? [];
        $includeSubdomains = (bool) ($siteCfg['includeSubdomains'] ?? false);
        $rootBare = preg_replace('/^www\./', '', $siteHost);
        foreach ($parser->elements('a[href]') as $el) {
            $hrefRaw = trim((string) ($parser->attr($el, 'href') ?? ''));
            if ($hrefRaw === '' || str_starts_with($hrefRaw, 'mailto:') || str_starts_with($hrefRaw, 'tel:') || str_starts_with($hrefRaw, 'javascript:') || str_starts_with($hrefRaw, '#')) {
                continue;
            }
            $abs = self::resolveUrl($item['url'], $hrefRaw);
            if (! $abs || ! preg_match('#^https?://#i', $abs)) {
                continue;
            }
            $n = UrlTools::normalize($abs);
            $rel = strtolower((string) ($parser->attr($el, 'rel') ?? ''));
            $anchor = mb_substr(trim($parser->text($el)), 0, 500);
            $host = strtolower(parse_url($abs, PHP_URL_HOST) ?? '');
            $bare = preg_replace('/^www\./', '', $host);
            $isInternal = $host === $siteHost || ($includeSubdomains && (str_ends_with($host, '.' . $rootBare) || $host === $rootBare));
            if ($isInternal) {
                $internalLinks[] = $n['normalized'];
            }
            $linkRows[] = ['scan_id' => $scanId, 'from_page_id' => 0, 'to_url' => $n['normalized'], 'to_url_hash' => $n['hash'], 'anchor_text' => $anchor, 'rel' => $rel ?: null, 'is_nofollow' => str_contains($rel, 'nofollow') ? 1 : 0];
        }

        $resources = [];
        $thirdPartyOrigins = [];
        $addResource = function (string $u, string $type, bool $renderBlocking = false) use (&$resources, &$thirdPartyOrigins, $item, $siteHost): void {
            $abs = self::resolveUrl($item['url'], $u);
            if (! $abs || ! preg_match('#^https?://#i', $abs)) {
                return;
            }
            $host = strtolower(parse_url($abs, PHP_URL_HOST) ?? '');
            $tp = $host !== $siteHost;
            if ($tp) {
                $thirdPartyOrigins[$host] = true;
            }
            $resources[] = ['url' => $abs, 'type' => $type, 'is_third_party' => $tp ? 1 : 0, 'is_render_blocking' => $renderBlocking ? 1 : 0, 'bytes' => null];
        };
        foreach ($parser->elements('script[src]') as $el) {
            $src = (string) $parser->attr($el, 'src');
            $host = strtolower(parse_url(self::resolveUrl($item['url'], $src) ?? '', PHP_URL_HOST) ?? '');
            $tp = $host !== $siteHost;
            $rb = $parser->attr($el, 'async') === null && $parser->attr($el, 'defer') === null && $tp;
            $addResource($src, 'script', $rb);
        }
        foreach ($parser->elements('link[rel="stylesheet"]') as $el) {
            $addResource((string) $parser->attr($el, 'href'), 'style', true);
        }
        foreach ($parser->elements('img[src]') as $el) {
            $addResource((string) $parser->attr($el, 'src'), 'image');
        }
        foreach ($parser->elements('source[src],video[src],audio[src]') as $el) {
            $addResource((string) $parser->attr($el, 'src'), 'media');
        }
        foreach ($parser->elements('iframe[src]') as $el) {
            $addResource((string) $parser->attr($el, 'src'), 'iframe');
        }
        foreach ($parser->elements('link[rel="icon"],link[rel="shortcut icon"]') as $el) {
            $addResource((string) $parser->attr($el, 'href'), 'other');
        }

        $headScripts = $parser->headScripts();
        $renderBlockingCount = 0;
        foreach ($headScripts as $el) {
            $type = (string) ($parser->attr($el, 'type') ?? '');
            if ($parser->attr($el, 'async') === null && $parser->attr($el, 'defer') === null && ! str_contains($type, 'module')) {
                $renderBlockingCount++;
            }
        }
        $renderBlockingCount += count($parser->headStylesheets());
        $thirdPartyBlocking = 0;
        foreach ($headScripts as $el) {
            $host = strtolower(parse_url(self::resolveUrl($item['url'], (string) $parser->attr($el, 'src')) ?? '', PHP_URL_HOST) ?? '');
            if ($host !== $siteHost && $parser->attr($el, 'async') === null && $parser->attr($el, 'defer') === null) {
                $thirdPartyBlocking++;
            }
        }

        // ---------- same-origin image HEAD sampling (first bytes) ----------
        $lcpImageHeavy = false;
        $firstImgBytes = 0;
        $sampled = 0;
        foreach ($resources as $r) {
            if ($r['type'] !== 'image' || $r['is_third_party'] || $sampled >= 15) {
                continue;
            }
            $head = Fetcher::fetch($r['url'], 'HEAD', 3);
            $sampled++;
            $len = (int) ($head['headers']['content-length'] ?? 0);
            $idx = count($resources) - count(array_filter($resources, fn ($x) => $x === $r)); // keep stable ref
            if ($len > 500_000 && $firstImgBytes === 0) {
                $firstImgBytes = $len;
            }
        }
        if ($firstImgBytes > 500_000) {
            $lcpImageHeavy = true;
        }

        $domNodeCount = $parser->allElementsCount();
        $secHeaders = [];
        foreach (['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'server', 'x-powered-by'] as $k) {
            if (! empty($res['headers'][$k])) {
                $secHeaders[$k] = $res['headers'][$k];
            }
        }

        // ---------- favicon probe (seed page only) ----------
        $faviconStatus = 200;
        if ((int) $item['depth'] === 0) {
            $iconEl = $parser->elements('link[rel~="icon"]')[0] ?? null;
            $iconHref = $iconEl ? $parser->attr($iconEl, 'href') : null;
            $iconUrl = $iconHref ? self::resolveUrl($item['url'], $iconHref) : self::joinUrl($item['url'], '/favicon.ico');
            $fr = Fetcher::fetch((string) $iconUrl, 'HEAD', 3);
            $faviconStatus = $fr['status'];
        }

        // ---------- persist page ----------
        $idx = (($metaRobots && preg_match('/noindex|none/i', (string) $metaRobots)) ? 'noindex' : 'indexable');
        $path = parse_url($item['url'], PHP_URL_PATH) ?: '/';
        $pageId = (int) DB::table('pages')->insertGetId([
            'scan_id' => $scanId, 'website_id' => $site->id,
            'url' => $item['url'], 'url_hash' => $item['hash'], 'path' => $path,
            'depth' => $item['depth'], 'discovered_via' => $item['via'], 'parent_url' => $item['parentUrl'] ?? null,
            'http_status' => $res['status'], 'content_type' => mb_substr($ct, 0, 127),
            'final_url' => $res['finalUrl'], 'redirect_chain' => json_encode($chain),
            'response_ms' => (int) round($res['timings']['totalMs']),
            'dns_ms' => (int) round($res['timings']['dnsMs']),
            'tcp_ms' => (int) round($res['timings']['tcpMs']),
            'tls_ms' => (int) round($res['timings']['tlsMs']),
            'ttfb_ms' => (int) round($res['timings']['ttfbMs']),
            'bytes' => $res['rawBytes'],
            'title' => $title ? mb_substr($title, 0, 512) : null,
            'meta_description' => $metaDescription ? mb_substr($metaDescription, 0, 1024) : null,
            'h1' => $h1 ? mb_substr($h1, 0, 512) : null,
            'word_count' => $words,
            'canonical' => $canonical, 'meta_robots' => $metaRobots, 'lang' => $lang,
            'has_viewport' => $hasViewport ? 1 : 0,
            'compression' => $res['compression'],
            'cache_control' => $res['headers']['cache-control'] ?? null,
            'security_headers' => json_encode($secHeaders),
            'set_cookie' => mb_substr(implode("\n", $res['setCookies']), 0, 4000),
            'content_sha256' => hash('sha256', $text),
            'indexability' => $idx,
            'fetched_at' => Carbon::now('UTC'),
        ]);
        DB::table('page_contents')->insert(['page_id' => $pageId, 'text_content' => mb_substr($text, 0, 200000)]);
        foreach ($linkRows as $l) {
            $l['from_page_id'] = $pageId;
            DB::table('links')->insert($l);
        }
        foreach ($resources as $r) {
            DB::table('page_resources')->insert([
                'page_id' => $pageId, 'url' => $r['url'], 'type' => $r['type'], 'bytes' => $r['bytes'] ?? null,
                'is_third_party' => $r['is_third_party'], 'is_render_blocking' => $r['is_render_blocking'],
            ]);
        }

        $ctx = [
            'url' => $item['url'], 'path' => $path, 'status' => $res['status'],
            'headers' => $res['headers'], 'setCookies' => $res['setCookies'],
            'html' => $html, 'parser' => $parser, 'jsonLd' => $jsonLd,
            'title' => $title, 'metaDescription' => $metaDescription, 'metaRobots' => $metaRobots,
            'canonical' => $canonical, 'lang' => $lang, 'hasViewport' => $hasViewport,
            'text' => $text, 'wordCount' => $words, 'redirectChain' => $chain,
            'compression' => $res['compression'], 'bytes' => $res['rawBytes'],
            'ttfbMs' => $res['timings']['ttfbMs'], 'totalMs' => $res['timings']['totalMs'],
            'resourceCount' => count($resources) + 1, 'renderBlockingResources' => $renderBlockingCount,
            'thirdPartyBlocking' => $thirdPartyBlocking, 'thirdPartyOrigins' => array_keys($thirdPartyOrigins),
            'thirdPartyBytesRatio' => 0,
            'domNodeCount' => $domNodeCount, 'faviconStatus' => $faviconStatus,
            'lcpImageHeavy' => $lcpImageHeavy, 'contentType' => $ct, 'mismatchedTags' => 0,
        ];
        $findings = PageAuditor::evaluate($ctx);
        $seenFp = [];
        foreach ($findings as $f) {
            $key = $f['ruleId'] . '|' . mb_substr(json_encode($f['detail']), 0, 300);
            if (isset($seenFp[$key])) {
                continue;
            }
            $seenFp[$key] = true;
            try {
                self::insertIssue($scanId, $site->id, $pageId, $f);
            } catch (\Throwable $e) {
                logger()->error('issue insert failed', ['rule' => $f['ruleId'], 'error' => $e->getMessage()]);
            }
        }

        $pageRow = (array) DB::table('pages')->where('id', $pageId)->first();
        $pageRow['redirect_chain'] = $chain;
        $pageRow['security_headers'] = $secHeaders;
        return ['pageRow' => $pageRow, 'textSample' => mb_substr($text, 0, 20000), 'internalLinks' => $internalLinks, 'resourceCount' => count($resources) + 1];
    }

    /** Insert one issue + its recommendation (idempotent-ish: caller dedupes). */
    private static function insertIssue(int $scanId, int $websiteId, ?int $pageId, array $finding): void
    {
        $rules = RuleCatalog::byId();
        $fingerprint = sha1($finding['ruleId'] . '|' . ($pageId ?? 0) . '|' . mb_substr(json_encode($finding['detail']), 0, 120));
        $issueId = (int) DB::table('issues')->insertGetId([
            'scan_id' => $scanId,
            'page_id' => $pageId,
            'website_id' => $websiteId,
            'rule_id' => $finding['ruleId'],
            'fingerprint' => $fingerprint,
            'severity' => $finding['severity'],
            'category' => $rules[$finding['ruleId']]['category'] ?? 'technical',
            'title' => mb_substr($finding['title'], 0, 512),
            'detail' => json_encode($finding['detail'] ?? new \stdClass),
        ]);
        $fix = \App\Support\FixCatalog::for($finding['ruleId']);
        DB::table('recommendations')->insert([
            'issue_id' => $issueId,
            'fix_title' => mb_substr($fix['title'], 0, 512),
            'fix_type' => $fix['fixType'],
            'effort' => in_array($fix['effort'], ['S', 'M', 'L'], true) ? $fix['effort'] : 'M',
            'impact' => $fix['impact'],
            'snippet' => $fix['primary'] ? mb_substr($fix['primary'], 0, 60000) : null,
            'snippets_json' => json_encode($fix['snippets'] ?? new \stdClass),
        ]);
    }

    private static function aggregateAndFinalize(int $scanId, int $websiteId, int $ok, int $failed, int $bytesTotal, int $requestsTotal, float $t0): void
    {
        $all = DB::table('issues')->where('scan_id', $scanId)->get();
        $byPage = [];
        foreach ($all as $it) {
            $byPage[$it->page_id ?? 0][] = (array) $it;
        }
        $pageRows = DB::table('pages')->where('scan_id', $scanId)->get();
        $perPageComposite = [];
        $catTotals = array_fill_keys(array_keys(Scoring::CATEGORY_WEIGHTS), 0);
        foreach ($pageRows as $p) {
            $issues = $byPage[$p->id] ?? [];
            $cat = Scoring::categoryScores($issues);
            $composite = Scoring::compositeOf($cat);
            $perPageComposite[] = $composite;
            foreach ($catTotals as $c => $sum) {
                $catTotals[$c] = $sum + $cat[$c];
            }
            DB::table('pages')->where('id', $p->id)->update(['score_composite' => $composite]);
        }
        $n = max(1, count($pageRows));
        $avgCat = array_map(fn ($s) => (int) round($s / $n), $catTotals);
        $compositeAvg = $perPageComposite === [] ? 0 : (int) round(array_sum($perPageComposite) / count($perPageComposite));
        sort($perPageComposite);
        $pct90plus = count($perPageComposite) === 0 ? 0 : (int) round(100 * count(array_filter($perPageComposite, fn ($s) => $s >= 90)) / count($perPageComposite));
        $sevCount = ['critical' => 0, 'warning' => 0, 'notice' => 0];
        $issueArrays = [];
        foreach ($all as $it) {
            $sevCount[$it->severity] = ($sevCount[$it->severity] ?? 0) + 1;
            $issueArrays[] = (array) $it;
        }
        $topFixes = Scoring::rankTopFixes($issueArrays);
        $grade = Scoring::gradeFor($compositeAvg);

        DB::table('scans')->where('id', $scanId)->update([
            'status' => 'completed',
            'pages_ok' => $ok,
            'pages_failed' => $failed,
            'bytes_total' => $bytesTotal,
            'requests_total' => $requestsTotal,
            'score_performance' => $avgCat['performance'],
            'score_technical' => $avgCat['technical'],
            'score_onpage' => $avgCat['onpage'],
            'score_security' => $avgCat['security'],
            'score_accessibility' => $avgCat['accessibility'],
            'score_best_practices' => $avgCat['best_practices'],
            'score_content' => $avgCat['content'],
            'score_mobile' => $avgCat['mobile'],
            'score_composite' => $compositeAvg,
            'grade' => $grade,
            'pages_count' => count($pageRows),
            'summary_json' => json_encode([
                'sevCount' => $sevCount,
                'topFixes' => $topFixes,
                'avgCat' => $avgCat,
                'pct10' => Scoring::percentile($perPageComposite, 0.1),
                'pct50' => Scoring::percentile($perPageComposite, 0.5),
                'pct90' => Scoring::percentile($perPageComposite, 0.9),
                'pct90plus' => $pct90plus,
                'durationMs' => (int) round((microtime(true) - $t0) * 1000),
            ]),
            'finished_at' => Carbon::now('UTC'),
        ]);

        DB::table('scan_summaries')->updateOrInsert(['scan_id' => $scanId], [
            'website_id' => $websiteId,
            'p10_score' => Scoring::percentile($perPageComposite, 0.1),
            'p50_score' => Scoring::percentile($perPageComposite, 0.5),
            'p90_score' => Scoring::percentile($perPageComposite, 0.9),
            'pct_pages_90plus' => $pct90plus,
            'issues_by_severity' => json_encode($sevCount),
            'category_scores' => json_encode($avgCat),
            'top_fixes' => json_encode($topFixes),
        ]);
    }

    private static function metaContent(HtmlParser $parser, string $attr, string $value): ?string
    {
        $els = $parser->elements('meta[' . $attr . '="' . $value . '"]');
        if ($els === []) {
            return null;
        }
        $content = $parser->attr($els[0], 'content');
        return $content === null ? null : trim($content);
    }

    private static function resolveUrl(string $base, string $relative): ?string
    {
        $relative = trim($relative);
        if ($relative === '') {
            return null;
        }
        if (preg_match('#^https?://#i', $relative)) {
            return $relative;
        }
        if (str_starts_with($relative, '//')) {
            $scheme = parse_url($base, PHP_URL_SCHEME) ?: 'http';
            return $scheme . ':' . $relative;
        }
        $parts = parse_url($base);
        $scheme = $parts['scheme'] ?? 'http';
        $host = $parts['host'] ?? 'localhost';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        if (str_starts_with($relative, '/')) {
            return "{$scheme}://{$host}{$port}{$relative}";
        }
        $dir = preg_replace('#/[^/]*$#', '/', $parts['path'] ?? '/') ?? '/';
        $merged = $dir . $relative;
        // collapse ./ and ../
        $segments = [];
        foreach (explode('/', $merged) as $seg) {
            if ($seg === '.' || $seg === '') {
                if ($seg === '.') {
                    continue;
                }
                $segments[] = '';
                continue;
            }
            if ($seg === '..') {
                array_pop($segments);
                continue;
            }
            $segments[] = $seg;
        }
        return "{$scheme}://{$host}{$port}" . implode('/', $segments);
    }

    private static function joinUrl(string $base, string $path): string
    {
        $parts = parse_url($base);
        $scheme = $parts['scheme'] ?? 'http';
        $host = $parts['host'] ?? 'localhost';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        return "{$scheme}://{$host}{$port}" . $path;
    }
}
