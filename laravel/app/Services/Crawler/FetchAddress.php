<?php

namespace App\Services\Crawler;

/** Validate before every connection and pin cURL to the chosen address (including redirects). */
final class FetchAddress
{
    public static function pin(string $url): ?array
    {
        $parts = parse_url($url);
        if (! $parts || preg_match('~(?:^|/)(?:\.git(?:/|$)|\.env(?:[./]|$)|backup\.zip$)~i', rawurldecode($parts['path'] ?? '')) || ! in_array($parts['scheme'] ?? '', ['http', 'https'], true) || isset($parts['user']) || isset($parts['pass'])) { return null; }
        $host = trim($parts['host'] ?? '', '[]');
        if ($host === '') { return null; }
        $local = env('WEBOPTI_ALLOW_PRIVATE') === '1' && in_array($host, ['127.0.0.1','localhost','::1'], true);
        if ($local && $host === 'localhost') { $addresses = ['127.0.0.1']; }
        elseif (filter_var($host, FILTER_VALIDATE_IP)) { $addresses = [$host]; }
        else {
            if (! filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME) || preg_match('/^(?:0x[a-f\d]+|[\d.]+)$/i', $host)) { return null; }
            $records = dns_get_record($host, DNS_A | DNS_AAAA) ?: [];
            $addresses = array_merge(array_column($records, 'ip'), array_column($records, 'ipv6'));
        }
        if (! $addresses) { return null; }
        foreach ($addresses as $address) {
            if (! ($local && in_array($address, ['::1','127.0.0.1'], true)) && ! filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_GLOBAL_RANGE)) { return null; }
        }
        $ip = $addresses[0]; $port = $parts['port'] ?? ($parts['scheme'] === 'https' ? 443 : 80);
        return filter_var($host, FILTER_VALIDATE_IP) ? [] : [$host . ':' . $port . ':' . (str_contains($ip, ':') ? '[' . $ip . ']' : $ip)];
    }
}
