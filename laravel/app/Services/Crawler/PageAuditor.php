<?php

namespace App\Services\Crawler;

use App\Support\UrlTools;

/**
 * Per-page rule evaluators — faithful PHP port of server/analyse/rules-page.mjs.
 * Pure functions of the fetched PageContext array; each rule id maps 1:1 to
 * App\Support\RuleCatalog.
 *
 * @return array<int, array{ruleId:string, severity:string, title:string, detail:array}>
 */
final class PageAuditor
{
    private const FNAME_ALT = '/\.(jpe?g|png|gif|webp|avif)$|^(image|img|photo|picture|dsc|untitled|screenshot)[-_0-9]/i';

    public static function countSyllables(string $word): int
    {
        $word = strtolower(preg_replace('/[^a-z]/', '', $word) ?? '');
        if ($word === '') {
            return 0;
        }
        if (strlen($word) <= 3) {
            return 1;
        }
        $word = preg_replace('/(?:[^laeiouy]es|ed|[^laeiouy]e)$/', '', $word) ?? $word;
        $word = preg_replace('/^y/', '', $word) ?? $word;
        preg_match_all('/[aeiouy]{1,2}/', $word, $m);
        return max(1, count($m[0]));
    }

    public static function fleschKincaidGrade(string $text): float
    {
        preg_match_all('/[.!?]+(\s|$)/', $text, $sm);
        $sentences = max(1, count($sm[0]));
        $words = array_values(array_filter(preg_split('/\s+/', $text) ?: [], fn ($w) => $w !== ''));
        if (count($words) < 30) {
            return 0.0;
        }
        $syllables = array_sum(array_map(self::countSyllables(...), $words));
        return round(0.39 * (count($words) / $sentences) + 11.8 * ($syllables / count($words)) - 15.59, 1);
    }

