<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Serves the bundled demo site (resources/demo-site/) through Laravel.
 *
 * Why not public/? `php artisan serve` (and nginx try_files) would serve the
 * physical files directly, bypassing the app — and the demo NEEDS an
 * intentional vulnerability for the audit to find: services.html is served
 * with an insecure Set-Cookie (no Secure/HttpOnly/SameSite), matching the
 * Node reference server.
 *
 * NOTE: the file tree is trusted (committed fixture); the path normalization
 * below still refuses traversal for defense in depth.
 */
class DemoController extends Controller
{
    private const MIME = [
        'html' => 'text/html; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'js' => 'text/javascript; charset=utf-8',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'gif' => 'image/gif',
        'svg' => 'image/svg+xml',
        'webp' => 'image/webp',
        'ico' => 'image/x-icon',
        'json' => 'application/json',
        'txt' => 'text/plain; charset=utf-8',
        'xml' => 'application/xml',
        'webmanifest' => 'application/manifest+json',
    ];

    public function serve(Request $request, ?string $path = null): Response
    {
        $path = $path === null || $path === '/' ? 'index.html' : ltrim($path, '/');
        if (str_contains($path, "\0")) {
            return response('Bad path', 400);
        }
        if ($path === 'redirect' || $path === 'redirect-hop') {
            return redirect($path === 'redirect' ? '/demo-site/redirect-hop' : '/demo-site/target.html', 301);
        }
        // Normalize and refuse traversal outside the fixture directory.
        $base = realpath(resource_path('demo-site'));
        $file = realpath($base . '/' . $path);
        if ($file === false || $base === false) {
            return response('Not found', 404);
        }
        $inside = str_starts_with($file, $base . DIRECTORY_SEPARATOR) || $file === $base;
        if (! $inside) {
            return response('Not found', 404);
        }
        if (is_dir($file)) {
            $file = realpath($file . '/index.html');
            if ($file === false) {
                return response('Not found', 404);
            }
        }
        $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
        $headers = ['Content-Type' => self::MIME[$ext] ?? 'application/octet-stream'];
        // Intentional insecure cookie — the whole point of the demo.
        if (basename($file) === 'services.html') {
            $headers['Set-Cookie'] = 'session=DEMO_INSECURE_COOKIE; Path=/';
        }
        $headers['Cache-Control'] = 'no-cache';
        return response(file_get_contents($file), 200, $headers);
    }
}
