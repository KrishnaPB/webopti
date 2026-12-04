<?php

namespace App\Support;

/**
 * URL normalization shared by crawler and site rules — port of server/util.mjs.
 * Strips fragments, drops tracking params, sorts the rest, optionally collapses
 * directory-index files (/index.html → /) behind WEBOPTI_COLLAPSE_INDEX=0.
 */
final class UrlTools
{
    private const DROP_PARAM = '/^(utm_|gclid|fbclid|mc_cid|mc_eid|sessionid|sid|phpsessid|_ga)/i';

    /** @return array{normalized:string, hash:string} */
    public static function normalize(string $raw): array
    {
        $parts = parse_url($raw);
        if ($parts === false || empty($parts['host'])) {
            return ['normalized' => $raw, 'hash' => sha1('url:' . $raw)];
        }
        $scheme = strtolower($parts['scheme'] ?? 'http');
        $host = strtolower($parts['host']);
        $port = isset($parts['port']) ? (int) $parts['port'] : null;
        if (($scheme === 'http' && $port === 80) || ($scheme === 'https' && $port === 443)) {
            $port = null;
        }
        $path = $parts['path'] ?? '/';
        if ($path === '') {
            $path = '/';
        }
        if (env('WEBOPTI_COLLAPSE_INDEX', '1') !== '0') {
            $path = preg_replace('#/(index)(\.(html?|php|aspx?|jsp))?$#i', '/', $path) ?? $path;
        }

        $query = '';
        if (! empty($parts['query'])) {
            $pairs = [];
            foreach (explode('&', $parts['query']) as $part) {
                if ($part === '') { continue; }
                [$key, $value] = array_pad(explode('=', $part, 2), 2, '');
                $key = urldecode($key);
                if (! preg_match(self::DROP_PARAM, $key)) { $pairs[] = [$key, urldecode($value)]; }
            }
            usort($pairs, fn ($a, $b) => strcmp($a[0], $b[0]));
            $encode = fn ($v) => str_replace('%2A', '*', urlencode($v)); // URLSearchParams form encoding
            if ($pairs !== []) { $query = '?' . implode('&', array_map(fn ($pair) => $encode($pair[0]) . '=' . $encode($pair[1]), $pairs)); }
        }

        $normalized = $scheme . '://' . $host . ($port ? ':' . $port : '') . $path . $query;
        return ['normalized' => $normalized, 'hash' => hash('sha256', $normalized)];
    }

    public static function wordCount(string $text): int
    {
        $words = preg_split('/\s+/u', trim($text)) ?: [];
        return count(array_filter($words, fn ($w) => $w !== ''));
    }

    public static function normalizeText(?string $text): string
    {
        return strtolower(preg_replace('/\s+/u', ' ', trim((string) $text)) ?? '');
    }

    public static function origin(string $url): string
    {
        $p = parse_url($url); $scheme = strtolower($p['scheme'] ?? ''); $port = $p['port'] ?? null;
        return $scheme . '://' . strtolower($p['host'] ?? '') . ($port && $port !== ($scheme === 'https' ? 443 : 80) ? ":{$port}" : '');
    }

    public static function fullCrawl(string $url): bool
    {
        return in_array(self::origin($url), array_map('trim', explode(',', (string) env('WEBOPTI_AUDIT_ORIGINS', ''))), true)
            || (env('WEBOPTI_ALLOW_PRIVATE') === '1' && in_array(parse_url($url, PHP_URL_HOST), ['localhost','127.0.0.1','[::1]'], true));
    }

    public static function isLoopbackHost(string $host): bool
    {
        return (bool) preg_match('/^(localhost|127\.|0\.0\.0\.0|\[?::1\]?|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i', $host);
    }
}
