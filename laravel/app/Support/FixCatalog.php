<?php
// GENERATED from server/analyse/fixes.mjs — curated, multi-stack fix templates (keyed by catalog fix_type).
namespace App\Support;

final class FixCatalog
{
    /** @return array<string, array{title:string,effort:string,impact:string,snippets:array<string,string>}> */
    public static function templates(): array
    {
        return [
        'status_5xx' => ['title' => 'Fix the 5xx: check app logs, fix the crash or upstream dependency, add retries/circuit breaker', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['shell' => 'tail -f storage/logs/laravel.log  # Laravel
pm2 logs app                # Node
journalctl -u app -f        # systemd']],
        'status_4xx' => ['title' => 'Restore the URL or add a 301 to the current equivalent; fix internal links pointing here', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['shell' => '# Find all internal references to the dead URL
grep -R "OLD_PATH" ./resources ./app ./content --include="*.php" --include="*.blade.php" -n']],
        'soft_404' => ['title' => 'Return a real 404 status for missing pages (or index the content properly)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['node' => 'res.status(404).send(\'Not found\');', 'laravel' => 'abort(404); // or: return response()->view(\'errors.404\', [], 404);']],
        'redirect_chain' => ['title' => 'Collapse redirect chains to a single hop (301 → final destination)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['nginx' => '# Replace: /a → /b → /c  with a direct:
rewrite ^/a$ /c permanent;']],
        'canonical_missing' => ['title' => 'Add a self-referencing canonical to every indexable page', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<link rel="canonical" href="https://www.example.com/this-page" />', 'laravel' => '{{-- in your layout head --}}
<link rel="canonical" href="{{ url()->current() }}" />']],
        'canonical_status' => ['title' => 'Canonical must point to a live, 200, indexable URL — update it or remove it', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<link rel="canonical" href="https://www.example.com/this-page" />']],
        'canonical_conflict' => ['title' => 'Remove noindex when a canonical is declared (contradiction) — keep one directive', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<meta name="robots" content="index,follow" />
<link rel="canonical" href="https://www.example.com/this-page" />']],
        'canonical_domain' => ['title' => 'Only use cross-domain canonicals for intentional syndication; otherwise self-canonical', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['html' => '<link rel="canonical" href="https://www.example.com/this-page" />']],
        'canonical_typo' => ['title' => 'Fix the canonical attribute spelling/structure', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<link rel="canonical" href="https://www.example.com/this-page" />']],
        'noindex_linked' => ['title' => 'Remove internal links to noindex pages, or make them indexable', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'x_robots' => ['title' => 'Remove the X-Robots-Tag: noindex header (or scope it to private routes only)', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => '# Remove the offending header instead of adding more
proxy_hide_header X-Robots-Tag;', 'laravel' => '// routes/web.php — scope noindex to authenticated/admin area only
Route::middleware(\'auth\')->group(fn () => Route::get(\'/admin\', ...)->withHeader(\'X-Robots-Tag\', \'noindex\'));']],
        'robots_missing' => ['title' => 'Publish a valid robots.txt at the site root', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['html' => 'User-agent: *
Allow: /
Sitemap: https://www.example.com/sitemap.xml']],
        'robots_assets' => ['title' => 'Stop disallowing CSS/JS — crawlers need them for rendering', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => 'User-agent: *
Allow: /assets/
Allow: /wp-content/
Sitemap: https://www.example.com/sitemap.xml']],
        'robots_all' => ['title' => 'Remove the site-wide “Disallow: /”', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => 'User-agent: *
Allow: /
Sitemap: https://www.example.com/sitemap.xml']],
        'sitemap_missing' => ['title' => 'Generate and submit an XML sitemap (canonical, 200, indexable URLs only)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => ['laravel' => '// php artisan (spatie/laravel-sitemap)
php artisan sitemap:generate
// or: route cache → /sitemap.xml', 'node' => '// app/sitemap.ts (Next-style) or generate at build time and serve /sitemap.xml', 'shell' => '# Quick start with Python
python -c "print(open(\'urls.txt\').read())" > sitemap.xml']],
        'orphan' => ['title' => 'Add internal links to the orphan page from relevant parents (nav, hub, related content)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'crawl_depth' => ['title' => 'Reduce click-depth: link from nav or a hub page so key content is ≤3 clicks from home', 'effort' => 'L', 'impact' => 'medium', 'snippets' => []],
        'internal_redirect' => ['title' => 'Point internal links at the final URL to save a hop and keep signals clean', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['shell' => 'grep -R "href="/OLD_PATH"" ./resources | cut -d: -f1']],
        'broken_internal' => ['title' => 'Fix or redirect the broken internal link target (301 to the replacement, or restore the page)', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'rewrite ^/old-path$ /new-path permanent;', 'laravel' => 'Route::redirect(\'/old-path\', \'/new-path\', 301);']],
        'link_count' => ['title' => 'Trim navigational clutter; move rarely-used links behind hubs', 'effort' => 'M', 'impact' => 'low', 'snippets' => []],
        'dup_exact' => ['title' => 'Canonicalize or 301 duplicate pages into one URL', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['html' => '<link rel="canonical" href="https://www.example.com/this-page" />', 'nginx' => 'rewrite ^/page-copy$ /page permanent;']],
        'dup_near' => ['title' => 'Merge near-duplicate pages or differentiate + canonicalize', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'mixed_scheme' => ['title' => 'Rewrite http:// references to https:// (all subresources and links)', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'sub_filter \'http://www.example.com\' \'https://www.example.com\';
sub_filter_once off;']],
        'mixed_content' => ['title' => 'Serve every asset over HTTPS; add upgrade-insecure-requests as a safety net', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<meta http-equiv="Content-Security-Policy" content="upgrade-insecure-requests">']],
        'https_redirect' => ['title' => '301-redirect all http:// traffic to https:// and enable HSTS', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'server { listen 80; server_name example.com; return 301 https://$host$request_uri; }', 'apache' => 'RewriteEngine On
RewriteCond %{HTTPS} off
RewriteRule ^(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]']],
        'title_missing' => ['title' => 'Write a unique 30–60 char title with the primary keyword front-loaded', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<title>Primary Keyword — Brand | Short supporting phrase</title>
<meta name="description" content="Compelling 150-char description with benefit + soft CTA.">', 'laravel' => '<title>{{ $page->meta_title ?? $page->title }} — {{ config(\'app.name\') }}</title>']],
        'title_length' => ['title' => 'Rewrite title to 30–60 characters', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<title>Keyword Phrase — Site Name</title>
<meta name="description" content="Description…">']],
        'title_dup' => ['title' => 'Make each title unique (append page-specific qualifier)', 'effort' => 'M', 'impact' => 'high', 'snippets' => []],
        'title_stuff' => ['title' => 'Remove repeated keywords from the title; keep one natural phrase', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'meta_desc_missing' => ['title' => 'Write a compelling 70–160 char meta description with a soft CTA', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<title>Page Title</title>
<meta name="description" content="Benefit-led 150-160 char summary ending with a clear call to action.">']],
        'meta_desc_length' => ['title' => 'Adjust meta description to 70–160 characters', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'meta_desc_dup' => ['title' => 'Give every indexable page a unique description', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'h1_missing' => ['title' => 'Add exactly one descriptive H1 per page', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<h1>Primary Topic of This Page</h1>']],
        'h1_multiple' => ['title' => 'Keep a single H1; demote the others to H2/H3', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'h1_length' => ['title' => 'Shorten H1 to ≤ 70 characters', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'heading_order' => ['title' => 'Use a logical h1→h2→h3 outline (never skip levels)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'heading_empty' => ['title' => 'Remove or fill empty headings', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'url_length' => ['title' => 'Shorten the URL slug (≤ 75 chars, 3–5 words)', 'effort' => 'M', 'impact' => 'low', 'snippets' => []],
        'url_chars' => ['title' => 'Lowercase, hyphenated, no underscores in URLs; 301 from legacy', 'effort' => 'M', 'impact' => 'low', 'snippets' => ['nginx' => 'rewrite ^/Old_Path$ /new-path permanent;']],
        'url_params' => ['title' => 'Consolidate parameter URLs with canonical/robots handling', 'effort' => 'M', 'impact' => 'low', 'snippets' => []],
        'img_alt' => ['title' => 'Add descriptive alt text (or empty alt="" for decorative images)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => ['html' => '<img src="team.webp" alt="WebOpti team reviewing a launch dashboard" width="1200" height="675" loading="lazy">']],
        'img_alt_quality' => ['title' => 'Replace filename-like alt text with human-meaningful descriptions', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'img_dimensions' => ['title' => 'Set width/height (or CSS aspect-ratio) to prevent layout shift', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<img src="hero.webp" alt="…" width="1600" height="900" style="aspect-ratio: 16/9" fetchpriority="high">']],
        'img_format' => ['title' => 'Serve WebP/AVIF (keep JPG/PNG fallback with <picture>)', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['html' => '<picture>
  <source srcset="hero.avif" type="image/avif">
  <source srcset="hero.webp" type="image/webp">
  <img src="hero.jpg" alt="…" width="1600" height="900">
</picture>', 'shell' => '# Batch convert
mkdir -p out && for f in *.jpg *.png; do cwebp -q 80 "$f" -o "out/${f%.*}.webp"; done']],
        'img_weight' => ['title' => 'Compress/resize oversized images; target < 200KB heroes, < 100KB inline', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['shell' => 'cwebp -q 80 -resize 1600 0 hero.jpg -o hero.webp
# or: npx sharp-cli -i hero.jpg -o out/ --webp -q 80']],
        'img_lazy' => ['title' => 'loading="lazy" on below-fold images (keep hero eager + fetchpriority=high)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<img src="a.webp" alt="…" loading="lazy" decoding="async" width="800" height="600">']],
        'img_srcset' => ['title' => 'Provide srcset/sizes for responsive images', 'effort' => 'M', 'impact' => 'medium', 'snippets' => ['html' => '<img src="card-800.webp" srcset="card-400.webp 400w, card-800.webp 800w, card-1600.webp 1600w" sizes="(max-width:600px) 100vw, 50vw" alt="…">']],
        'og_missing' => ['title' => 'Add og:title/description/image (1200×630) + twitter:card', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<meta property="og:title" content="Page Title">
<meta property="og:description" content="…">
<meta property="og:image" content="https://www.example.com/og/card.png">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">']],
        'twitter_missing' => ['title' => 'Add twitter:card (summary_large_image) to match OG', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['html' => '<meta name="twitter:card" content="summary_large_image">']],
        'schema_missing' => ['title' => 'Add JSON-LD structured data matching the page type', 'effort' => 'M', 'impact' => 'medium', 'snippets' => ['html' => '<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"…","datePublished":"2026-11-28","author":{"@type":"Person","name":"Author"}}
</script>', 'laravel' => '// spatie/laravel-schema-org or view-composer injecting schema partials']],
        'schema_parse' => ['title' => 'Fix the JSON-LD syntax error (validate at validator.schema.org)', 'effort' => 'S', 'impact' => 'high', 'snippets' => []],
        'schema_required' => ['title' => 'Add the required properties for the detected schema type', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'html_lang' => ['title' => 'Set <html lang="en"> (correct locale per page)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<html lang="en">']],
        'favicon' => ['title' => 'Provide /favicon.ico (and a 180×180 apple-touch-icon)', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'viewport' => ['title' => 'Add a standard responsive viewport meta', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['html' => '<meta name="viewport" content="width=device-width, initial-scale=1">']],
        'ttfb' => ['title' => 'Cut TTFB: cache at the edge/page level, optimize DB queries, enable OPcache; target ≤ 800ms', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['nginx' => 'location / { proxy_cache my_cache; proxy_cache_valid 200 5m; proxy_pass http://app; }', 'laravel' => 'Cache::remember(\'page:\'.request()->path(), 300, fn() => view(...)->render());']],
        'page_weight' => ['title' => 'Budget the page: compress images, drop unused JS/CSS, lazy-load below fold; target ≤ 1.5MB', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['shell' => 'npx bundle-wizard  # audit JS bloat']],
        'request_count' => ['title' => 'Reduce requests: bundle/defer JS, sprite/inline SVG icons, HTTP/2 helps but budget still applies', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'render_blocking' => ['title' => 'Defer/async non-critical JS; split critical CSS inline; preload the LCP asset', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['html' => '<link rel="preload" as="image" href="hero.avif" fetchpriority="high">
<script src="app.js" defer></script>
<link rel="stylesheet" href="app.css" media="print" onload="this.media=\'all\'">']],
        'tbt_heuristic' => ['title' => 'Ship less JS: code-split, remove jQuery-era plugins, defer third-party', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'cls_heuristic' => ['title' => 'Reserve space for media/ads/iframes; avoid injecting content above existing content', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'fcp_heuristic' => ['title' => 'Improve FCP: reduce server time + critical bytes; inline critical CSS', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'lcp_heuristic' => ['title' => 'Attack LCP: preload hero image, fast server, no render-blocking CSS/JS before it', 'effort' => 'M', 'impact' => 'high', 'snippets' => []],
        'lcp_image_weight' => ['title' => 'Compress/resize the LCP image; serve AVIF/WebP; ≤ ~150KB ideally', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['shell' => 'cwebp -q 78 -resize 1600 0 hero.jpg -o hero.webp']],
        'lcp_priority' => ['title' => 'fetchpriority="high" (or rel=preload) on the LCP image; lazy-load everything else', 'effort' => 'S', 'impact' => 'high', 'snippets' => []],
        'preconnect' => ['title' => 'Add preconnect/dns-prefetch for critical third-party origins', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['html' => '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="dns-prefetch" href="https://analytics.example.com">']],
        'thirdparty_blocking' => ['title' => 'Load third-party asynchronously or behind a facade/interaction', 'effort' => 'M', 'impact' => 'high', 'snippets' => []],
        'thirdparty_weight' => ['title' => 'Audit third-party bytes; self-host what you can; drop the rest', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'unused_js' => ['title' => 'Remove/defer unused JS (bundle analyzer → split/route-level chunks)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'compression' => ['title' => 'Enable Brotli (preferred) or Gzip for text responses', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'brotli on;
brotli_types text/plain text/css application/javascript application/json image/svg+xml;
# or fallback gzip:
gzip on;
gzip_types text/plain text/css application/javascript application/json image/svg+xml;', 'apache' => 'AddOutputFilterByType DEFLATE text/html text/css application/javascript application/json image/svg+xml']],
        'cache_headers' => ['title' => 'Fingerprinted assets: Cache-Control: public, max-age=31536000, immutable; HTML: no-cache', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'location ~* \\.(js|css|png|jpe?g|webp|avif|woff2)$ {
  add_header Cache-Control "public, max-age=31536000, immutable";
}
location / { add_header Cache-Control "no-cache"; }', 'laravel' => '// config/filesystems or response macro — set immutable cache headers for /build assets']],
        'cache_nostore' => ['title' => 'Remove no-store/no-cache from static assets; reserve it for private HTML', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'html_minification' => ['title' => 'Minify HTML in production (safe mode: keep pre/textarea semantics)', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'dom_size' => ['title' => 'Shrink the DOM (virtualize long lists; remove wrapper soup)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'inline_js' => ['title' => 'Move heavy inline scripts into deferred external bundles', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'dup_libs' => ['title' => 'Load one version of each library', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'minification' => ['title' => 'Minify JS/CSS in the build (esbuild/terser/cssnano)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'hsts_missing' => ['title' => 'Enable HSTS ≥ 1 year with includeSubDomains (preload when ready)', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'hsts_weak' => ['title' => 'Strengthen HSTS: max-age ≥ 31536000, includeSubDomains, then preload', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'csp_missing' => ['title' => 'Deploy a CSP — start Report-Only, tighten, then enforce', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'csp_unsafe_inline' => ['title' => 'Remove unsafe-inline: use nonces/hashes for legitimate inline scripts', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['html' => '<script nonce="{{ cspNonce() }}">…</script>', 'laravel' => '// Generate per-request nonce in middleware; inject via view::share']],
        'csp_unsafe_eval' => ['title' => 'Remove unsafe-eval; refactor eval-style code', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'csp_wildcard' => ['title' => 'Replace wildcard sources with explicit hosts', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'clickjacking' => ['title' => 'Add frame-ancestors in CSP (or X-Frame-Options)', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'xfo_missing' => ['title' => 'Add X-Frame-Options (or CSP frame-ancestors)', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'xcto_missing' => ['title' => 'Add X-Content-Type-Options: nosniff', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'referrer_policy' => ['title' => 'Add Referrer-Policy: strict-origin-when-cross-origin', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'permissions_policy' => ['title' => 'Add Permissions-Policy disabling unused features', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['nginx' => '# /etc/nginx/conf.d/webopti-headers.conf (inside server { … })
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# CSP: start in Report-Only, then enforce. Adapt sources to your assets.
add_header Content-Security-Policy-Report-Only "default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'" always;', 'apache' => '# .htaccess (mod_headers)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=()"
</IfModule>', 'laravel' => '// app/Http/Middleware/SecurityHeaders.php (register in bootstrap/app.php)
public function handle($request, Closure $next) {
    $response = $next($request);
    $response->headers->set(\'Strict-Transport-Security\', \'max-age=31536000; includeSubDomains; preload\');
    $response->headers->set(\'X-Content-Type-Options\', \'nosniff\');
    $response->headers->set(\'X-Frame-Options\', \'SAMEORIGIN\');
    $response->headers->set(\'Referrer-Policy\', \'strict-origin-when-cross-origin\');
    $response->headers->set(\'Permissions-Policy\', \'camera=(), microphone=(), geolocation=()\');
    return $response;
}']],
        'cookie_secure' => ['title' => 'Set Secure (with HTTPS) on every cookie', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['laravel' => 'config/session.php → \'secure\' => env(\'SESSION_SECURE_COOKIE\', true)', 'node' => 'res.cookie(\'sid\', token, { httpOnly: true, secure: true, sameSite: \'lax\' });']],
        'cookie_httponly' => ['title' => 'Set HttpOnly on session/auth cookies', 'effort' => 'S', 'impact' => 'high', 'snippets' => []],
        'cookie_samesite' => ['title' => 'Set SameSite=Lax (or Strict) on cookies', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'server_disclosure' => ['title' => 'Strip/override Server & X-Powered-By version strings', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['nginx' => 'server_tokens off;
proxy_hide_header X-Powered-By;']],
        'form_action' => ['title' => 'Point form actions at HTTPS endpoints only', 'effort' => 'S', 'impact' => 'high', 'snippets' => []],
        'exposed_files' => ['title' => 'Block dotfiles at the web server — return 404 for /.env, /.git/', 'effort' => 'S', 'impact' => 'high', 'snippets' => ['nginx' => 'location ~ /\\.(?!well-known) { deny all; return 404; }', 'apache' => 'RedirectMatch 404 /\\..*$', 'laravel' => 'Route::any(\'/.{dotfile}\', fn () => abort(404))->where(\'dotfile\', \'.*\'); // last-resort, prefer web-server deny']],
        'sri_missing' => ['title' => 'Add integrity + crossorigin to CDN scripts', 'effort' => 'S', 'impact' => 'low', 'snippets' => ['html' => '<script src="https://cdn.example.com/lib.min.js" integrity="sha384-…" crossorigin="anonymous"></script>']],
        'form_label' => ['title' => 'Associate every input with a <label for> or aria-label', 'effort' => 'M', 'impact' => 'high', 'snippets' => ['html' => '<label for="email">Email</label>
<input id="email" name="email" type="email" required>']],
        'keyboard' => ['title' => 'Make interactive elements natively focusable (button/a) or add tabindex="0" + key handlers', 'effort' => 'M', 'impact' => 'high', 'snippets' => []],
        'focus_outline' => ['title' => 'Restore a visible :focus-visible outline', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => 'a:focus-visible,button:focus-visible{outline:2px solid currentColor;outline-offset:2px}']],
        'aria_misuse' => ['title' => 'Fix invalid ARIA roles/attributes against the ARIA spec', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'dup_id' => ['title' => 'Ensure every id is unique; use classes for styling', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'landmarks' => ['title' => 'Wrap content in <main>, <nav>, <header>, <footer> landmarks', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'skip_link' => ['title' => 'Add a “Skip to content” link as the first focusable element', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<a class="skip-link" href="#main">Skip to content</a>']],
        'video_captions' => ['title' => 'Provide <track kind="captions"> for videos', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'autoplay' => ['title' => 'Mute autoplay media (or never autoplay)', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'doctype' => ['title' => 'Start every page with <!DOCTYPE html>', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<!DOCTYPE html>
<html lang="en">']],
        'charset' => ['title' => 'Declare <meta charset="utf-8"> as the first meta', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<meta charset="utf-8">']],
        'meta_refresh' => ['title' => 'Replace meta refresh with a real 301 redirect', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['nginx' => 'rewrite ^/old$ /new permanent;']],
        'iframe_title' => ['title' => 'Add title="" to every iframe', 'effort' => 'S', 'impact' => 'medium', 'snippets' => []],
        'thin_content' => ['title' => 'Expand to ≥ 300 words: cover the topic fully (or noindex with a reason)', 'effort' => 'L', 'impact' => 'high', 'snippets' => []],
        'readability' => ['title' => 'Shorten sentences, common words; aim for grade ≤ 10–12', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'lorem' => ['title' => 'Replace placeholder copy with real content before publishing', 'effort' => 'S', 'impact' => 'high', 'snippets' => []],
        'title_body_mismatch' => ['title' => 'Align title with body copy (search intent match)', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'dead_end' => ['title' => 'Add 2–5 contextual internal links to related pages', 'effort' => 'M', 'impact' => 'medium', 'snippets' => []],
        'anchor_generic' => ['title' => 'Use descriptive anchor text naming the destination', 'effort' => 'M', 'impact' => 'low', 'snippets' => []],
        'anchor_external' => ['title' => 'Name external destinations descriptively', 'effort' => 'S', 'impact' => 'low', 'snippets' => []],
        'no_zoom' => ['title' => 'Remove maximum-scale/user-scalable — allow pinch zoom', 'effort' => 'S', 'impact' => 'medium', 'snippets' => ['html' => '<meta name="viewport" content="width=device-width, initial-scale=1">']],
        ];
    }

    /** Mirror of the Node fixFor(): catalog fix_type → template (with generic fallback). */
    public static function for(string $ruleId): array
    {
        $map = RuleCatalog::byId();
        $fixType = $map[$ruleId]['fixType'] ?? null;
        $templates = self::templates();
        if ($fixType && isset($templates[$fixType])) {
            $t = $templates[$fixType];
            return ['title' => $t['title'], 'fixType' => $fixType, 'effort' => $t['effort'], 'impact' => $t['impact'],
                'primary' => self::primarySnippet($t['snippets']), 'snippets' => $t['snippets']];
        }
        return ['title' => "Review and remediate {$ruleId} — see https://web.dev or https://developer.mozilla.org for guidance",
            'fixType' => $fixType ?? 'generic', 'effort' => 'M', 'impact' => 'medium', 'primary' => null, 'snippets' => []];
    }

    private static function primarySnippet(array $snippets): ?string
    {
        foreach (['html', 'nginx', 'laravel', 'shell', 'apache', 'node', 'css'] as $k) {
            if (isset($snippets[$k])) return $snippets[$k];
        }
        return null;
    }
}
