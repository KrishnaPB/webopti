<?php

namespace App\Services\Crawler;

use App\Support\UrlTools;

/**
 * Synchronous HTTP fetcher with manual redirect tracking — port of server/analyse/fetch.mjs.
 *
 * Built directly on ext-curl (not Guzzle) because we need the full timing split
 * (DNS/TCP/TLS/TTFB) and redirect Location introspection per hop.
 *
 * @return array{status:int, headers:array<string,string>, setCookies:array<int,string>, body:string,
 *                finalUrl:string, redirectChain:array<int,array{url:string,status:int,location:?string,ms:float}>,
 *                timings:array<string,float>, rawBytes:int, compression:string, error:?string}
 */
final class Fetcher
{
    private const MAX_REDIRECT_HOPS = 10;

    /** @return array<string,mixed> */
    public static function fetch(string $url, string $method = 'GET', int $maxHops = self::MAX_REDIRECT_HOPS, ?RobotsPolicy $robots = null): array
    {
        $current = $url;
        $chain = [];
        $seen = [];

        for ($hop = 0; $hop <= $maxHops; $hop++) {
            $t0 = microtime(true);
            $pin = FetchAddress::pin($current);
            if ($pin === null || ($robots && ! $robots->allows($current))) { return self::failure($current, $chain, 'Target outside crawl policy', 0); }
            $ch = curl_init($current);
            $body = '';
            $responseHeaders = [];
            $setCookies = [];
            curl_setopt_array($ch, [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_NOBODY => $method === 'HEAD',
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HEADER => false,
                CURLOPT_PROXY => '',
                CURLOPT_RESOLVE => $pin,
                CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$body): int {
                    if (strlen($body) + strlen($chunk) > 5 * 1024 * 1024) { return 0; }
                    $body .= $chunk; return strlen($chunk);
                },
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_TIMEOUT => 20,
                CURLOPT_CONNECTTIMEOUT => 8,
                CURLOPT_ENCODING => '',            // accept gzip/br/deflate, auto-decompress (libcurl does this)
                CURLOPT_USERAGENT => 'WebOptiBot/1.0 (+https://github.com/KrishnaPB/webopti)',
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HEADERFUNCTION => function ($ch, string $line) use (&$responseHeaders, &$setCookies): int {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, 'HTTP/')) {
                        return strlen($line);
                    }
                    $pos = strpos($trimmed, ':');
                    if ($pos === false) {
                        return strlen($line);
                    }
                    $name = strtolower(trim(substr($trimmed, 0, $pos)));
                    $value = trim(substr($trimmed, $pos + 1));
                    if ($name === 'set-cookie') {
                        $setCookies[] = $value;         // never overwrite — multiple Set-Cookie headers
                    } else {
                        $responseHeaders[$name] = isset($responseHeaders[$name]) ? $responseHeaders[$name] . ', ' . $value : $value;
                    }
                    return strlen($line);
                },
            ]);
            $raw = curl_exec($ch);
            $err = curl_error($ch);
            $info = curl_getinfo($ch);
            curl_close($ch);
            $ms = (microtime(true) - $t0) * 1000;

            if ($raw === false || $err !== '') {
                return self::failure($current, $chain, $err !== '' ? $err : 'fetch failed', $ms);
            }

            $status = (int) ($info['http_code'] ?? 0);

            $timings = [
                'dnsMs' => (float) (($info['namelookup_time'] ?? 0) * 1000),
                'tcpMs' => (float) ((($info['connect_time'] ?? 0) - ($info['namelookup_time'] ?? 0)) * 1000),
                'tlsMs' => max(0, (($info['appconnect_time'] ?? 0) - ($info['connect_time'] ?? 0)) * 1000),
                'ttfbMs' => (float) (($info['starttransfer_time'] ?? 0) * 1000),
                'totalMs' => (float) (($info['total_time'] ?? 0) * 1000),
            ];

            if ($status >= 300 && $status < 400 && ! empty($responseHeaders['location'])) {
                $location = $responseHeaders['location'];
                $target = self::resolveRedirect($current, $location);
                $chain[] = ['url' => $current, 'status' => $status, 'location' => $location, 'ms' => round($ms, 3)];
                $seen[$current] = true;
                if (isset($seen[$target])) {
                    return self::failure($current, $chain, 'redirect loop detected', $ms);
                }
                if ($hop === $maxHops || parse_url($target, PHP_URL_HOST) !== parse_url($url, PHP_URL_HOST)
                    || parse_url($url, PHP_URL_PORT) !== parse_url($target, PHP_URL_PORT) || ($robots && ! $robots->allows($target))) {
                    return array_merge(self::failure($target, $chain, 'Redirect not followed', $ms), ['status' => $status, 'headers' => $responseHeaders]);
                }
                $current = $target;
                continue;
            }

            $compression = self::compressionOf($responseHeaders);

            return [
                'status' => $status,
                'headers' => $responseHeaders,
                'setCookies' => $setCookies,
                'body' => $body,
                'finalUrl' => $current,
                'redirectChain' => $chain,
                'timings' => $timings,
                'rawBytes' => (int) ($info['size_download'] ?? strlen($body)),
                'httpVersion' => ($info['http_version'] ?? 0) === CURL_HTTP_VERSION_1_1 ? '1.1' : null,
                'compression' => $compression,
                'error' => null,
            ];
        }

        return self::failure($current, $chain, 'too many redirects', 0.0);
    }

    /** @param array<int,array{url:string,status:int,location:?string,ms:float}> $chain @return array<string,mixed> */
    private static function failure(string $url, array $chain, string $error, float $ms): array
    {
        return [
            'status' => 0,
            'headers' => [],
            'setCookies' => [],
            'body' => '',
            'finalUrl' => $url,
            'redirectChain' => $chain,
            'timings' => ['dnsMs' => 0.0, 'tcpMs' => 0.0, 'tlsMs' => 0.0, 'ttfbMs' => 0.0, 'totalMs' => $ms],
            'rawBytes' => 0,
            'compression' => 'unknown',
            'error' => $error,
        ];
    }

    private static function resolveRedirect(string $base, string $location): string
    {
        try {
            return (string) \GuzzleHttp\Psr7\UriResolver::resolve(new \GuzzleHttp\Psr7\Uri($base), new \GuzzleHttp\Psr7\Uri(trim($location)));
        } catch (\Throwable) { return $base; }
    }

    /** @param array<string,string> $headers */
    private static function compressionOf(array $headers): string
    {
        $enc = strtolower($headers['content-encoding'] ?? '');
        if (str_contains($enc, 'br')) {
            return 'br';
        }
        if (str_contains($enc, 'gzip')) {
            return 'gzip';
        }
        if (isset($headers['content-encoding'])) {
            return 'gzip';
        }
        return 'none';
    }
}