    /** @param array<string,mixed> $ctx */
    public static function evaluate(array $ctx): array
    {
        $findings = [];
        $F = function (string $ruleId, string $severity, string $title, array $detail = []) use (&$findings): void {
            $findings[] = ['ruleId' => $ruleId, 'severity' => $severity, 'title' => $title, 'detail' => $detail];
        };

        /** @var HtmlParser $parser */
        $parser = $ctx['parser'];
        $headers = $ctx['headers']; // lowercased keys
        $html = $ctx['html'];
        $htmlLower = strtolower($html);
        $text = $ctx['text'] ?? '';
        $words = (int) ($ctx['wordCount'] ?? 0);
        $urlParts = parse_url($ctx['url']);
        $host = $urlParts['host'] ?? '';
        $path = $urlParts['path'] ?? '/';
        $scheme = strtolower($urlParts['scheme'] ?? 'http');
        parse_str($urlParts['query'] ?? '', $queryParams);

        // ---------- status codes ----------
        if ($ctx['status'] >= 500) {
            $F('TECH-001', 'critical', "HTTP {$ctx['status']} server error", ['expected' => '2xx', 'actual' => $ctx['status']]);
        } elseif ($ctx['status'] >= 400 && $ctx['status'] < 500 && ! in_array($ctx['status'], [401, 403], true)) {
            $F('TECH-002', 'critical', "HTTP {$ctx['status']} client error", ['expected' => '2xx', 'actual' => $ctx['status']]);
        }
        if ($ctx['status'] === 200
            && preg_match('/page\s?not\s?found|not\s?found\s?404|404\s?error/i', ($ctx['title'] ?? '') . ' ' . ($ctx['h1'] ?? '') . ' ' . mb_substr($text, 0, 400))
            && $words < 600) {
            $F('TECH-003', 'warning', 'Soft 404 — 200 status with "not found" content', ['actual' => $ctx['status']]);
        }

        // ---------- redirects ----------
        $chain = $ctx['redirectChain'] ?? [];
        if (count($chain) > 1) {
            $F('TECH-004', 'warning', 'Redirect chain of ' . count($chain) . ' hops', [
                'chain' => array_map(fn (array $h) => ($h['status'] ?? '?') . ' → ' . ($h['location'] ?? ''), $chain),
            ]);
        }
        $seen = [];
        foreach ($chain as $hop) {
            $hopUrl = $hop['url'] ?? '';
            if (isset($seen[$hopUrl])) {
                $F('TECH-005', 'critical', 'Redirect loop detected', ['url' => $hopUrl]);
                break;
            }
            $seen[$hopUrl] = true;
        }

        // ---------- indexability ----------
        $xRobots = $headers['x-robots-tag'] ?? '';
        if (preg_match('/noindex|none/i', $xRobots)) {
            $F('TECH-014', 'critical', "X-Robots-Tag blocks indexation (\"{$xRobots}\")", ['header' => $xRobots]);
        }
        $metaRobots = strtolower($ctx['metaRobots'] ?? '');
        $robotsNoindex = (bool) preg_match('/noindex|none/', $metaRobots);

        // ---------- canonical ----------
        $canonical = $ctx['canonical'] ?? null;
        $canonRaw = '';
        if (preg_match('/<link[^>]+rel=["\']?canonical["\']?[^>]*>/i', $html, $m)) {
            $canonRaw = $m[0];
        }
        if (! $canonical && ! preg_match('/rel=canonical/i', $headers['link'] ?? '')) {
            $F('TECH-007', 'warning', 'Missing canonical tag', ['expected' => '<link rel="canonical">']);
        }
        if ($canonical) {
            if ($robotsNoindex) {
                $F('TECH-010', 'critical', 'noindex page declares a canonical — contradictory signals');
            }
            $cu = parse_url($canonical);
            if ($cu && isset($cu['host']) && strtolower($cu['host']) !== strtolower($host)) {
                $F('TECH-011', 'notice', 'Cross-domain canonical — verify syndication intent', ['canonical' => $canonical]);
            }
        }
        if (preg_match('/canonica[0-9]|canonicals|can0nical/i', $html)) {
            $F('ONPAGE-038', 'notice', 'Malformed canonical attribute detected (possible typo)', ['snippet' => mb_substr($canonRaw, 0, 200)]);
        }

        // ---------- title ----------
        $title = $ctx['title'] ?? '';
        if (! $title) {
            $F('ONPAGE-001', 'critical', 'Missing <title> tag');
        } else {
            $len = mb_strlen($title);
            if ($len < 30) {
                $F('ONPAGE-002', 'warning', "Title too short ({$len} chars)", ['actual' => $len, 'expected' => '30–60']);
            }
            if ($len > 60) {
                $F('ONPAGE-003', 'warning', "Title too long ({$len} chars)", ['actual' => $len, 'expected' => '30–60']);
            }
            preg_match_all('/[a-z0-9]{4,}/i', strtolower($title), $tm);
            $freq = array_count_values($tm[0]);
            if (array_filter($freq, fn ($v) => $v >= 4)) {
                $F('ONPAGE-005', 'notice', 'Possible keyword stuffing in title', ['title' => $title]);
            }
        }

        // ---------- meta description ----------
        $desc = $ctx['metaDescription'] ?? '';
        if (! $desc) {
            $F('ONPAGE-006', 'warning', 'Missing meta description');
        } else {
            $dlen = mb_strlen($desc);
            if ($dlen < 70) {
                $F('ONPAGE-007', 'notice', "Meta description too short ({$dlen} chars)", ['actual' => $dlen, 'expected' => '70–160']);
            }
            if ($dlen > 160) {
                $F('ONPAGE-008', 'notice', "Meta description too long ({$dlen} chars)", ['actual' => $dlen, 'expected' => '70–160']);
            }
        }

        // ---------- headings ----------
        $h1Elements = $parser->elements('h1');
        $h1all = count($h1Elements);
        $h1s = array_values(array_filter(array_map(fn ($el) => $parser->text($el), $h1Elements)));
        if ($h1all === 0) {
            $F('ONPAGE-011', 'critical', 'Missing H1 heading');
        }
        if ($h1all > 1) {
            $F('ONPAGE-012', 'warning', "{$h1all} H1 headings found", ['expected' => 1, 'actual' => $h1all]);
        }
        $h1 = $h1s[0] ?? '';
        if (mb_strlen($h1) > 70) {
            $F('ONPAGE-013', 'notice', 'H1 too long (' . mb_strlen($h1) . ' chars)', ['actual' => mb_strlen($h1), 'expected' => '≤70']);
        }
        $headingLevels = [];
        foreach ($parser->elements('h1,h2,h3,h4,h5,h6') as $el) {
            $headingLevels[] = (int) substr(strtolower($el->nodeName), 1);
        }
        $prev = 1;
        $orderBroken = false;
        foreach ($headingLevels as $level) {
            if ($level > $prev + 1) {
                $orderBroken = true;
                break;
            }
            $prev = $level;
        }
        if ($orderBroken) {
            $F('ONPAGE-014', 'warning', 'Heading hierarchy skips levels', ['sequence' => implode('>', $headingLevels)]);
            $F('A11Y-009', 'notice', 'Heading order broken (a11y)');
        }
        if ($headingLevels !== []) {
            foreach ($parser->elements('h1,h2,h3,h4,h5,h6') as $el) {
                if ($parser->text($el) === '') {
                    $F('ONPAGE-015', 'warning', 'Empty heading element present');
                    break;
                }
            }
        }

        // ---------- url hygiene ----------
        if (strlen($path) > 75) {
            $F('ONPAGE-017', 'notice', 'URL path is ' . strlen($path) . ' chars', ['expected' => '≤75', 'actual' => strlen($path)]);
        }
        if (preg_match('/[A-Z_]/', $path)) {
            $F('ONPAGE-018', 'warning', 'URL contains uppercase or underscores', ['path' => $path]);
        }
        if (count($queryParams) > 2) {
            $F('ONPAGE-020', 'notice', 'URL has ' . count($queryParams) . ' parameters');
        }

        // ---------- images ----------
        $imgs = $parser->elements('img');
        $missingAlt = 0;
        $filenameAlt = 0;
        $missingDims = 0;
        $nonModern = 0;
        $notLazy = 0;
        $noSrcset = 0;
        foreach ($imgs as $idx => $el) {
            $alt = $parser->attr($el, 'alt');
            $src = strtok((string) ($parser->attr($el, 'src') ?? ''), '?') ?: '';
            if ($alt === null) {
                $missingAlt++;
            } elseif (preg_match(self::FNAME_ALT, trim($alt))) {
                $filenameAlt++;
            }
            if ($parser->attr($el, 'width') === null || $parser->attr($el, 'height') === null) {
                $missingDims++;
            }
            if (preg_match('/\.(jpe?g|png)$/i', $src)) {
                $nonModern++;
            }
            if ($idx >= 6 && $parser->attr($el, 'loading') !== 'lazy') {
                $notLazy++;
            }
            if ($parser->attr($el, 'srcset') === null) {
                $noSrcset++;
            }
        }
        if ($missingAlt) {
            $F('ONPAGE-021', 'warning', "{$missingAlt} image(s) missing alt", ['count' => $missingAlt]);
            $F('A11Y-001', 'warning', "{$missingAlt} image(s) missing alt (a11y)", ['count' => $missingAlt]);
        }
        if ($filenameAlt) {
            $F('ONPAGE-022', 'notice', "{$filenameAlt} image(s) with filename-like alt", ['count' => $filenameAlt]);
        }
        if ($missingDims) {
            $F('ONPAGE-023', 'warning', "{$missingDims} image(s) missing width/height (CLS risk)", ['count' => $missingDims]);
        }
        if ($nonModern) {
            $F('ONPAGE-024', 'notice', "{$nonModern} JPG/PNG image(s) — consider WebP/AVIF", ['count' => $nonModern]);
        }
        if ($notLazy) {
            $F('ONPAGE-026', 'notice', "{$notLazy} below-fold image(s) not lazy-loaded", ['count' => $notLazy]);
            $F('PERF-015', 'notice', "{$notLazy} image(s) not lazy-loaded", ['count' => $notLazy]);
        }
        if (count($imgs) && $noSrcset / count($imgs) > 0.8) {
            $F('PERF-022', 'notice', 'Images largely lack responsive srcset', ['count' => $noSrcset]);
        }

        // ---------- social / schema ----------
        $og = function (string $property) use ($html): bool {
            return preg_match('/<meta[^>]+property=["\']?og:' . preg_quote($property, '/') . '["\']?[^>]*>/i', $html) === 1;
        };
        if (! $og('title') || ! $og('description') || ! $og('image')) {
            $F('ONPAGE-027', 'warning', 'Open Graph tags incomplete (og:title/description/image)');
        }
        if (! preg_match('/<meta[^>]+name=["\']?twitter:card/i', $html)) {
            $F('ONPAGE-028', 'notice', 'Twitter card meta missing');
        }
        $lds = $ctx['jsonLd'] ?? [];
        if ($lds === [] && ! preg_match('/itemscope|itemtype=/i', $html)) {
            $F('ONPAGE-030', 'notice', 'No structured data (JSON-LD/microdata) found');
        }
        foreach ($lds as $ld) {
            if (isset($ld['__parseError'])) {
                $F('ONPAGE-031', 'critical', 'JSON-LD block is not valid JSON', ['snippet' => mb_substr((string) ($ld['__raw'] ?? ''), 0, 200)]);
                continue;
            }
            $types = (array) ($ld['@type'] ?? []);
            foreach ($types as $t) {
                $required = ['Article' => ['headline'], 'NewsArticle' => ['headline'], 'BlogPosting' => ['headline'], 'Product' => ['name'], 'FAQPage' => ['mainEntity'], 'BreadcrumbList' => ['itemListElement'], 'LocalBusiness' => ['name', 'address']][$t] ?? null;
                if ($required) {
                    $missing = array_values(array_filter($required, fn ($k) => ! array_key_exists($k, $ld)));
                    if ($missing !== []) {
                        $F('ONPAGE-032', 'warning', "Schema type {$t} missing required property", ['type' => $t, 'missing' => $missing]);
                    }
                }
            }
        }

        // ---------- lang / viewport / doctype / charset / zoom ----------
        $htmlEls = $parser->elements('html');
        $lang = $ctx['lang'] ?? ($htmlEls !== [] ? $parser->attr($htmlEls[0], 'lang') : null);
        if (! $lang) {
            $F('ONPAGE-036', 'warning', 'Missing lang attribute on <html>');
            $F('A11Y-005', 'warning', 'Missing html lang (a11y)');
        }
        if (! $ctx['hasViewport']) {
            $F('ONPAGE-039', 'warning', 'Missing/invalid viewport meta');
            $F('MOBILE-001', 'warning', 'Viewport meta missing');
        }
        if (! preg_match('/^\s*<!DOCTYPE html/i', $html)) {
            $F('BP-001', 'warning', 'Missing/invalid DOCTYPE (quirks mode risk)');
        }
        if (! preg_match('/<meta[^>]+charset=["\']?utf-8/i', $html)) {
            $F('BP-002', 'warning', 'UTF-8 charset not declared');
        }
        if (preg_match('/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0*)?[,>]/i', $html)) {
            $F('MOBILE-008', 'warning', 'Zoom disabled (user-scalable=no / maximum-scale=1)');
        }

        // ---------- favicon ----------
        if (($ctx['faviconStatus'] ?? 200) === 404) {
            $F('ONPAGE-037', 'notice', 'Favicon returned 404');
            $F('BP-011', 'notice', 'Favicon 404');
        }

        // ---------- links ----------
        $anchors = $parser->elements('a[href]');
        $generic = 0;
        $internal = 0;
        foreach ($anchors as $el) {
            $anchorText = trim($parser->text($el));
            if (preg_match('/^(click|here|read|more|learn|this|link|go)(\s?(here|more|now))?$/i', $anchorText)) {
                $generic++;
            }
            $href = (string) ($parser->attr($el, 'href') ?? '');
            if (str_starts_with($href, '/') || str_contains($href, $host)) {
                $internal++;
            }
        }
        $anchorCount = count($anchors);
        if ($anchorCount && $generic / $anchorCount > 0.3) {
            $F('CONTENT-011', 'notice', round(100 * $generic / $anchorCount) . '% of anchors are generic ("click here")');
            $F('A11Y-010', 'notice', 'Generic link names reduce a11y/SEO clarity');
        }
        if ($anchorCount > 150) {
            $F('TECH-031', 'notice', "{$anchorCount} links on page", ['expected' => '≤150']);
        }
        if ($internal === 0) {
            $F('CONTENT-010', 'warning', 'No internal links out — dead-end content');
        }

        // ---------- content quality ----------
        if ($words < 100) {
            $F('CONTENT-002', 'critical', "Very thin content ({$words} words)", ['actual' => $words, 'expected' => '≥300']);
        } elseif ($words < 300) {
            $F('CONTENT-001', 'warning', "Thin content ({$words} words)", ['actual' => $words, 'expected' => '≥300']);
        }
        if (preg_match('/lorem\s?ipsum|dolor sit amet/i', $text)) {
            $F('CONTENT-006', 'warning', 'Placeholder text (lorem ipsum) detected');
        }
        $grade = self::fleschKincaidGrade($text);
        if ($grade > 12) {
            $F('CONTENT-004', 'notice', "Reading grade level {$grade} (GOAL <= 12)", ['actual' => $grade]);
        } elseif ($grade > 10 && $words > 200) {
            $F('CONTENT-003', 'notice', "Difficult reading grade {$grade}", ['actual' => $grade]);
        }
        if ($title && $words > 50) {
            preg_match_all('/[a-z0-9]{4,}/i', strtolower($title), $tm);
            $tokens = $tm[0];
            $bodyLower = strtolower($text);
            $allAbsent = $tokens !== [];
            foreach ($tokens as $t) {
                if (str_contains($bodyLower, $t)) {
                    $allAbsent = false;
                    break;
                }
            }
            if ($allAbsent) {
                $F('CONTENT-008', 'notice', 'Title terms absent from body — possible mismatch');
            }
        }
        preg_match_all('/[a-z]{4,}/i', strtolower($text), $wm);
        $freqAll = array_count_values($wm[0]);
        arsort($freqAll);
        $topTok = array_key_first($freqAll);
        if ($topTok !== null && $words > 400 && ($freqAll[$topTok] / max(1, $words)) > 0.035) {
            $F('ONPAGE-035', 'warning', "Possible keyword stuffing (“{$topTok}” ×{$freqAll[$topTok]})");
        }

        // ---------- performance (measured + HTML) ----------
        $ttfb = $ctx['ttfbMs'] ?? null;
        $bytes = $ctx['bytes'] ?? null;
        $blocking = (int) ($ctx['renderBlockingResources'] ?? 0);
        $reqCount = (int) ($ctx['resourceCount'] ?? 0);
        if ($ttfb !== null && $ttfb > 800) {
            $F('PERF-006', $ttfb > 1800 ? 'critical' : 'warning', "TTFB " . round($ttfb) . " ms (>800 ms)", ['actual' => $ttfb, 'expected' => '≤800']);
        }
        if ($bytes !== null && $bytes > 1_500_000) {
            $F('PERF-007', 'warning', 'Page weight ' . round($bytes / 1e6, 2) . ' MB (>1.5 MB)', ['actual' => $bytes, 'expected' => '≤1.5e6']);
        }
        if ($reqCount > 80) {
            $F('PERF-008', 'warning', "{$reqCount} subrequests (>80)", ['actual' => $reqCount, 'expected' => '≤80']);
        }
        if ($blocking > 2) {
            $F('PERF-009', 'warning', "{$blocking} render-blocking resources in <head>", ['actual' => $blocking, 'expected' => '≤2']);
        }
        if (($ctx['thirdPartyBlocking'] ?? 0) > 0) {
            $F('PERF-020', 'warning', "{$ctx['thirdPartyBlocking']} render-blocking third-party script(s)", ['actual' => $ctx['thirdPartyBlocking']]);
        }
        if (($ctx['thirdPartyBytesRatio'] ?? 0) > 0.3) {
            $F('PERF-021', 'warning', 'Third-party bytes are ' . round($ctx['thirdPartyBytesRatio'] * 100) . '% of page', ['actual' => $ctx['thirdPartyBytesRatio']]);
        }
        if ($ttfb !== null && $bytes !== null) {
            if ($ttfb > 800 || $bytes > 1_500_000 || $blocking > 2 || $reqCount > 80) {
                $F('PERF-001', 'warning', 'Render-start budget exceeded (LCP/FCP risk — heuristic)', ['ttfbMs' => $ttfb, 'bytes' => $bytes]);
            }
            $totalMs = $ctx['totalMs'] ?? 0;
            if ($totalMs > 2500 || $bytes > 1_500_000) {
                $F('PERF-004', 'warning', 'First Contentful Paint at risk (heuristic)', ['totalMs' => $totalMs]);
            }
        }
        if ($missingDims > 0) {
            $F('PERF-002', 'warning', 'CLS risk: images without dimensions', ['count' => $missingDims]);
        }
        $inlineJs = '';
        foreach ($parser->elements('script:not([src])') as $el) {
            $inlineJs .= $parser->innerHtml($el) . "\n";
        }
        if (strlen($inlineJs) > 2000) {
            $F('PERF-033', 'warning', 'Heavy inline scripts (long-task risk)', ['bytes' => strlen($inlineJs)]);
        }
        if (! preg_match('/fetchpriority=[\'"]?high/i', $html) && count($imgs) > 0 && ($ctx['lcpImageHeavy'] ?? false)) {
            $F('PERF-016', 'warning', 'LCP/hero image not prioritized');
        }
        $origins3p = (array) ($ctx['thirdPartyOrigins'] ?? []);
        $preconnected = [];
        if (preg_match_all('/<link[^>]+rel=["\']?(?:preconnect|dns-prefetch)["\']?[^>]+href=["\']?(https?:\/\/[^"\'>\s]+)/i', $html, $pm)) {
            foreach ($pm[1] as $href) {
                $h = parse_url($href, PHP_URL_HOST);
                if ($h) {
                    $preconnected[strtolower($h)] = true;
                }
            }
        }
        $missingPreconnect = array_values(array_filter($origins3p, fn ($o) => ! isset($preconnected[strtolower($o)]) && ! UrlTools::isLoopbackHost($o)));
        sort($missingPreconnect);
        if ($missingPreconnect !== []) {
            $shown = implode(', ', array_slice($missingPreconnect, 0, 3)) . (count($missingPreconnect) > 3 ? '…' : '');
            $F('PERF-017', 'notice', "Missing preconnect for {$shown}", ['origins' => array_slice($missingPreconnect, 0, 5)]);
        }
        if (($ctx['compression'] ?? 'unknown') === 'none') {
            $F('PERF-012', 'warning', 'Response not compressed (gzip/br)');
        }
        if ($html && preg_match('/\n\s{4,}\S/', $html) && strlen($html) > 30_000) {
            $F('PERF-024', 'notice', 'HTML appears unminified');
        }
        $domNodes = (int) ($ctx['domNodeCount'] ?? 0);
        if ($domNodes > 1500) {
            $F('PERF-032', 'notice', "DOM has ~{$domNodes} nodes", ['actual' => $domNodes, 'expected' => '≤1500']);
        }
        if (preg_match('/jquery(-|\.)?1\.|jquery(-|\.)?2\./i', $html)) {
            $F('BP-005', 'critical', 'Outdated jQuery detected (<3.5) — known CVEs');
        }
        $jq1 = (bool) preg_match('/jquery[-.]1/i', $html);
        $jq3 = (bool) preg_match('/jquery[-.]3/i', $html);
        if ($jq1 && $jq3) {
            $F('PERF-031', 'warning', 'Multiple jQuery versions loaded');
        }

        // ---------- scripts ----------
        $scripts = $parser->elements('script[src]');
        if (preg_match('/document\.write\s*\(/', $inlineJs) || preg_match('/document\.write/i', $html)) {
            $F('BP-004', 'notice', 'Deprecated document.write() in use');
        }

        // ---------- security ----------
        $h = $headers;
        if (! UrlTools::isLoopbackHost($host) && $scheme === 'http' && $ctx['status'] === 200) {
            $F('SEC-001', 'critical', 'Site reachable over plain HTTP (canonical not HTTPS?)');
        }
        if (preg_match('/<[^>]+(src|href|action|poster)=["\']?http:\/\//i', $html)) {
            $F('SEC-002', 'critical', 'Mixed content: http:// subresources on HTTPS page', ['protocol' => $scheme]);
            $F('TECH-036', 'warning', 'http subresource references');
        }
        if (preg_match('/<[^>]+(src|href|poster)=["\']?http:\/\//i', $html)) {
            $F('TECH-037', 'critical', 'Non-HTTPS asset (mixed content)');
        }
        $hsts = $h['strict-transport-security'] ?? null;
        if (! $hsts) {
            $F('SEC-003', 'warning', 'Strict-Transport-Security header missing', ['expected' => 'max-age=31536000; includeSubDomains']);
        } else {
            if (! preg_match('/max-age=(\d+)/i', $hsts, $mm) || (int) $mm[1] < 31536000 || ! preg_match('/includesubdomains/i', $hsts)) {
                $F('SEC-004', 'notice', 'HSTS weak (needs ≥1 year + includeSubDomains)', ['actual' => $hsts]);
            }
        }
        $csp = $h['content-security-policy'] ?? '';
        if (! $csp) {
            $F('SEC-005', 'warning', 'Content-Security-Policy header missing');
        } else {
            if (preg_match('/unsafe-inline/i', $csp)) {
                $F('SEC-006', 'warning', 'CSP allows unsafe-inline', ['directive' => 'script-src/style-src']);
            }
            if (preg_match('/unsafe-eval/i', $csp)) {
                $F('SEC-007', 'warning', 'CSP allows unsafe-eval');
            }
            if (preg_match('/(^|\s)\*(\s|$|;)/', $csp)) {
                $F('SEC-008', 'warning', 'CSP contains wildcard source');
            }
            if (! preg_match('/frame-ancestors/i', $csp) && empty($h['x-frame-options'])) {
                $F('SEC-009', 'warning', 'No clickjacking protection (frame-ancestors or X-Frame-Options)');
            }
        }
        if (empty($h['x-frame-options'])) {
            $F('SEC-010', 'notice', 'X-Frame-Options missing');
        }
        if (empty($h['x-content-type-options']) || ! preg_match('/nosniff/i', (string) $h['x-content-type-options'])) {
            $F('SEC-011', 'warning', 'X-Content-Type-Options: nosniff missing');
        }
        if (empty($h['referrer-policy'])) {
            $F('SEC-012', 'notice', 'Referrer-Policy header missing');
        }
        if (empty($h['permissions-policy'])) {
            $F('SEC-013', 'notice', 'Permissions-Policy header missing');
        }
        $cookies = $ctx['setCookies'] ?? [];
        if ($cookies !== []) {
            $noSecure = array_filter($cookies, fn ($c) => ! preg_match('/;\s*secure(\s*;|$)/i', $c));
            $noHttpOnly = array_filter($cookies, fn ($c) => ! preg_match('/;\s*httponly(\s*;|$)/i', $c));
            $noSameSite = array_filter($cookies, fn ($c) => ! preg_match('/;\s*samesite=/i', $c));
            if ($noSecure !== []) {
                $F('SEC-014', 'warning', 'Cookie without Secure flag', ['count' => count($noSecure)]);
            }
            if ($noHttpOnly !== []) {
                $F('SEC-015', 'warning', 'Cookie without HttpOnly flag', ['count' => count($noHttpOnly)]);
            }
            if ($noSameSite !== []) {
                $F('SEC-016', 'notice', 'Cookie without SameSite attribute', ['count' => count($noSameSite)]);
            }
        }
        $headerKeys = implode(',', array_keys($h));
        if (stripos($headerKeys, 'x-powered-by') !== false || stripos($headerKeys, 'server') !== false) {
            $srv = $h['server'] ?? '';
            if (preg_match('/[\d.]{3,}/', $srv) || isset($h['x-powered-by'])) {
                $F('SEC-017', 'notice', 'Server/X-Powered-By discloses version', ['server' => $srv, 'xpoweredby' => $h['x-powered-by'] ?? null]);
                $F('PERF-030', 'notice', 'Server header discloses version', ['server' => $srv]);
            }
        }
        if (preg_match('/<form[^>]+action=["\']?http:\/\//i', $html)) {
            $F('SEC-021', 'warning', 'Form posts to an http:// action');
        }
        $cdnScripts = array_values(array_filter($scripts, function ($el) use ($parser, $host) {
            $src = (string) ($parser->attr($el, 'src') ?? '');
            return str_starts_with($src, 'http') && ! str_contains($src, $host);
        }));
        $noSri = count(array_filter($cdnScripts, fn ($el) => $parser->attr($el, 'integrity') === null));
        if ($noSri > 0) {
            $F('SEC-025', 'notice', 'CDN script tag without SRI integrity', ['count' => $noSri]);
        }

        // ---------- a11y ----------
        $unlabeled = 0;
        $labels = [];
        foreach ($parser->elements('label[for]') as $label) { $labels[$label->getAttribute('for')] = true; }
        foreach ($parser->elements('input,select,textarea') as $el) {
            $id = $parser->attr($el, 'id');
            $hasLabel = ($id !== null && isset($labels[$id]))
                || $parser->closest($el, 'label') !== null
                || $parser->attr($el, 'aria-label') !== null
                || $parser->attr($el, 'aria-labelledby') !== null;
            if (! $hasLabel) {
                $unlabeled++;
            }
        }
        if ($unlabeled) {
            $F('A11Y-003', 'critical', "{$unlabeled} form control(s) without label", ['count' => $unlabeled]);
        }
        $tabbable = 0;
        foreach ($parser->elements('[tabindex]') as $el) {
            if ((int) ($parser->attr($el, 'tabindex') ?? 0) > 0) {
                $tabbable++;
            }
        }
        if ($tabbable) {
            $F('A11Y-004', 'critical', "{$tabbable} element(s) with tabindex > 0", ['count' => $tabbable]);
        }
        $idSeen = [];
        $dupIds = 0;
        foreach ($parser->elements('[id]') as $el) {
            $id = $parser->attr($el, 'id');
            if (isset($idSeen[$id])) {
                $dupIds++;
            } else {
                $idSeen[$id] = true;
            }
        }
        if ($dupIds) {
            $F('A11Y-008', 'warning', "{$dupIds} duplicate element ID(s)", ['count' => $dupIds]);
        }
        if (preg_match('/outline\s*:\s*none|outline\s*:\s*0/i', $html)) {
            $F('A11Y-006', 'warning', 'CSS removes focus outline (outline: none)');
        }
        foreach ($parser->elements('[role]') as $el) {
            $role = (string) $parser->attr($el, 'role');
            if (preg_match('/^(locaiton|button\s)/i', $role)) {
                $F('A11Y-007', 'warning', 'Invalid ARIA role value(s)');
                break;
            }
        }
        if ($parser->count('main,[role=main]') === 0) {
            $F('A11Y-011', 'notice', 'No <main> landmark');
        }
        if (! preg_match('/<a[^>]+href=["\']#(content|main)/i', $html)) {
            $F('A11Y-017', 'notice', 'Skip-navigation link not found');
        }
        foreach ($parser->elements('video') as $el) {
            if (count($parser->elements('track[kind=captions],track[kind=subtitles]', $el)) === 0) {
                $F('A11Y-014', 'warning', 'Video without captions track');
            }
        }
        foreach ($parser->elements('video[autoplay],audio[autoplay]') as $el) {
            if ($parser->attr($el, 'muted') === null && $parser->attr($el, 'autoplay') !== null) {
                $F('A11Y-016', 'notice', 'Autoplay media not muted');
            }
        }

        // ---------- best practices ----------
        preg_match_all('/\son(click|error|load|submit|mouseover)=/i', $html, $ihm);
        $inlineHandlers = count($ihm[0]);
        if ($inlineHandlers > 5) {
            $F('BP-003', 'notice', "{$inlineHandlers} inline event handlers (maintainability)", ['count' => $inlineHandlers]);
        }
        $blankNoopener = 0;
        foreach ($parser->elements('a[target=_blank]') as $el) {
            if (! str_contains((string) ($parser->attr($el, 'rel') ?? ''), 'noopener')) {
                $blankNoopener++;
            }
        }
        if ($blankNoopener) {
            $F('BP-004', 'notice', "{$blankNoopener} target=_blank without rel=noopener", ['count' => $blankNoopener]);
        }
        foreach ($parser->elements('iframe') as $el) {
            if ($parser->attr($el, 'title') === null) {
                $F('BP-013', 'warning', 'iframe without title attribute');
            }
        }
        if (preg_match('/<meta[^>]+http-equiv=["\']?refresh/i', $html)) {
            $F('BP-012', 'warning', 'meta refresh used (SEO/a11y anti-pattern)');
        }
        if (! empty($ctx['contentType']) && ! preg_match('/text\/html|application\/xhtml/i', (string) $ctx['contentType'])) {
            $F('BP-010', 'critical', "HTML page served as {$ctx['contentType']}");
        }
        $mismatched = (int) ($ctx['mismatchedTags'] ?? 0);
        if ($mismatched > 0) {
            $F('BP-009', 'warning', "{$mismatched} mismatched tag(s) detected by parser", ['count' => $mismatched]);
        }

        // ---------- caching headers ----------
        $cc = $h['cache-control'] ?? '';
        if ($cc && preg_match('/no-store|no-cache/i', $cc)) {
            $F('PERF-029', 'warning', 'Cache-Control disables caching for HTML/assets', ['actual' => $cc]);
        }
        if (! $cc && $ctx['status'] === 200) {
            $F('PERF-013', 'warning', 'No Cache-Control header');
        }

        // ---------- plain-HTTP enforcement ----------
        if ($scheme === 'http' && $ctx['status'] === 200 && ! UrlTools::isLoopbackHost($host)) {
            $F('TECH-042', 'critical', 'Site serves content over HTTP without redirect to HTTPS');
            // SEC-001 intentionally not repeated here — the security block above emitted it already.
        }

        return $findings;
    }
}
