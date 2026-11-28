# WebOpti — Laravel 13 + PHP 8.3 + MySQL 8 port

This directory is the **Laravel 13 edition** of WebOpti — the same crawler,
211-rule catalog, scoring engine, API, dashboard and Optimization Pack as the
Node 22 runtime at the repository root, re-implemented on the stack the spec
(`docs/webopti-comprehensive-prompt.md`) targets.

> **READ THIS FIRST — verification status.**
> This port was written in a sandbox with **no PHP interpreter, no composer and
> no MySQL server**. What has been done:
>
> - every `.php` file in this tree was **parse-checked** with a WASM PHP 8.4
>   (`php-wasm`) — no runtime, no framework boot
> - the **pure-PHP core was actually executed** in that WASM PHP: the 211-rule
>   catalog loads and is unique, `FixCatalog::for()` resolves templates,
>   scoring boundaries (`gradeFor`, one critical = onpage 70, composite 96),
>   percentile/top-fix ranking, and URL normalization (tracking-param drop,
>   `/index.html` collapse) all return correct results
> - `SiteAuditor` was **executed** against a synthetic 3-page fixture and
>   emitted exactly the expected findings (TECH-029, ONPAGE-004/009, TECH-033,
>   CONTENT-007, TECH-013 when `meta_robots=noindex`)
> - the schema is the repository's MySQL 8 DDL (`database/schema.mysql8.sql`),
>   shared with the Node edition (byte-identical, idempotent, `IF NOT EXISTS`)
>
> What has **NOT** been done — and does not work until you run it:
>
> - `composer install` has **never succeeded here** (no PHP, no composer binary;
>   packagist is also outside this environment's egress allowlist). Dependency
>   resolution against Laravel 13/PHP 8.3 is untested.
> - **No `php artisan migrate`, no live HTTP request, no crawl has ever run.**
>   `PageAuditor` and `CrawlManager` have not been executed (no DOM ext / no
>   network stack in the verification sandbox). The port may contain wiring
>   bugs that only show at boot.
> - The **MySQL 8 path is untested** (no server available) — same limitation as
>   the Node edition's MySQL mode; the SQLite-tested Node runtime remains the
>   known-good reference.
> - The dashboard UI is byte-identical to the Node edition's (copied), which was
>   never browser-verified on this machine either.
>
> Please run the setup below and report failures — the code is written to be
> correct, not to be *proven* correct.

## Setup (local, ~5 minutes)

Requirements: **PHP 8.3+** with `ext-curl, ext-dom, ext-libxml, ext-mbstring,
ext-zip, ext-simplexml, ext-pdo_mysql`, **composer 2**, and a **MySQL 8**
server (or use the Node edition for zero-setup SQLite).

```bash
cd laravel
cp .env.example .env          # then edit DB_* credentials
composer install              # pulls laravel/framework ^13 + guzzle
php artisan key:generate
php artisan migrate           # applies database/schema.mysql8.sql (idempotent)
php artisan webopti:demo      # seed + scan the bundled demo site (loopback)
php artisan serve --host=0.0.0.0 --port=8080
# open http://localhost:8080  (WEBOPTI_ALLOW_PRIVATE=1 is required for the demo)
```

Console commands:

```bash
php artisan webopti:scan https://example.com --max-pages=200
php artisan webopti:demo
php artisan test              # Unit tests (catalog integrity, scoring, URL tools)
```

Queue (optional): scans run inline when `QUEUE_CONNECTION=sync` (or
`WEBOPTI_SCAN_SYNC=1`); otherwise `POST /api/v1/sites/{id}/scans` dispatches
`RunScanJob` to the `database` queue — run `php artisan queue:work` to process.

## Architecture (parity map to the Node edition)

| Concern | Node (root) | Laravel (this dir) |
|---|---|---|
| HTTP app | zero-dep `server/index.mjs` | Laravel 13 routes/web.php + controllers |
| Dashboard SPA | `public/` (vanilla JS + ECharts) | copied verbatim → `public/` |
| Demo site | `public/demo-site/` (Node static + intentional insecure cookie) | `resources/demo-site/` served by `DemoController` (same insecure cookie on services.html) |
| Orchestrator | `server/scan.mjs` | `app/Services/Crawler/CrawlManager.php` |
| Fetcher | `server/analyse/fetch.mjs` | `app/Services/Crawler/Fetcher.php` (ext-curl, manual redirects, timing split) |
| HTML parse | cheerio | `app/Services/Crawler/HtmlParser.php` (DOMDocument/XPath) |
| Page rules | `rules-page.mjs` | `PageAuditor.php` |
| Site rules | `rules-site.mjs` | `SiteAuditor.php` |
| Catalog (211) | `analyse/catalog.mjs` | `app/Support/RuleCatalog.php` (generated, identical data) |
| Fixes (116) | `analyse/fixes.mjs` | `app/Support/FixCatalog.php` (keyed by fix_type, generic fallback) |
| Scoring | catalog.mjs + scan.mjs aggregation | `app/Support/Scoring.php` |
| URL tools | `server/util.mjs` | `app/Support/UrlTools.php` |
| Schema | `database/schema.mysql8.sql` | identical file + `2026_11_28_000000_create_webopti_schema.php` (MySQL-only guard) |
| Reports | `server/report.mjs` | `app/Services/ReportService.php` (printable HTML, CSV, ZIP pack) |
| SSE | in-memory bus | `ScanController@events` (polls the scans table, keeps the `progress`/`completed`/`failed` event contract the SPA reads) |
| Badge/embed | same-origin routes | `BadgeController` (identical SVG/HTML behavior) |
| Security headers | middleware | `app/Http/Middleware/SecurityHeaders.php` (same policy, appended globally) |

## Deliberate differences / known deviations from the Node edition

1. **SSE is polling-based** (1 s interval), because PHP has no persistent
   in-process event bus across web + queue workers. Event names and payload
   keys match the Node contract (`progress{committed,budget}`,
   `completed{scanId,composite,grade,pages,issues,durationMs}`,
   `failed{message}`).
2. **PageAuditor duplicate emissions were fixed** (Node emits `SEC-001` twice —
   security block and the plain-HTTP tail block — and a redundant second
   DOCTYPE finding under `BP-002`). In the port, the tail block no longer
   re-emits `SEC-001`, and the duplicated DOCTYPE finding is removed. One
   penalty per defect, as the catalog intends.
3. **`target=_blank` without `noopener`** is still folded into `BP-004`
   ("deprecated APIs") — there is no catalog rule for it; its fix falls back to
   the generic template instead of a document.write-specific snippet. Tracked
   as an uncataloged check, same as upstream.
4. **CURL-only fetcher** (ext-curl, no Guzzle for the crawl hot path) to keep
   DNS/TCP/TLS/TTFB timing splits identical to the Node `fetch.mjs`.
5. **`WEBOPTI_SCAN_SYNC=1` / `QUEUE_CONNECTION=sync` runs the crawl in the
   POST request** — convenient for demos; production should use the queue.
6. **Badge token generation** now uses `random_bytes(16)` hex (the Node edition
   used `Math.random()`).
7. Demo site moved from `public/` to `resources/demo-site/` so the intentional
   insecure cookie cannot be bypassed by static file serving.

## Known limitations (same honesty bar as the Node edition)

- Not Lighthouse — performance/CWV-ish numbers are deterministic heuristics
  (TTFB, byte budgets, blocking-resource counts), never lab measurements.
- No axe-core — contrast/tap-target need layout/headless Chromium.
- No TLS certificate inspection.
- 211 catalog rules, 140 implemented; the rest report `implemented=0` via
  `/api/v1/rules` and Settings → Rule coverage.
- **Nothing in this directory has been executed.** Treat first boot as
  beta software: run `composer install`, `php artisan migrate`,
  `php artisan webopti:demo`, and expect to fix wiring details.

## Layout

```
app/Console/Commands/    webopti:scan · webopti:demo
app/Http/Controllers/    web + API controllers (badge, embed, demo site, rules)
app/Http/Middleware/     SecurityHeaders
app/Jobs/                RunScanJob (database queue)
app/Models/              Eloquent models (typed, $fillable)
app/Services/Crawler/    Fetcher · HtmlParser · PageAuditor · SiteAuditor · CrawlManager
app/Services/            ReportService (HTML/CSV/JSON/ZIP pack)
app/Support/             RuleCatalog (211) · FixCatalog (116) · Scoring · UrlTools
bootstrap/               app.php (routing/middleware) · providers.php · cache/
config/                  app · cache · cors · database · filesystems · hashing ·
                         logging · queue · session · view
database/                migrations (MySQL-guarded DDL) · schema.mysql8.sql · seeders
public/                  index.php (front controller) · dashboard SPA assets · committed echarts.min.js
resources/demo-site/     bundled demo website (intentional defects, incl. insecure cookie)
routes/                  web.php (dashboard, API v1, badge, demo) · api.php (health, rules) · console.php
tests/Unit/              catalog/scoring/url tests (phpunit)
```
