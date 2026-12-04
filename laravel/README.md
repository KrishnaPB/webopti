# WebOpti — Laravel edition

**PHP 8.3 + Laravel 13 + MySQL 8**, with the Node 22 audit worker in `../server/audit`. Laravel owns HTTP, the queue, crawl orchestration, database writes, scoring and reports. The worker implements extended page/site evaluators shared with the Node reference edition. Deploy the **whole checkout**, not just `laravel/`.

## Run the application

Requirements: PHP 8.3 with cURL, DOM/XML, mbstring, SimpleXML, zip and PDO MySQL; Composer 2; Node 22.19+; and an existing MySQL 8 database. The database user needs privileges to migrate that database. Chromium and external API keys are optional, not prerequisites for an HTML scan.

```sh
# From the repository root
npm ci
cd laravel
cp .env.example .env
# Set DB_HOST, DB_DATABASE, DB_USERNAME and DB_PASSWORD for your database.
composer install  # uses the committed lockfile
php artisan key:generate
php artisan migrate --seed
composer test
```

For the bundled demo set **`APP_URL=http://127.0.0.1:8080`**, **`WEBOPTI_ALLOW_PRIVATE=1`** and **`WEBOPTI_AUDIT_ORIGINS=http://127.0.0.1:8080`** in `.env` before starting these terminals:

```sh
# Terminal 1, laravel/: serve the target BEFORE asking the crawler to fetch it.
PHP_CLI_SERVER_WORKERS=4 php artisan serve --host=127.0.0.1 --port=8080 --no-reload
# Terminal 2, laravel/: seed and crawl, then process dashboard re-scans.
php artisan webopti:demo
php artisan queue:work --tries=1
```

Open the dashboard at `APP_URL`. The demo command and CLI scan run inline in their **own process**; the dashboard enqueues a job and observes its progress over SSE. Use a multi-worker HTTP server for a self-hosted demo; a single-thread server blocked on its own SSE request cannot serve the fixture concurrently. On Windows or in production use a separate fixture origin / multi-worker web server. Configure a production worker timeout below the database queue's `retry_after` (defaults here: job 3600 s, retry 3660 s).

For another authorized site set its exact origin in `WEBOPTI_AUDIT_ORIGINS`, then run `php artisan webopti:scan https://your-site.example --max-pages=100`. Unlisted public sites get a limited snapshot. Keep the write/scan API behind trusted access; this edition does **not** implement multi-tenant authentication or billing.

## What is verified

[The PR workflow](../.github/workflows/webopti.yml) uses PHP 8.3, MySQL 8.4, Composer, Node 22 and Chrome. It performs a fresh migration and catalog seed, runs PHPUnit and the Node tests, creates a real mobile Lighthouse report for the bundled fixture, and scans that fixture into MySQL. The browser smoke test checks the rendered score and page drawer, marks a real finding fixed and verifies persistence, queues a second scan, observes progress and completion, opens the HTML report, downloads CSV/JSON and unzips the Optimization Pack. Check the workflow **on the PR head** for the actual pass/fail result; a mergeable diff alone is not a passing check.

Independent local checks include native PHP 8.3 syntax checks, a SQLite fixture crawl in the Node edition, real Chromium/axe layout tests, and a Lighthouse run on the local demo. Live Google PSI/CrUX responses are **not** part of CI: provider normalizers are tested with fixtures. No claim of real-user mobile CWV is made from a localhost run.

## Where things live

| Concern | Location |
|---|---|
| Web & stateless API routes | `routes/web.php`, `routes/api.php`, `app/Http/Controllers` |
| BFS crawl, HTML parsing, page/site audits | `app/Services/Crawler` |
| Shared rules, fixes and optional measurement drivers | `../shared/`, `../server/audit/` |
| Scores and prioritized fixes | `app/Support/Scoring.php`, `app/Services/ReportService.php` |
| Storage, seed and queue | `database/migrations/`, `database/schema.mysql8.sql`, `database/seeders/`, `app/Jobs/RunScanJob.php` |
| Dashboard / demo target | `public/`, `resources/demo-site/` |
| Reproducible browser exercise | `../tools/smoke-laravel.mjs`, `../tools/measure-demo.mjs` |

All 211 catalog entries have evaluators and curated fix actions. **Coverage is not a pass count.** Browser snapshots do not capture interactive states; lab TBT is not field INP; TLS and resources are sampled. See [audit evidence and configuration](../docs/AUDIT_EVIDENCE.md) for thresholds, data sources, privacy and unavailable-data behavior.
