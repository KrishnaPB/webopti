# WebOpti — Website Optimization Platform

WebOpti crawls **every page** of a website, audits it against a 211-rule catalog
(performance, technical SEO, on-page SEO, security, accessibility, best
practices, content, mobile), scores each page and the site, and ships a
prioritized, apply-ready **Optimization Pack** — fix snippets for Nginx /
Apache / Laravel / HTML / shell, plus suggested `sitemap.xml`, `robots.txt`,
`_headers` and security configuration.

> **Honesty notice (read first).** This repository was built in a sandbox with
> **no PHP runtime and no MySQL server**. Two editions ship here:
>
> 1. **Node 22 edition** (this directory root) — runnable today, persisted on
>    **SQLite by default** (zero setup) or **MySQL 8** via
>    `DB_CONNECTION=mysql` (production path, schema provided). This is the
>    build that is exercised by `npm test`.
> 2. **Laravel 13 + PHP 8.3 + MySQL 8 port** ([`laravel/`](laravel/)) — the
>    stack the build prompt targets, ported line-for-line from the Node
>    edition. **It has not been executed** (no PHP/composer in the build
>    sandbox): it is parse-checked only, and `composer install` /
>    `php artisan migrate` remain unverified. See
>    [`laravel/README.md`](laravel/README.md) before relying on it.
>
> Numbers shown in the UI are real outputs of the crawler — never placeholders, never mocked.
> Where a metric cannot be measured in this build (e.g. lab Core Web Vitals),
> the limitation is stated in the UI (Settings → Transparency) instead of faked.

## Quickstart

```bash
npm install
npm start                 # http://localhost:8080  (seeds + scans the bundled demo site)
npm test                  # 15 tests: unit + end-to-end fixture crawl
npm run scan -- scan http://127.0.0.1:8080/demo-site/ --max-pages 50   # CLI
```

Open http://localhost:8080 — the dashboard shows the seeded **Acme Widgets**
demo scan (9 pages, ~40 planted defects). Re-run the scan live from the
sidebar, or trigger one via the API.

Environment flags:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | listen address |
| `DB_CONNECTION` | `sqlite` | `sqlite` (file at `database/webopti.sqlite`, override with `DB_SQLITE_PATH`) or `mysql` (MySQL 8, see `docs/DEPLOY_MYSQL.md`) |
| `SEED_DEMO` | `true` | seed + scan the bundled demo site on boot |
| `WEBOPTI_ALLOW_PRIVATE` | unset | allow scans of private/loopback hosts (required for the demo) |
| `WEBOPTI_COLLAPSE_INDEX` | unset | set `0` to stop collapsing `/index.html` → `/` during URL normalization |
| `SCAN_MAX_PAGES_HARD` | `10000` | absolute crawl budget ceiling |

## What it does

- **Site-wide crawl** — robots.txt + XML sitemap seeds, breadth-first from the
  homepage, same-host (or `+subdomains` via `crawl_config`), fragment/tracking-param
  normalization, `/index.html` collapsing, redirect-loop detection, configurable
  `maxPages`, `maxDepth`, `concurrency`, `respectRobots`. Redirects are recorded
  as 301/302 rows, never double-counted as content pages.
- **Every page analyzed** — status, TTFB (DNS/TCP/TLS split), transfer weight,
  compression, word count, DOM size, title/meta/OG/canonical/hreflang, headings,
  JSON-LD validity, images (missing alt, oversized, unoptimized format), link
  graph (orphans, dead ends, broken internal links, noindex targets), exact and
  near-duplicate detection, security headers, cookies, favicon, viewport and
  tap-target screens.
- **Score & grade** — per-category scores (0–100) weighted into a composite
  (A–F). Severity penalties (critical 15 / warning 6 / notice 1.5) × rule weight.
  Deterministic and reproducible — no randomness.
- **Fixes, not just findings** — every implemented rule maps to a curated fix
  (effort/impact/snippets per stack). The **Optimization Pack** ZIP contains the
  README prioritized by penalty weight, `fixes/NN-rule.md` per rule, `issues.json`,
  `sitemap-suggested.xml`, `robots-suggested.txt`, `_headers`, `nginx-security.conf`,
  `.htaccess`.
- **Reports** — printable HTML (browser → PDF), CSV (all findings), raw JSON,
  per-issue status tracking (`open`/`fixed`/`ignored`/`wontfix`).
- **API** — `POST /api/v1/sites/:id/scans`, `GET /api/v1/scans/:id[/pages|/issues|/events]`,
  `PATCH /api/v1/scans/:id/issues/:issueId`, `GET /api/v1/rules`,
  `GET /report`, `GET /report.csv|.json`, `GET /optimization-pack.zip`.
  SSE stream for live scan progress.

## Repo layout

```
server/            zero-dependency Node 22 HTTP app (API + SSE + static)
  analyse/         catalog.mjs (211 rules), rules-page.mjs, rules-site.mjs, fixes.mjs, fetch.mjs
  scan.mjs         crawl → audit → persist orchestrator (EventSource bus)
  report.mjs       printable report + store-mode ZIP builder (Optimization Pack)
  cli.mjs          npm run scan -- scan <url> [--max-pages N]
public/            dashboard (vanilla JS + ECharts) + bundled demo site
database/          schema.sqlite.sql (local)  ·  schema.mysql8.sql (production DDL)
docs/              the build spec + deployment notes
test/              node:test suites — unit + a full end-to-end fixture crawl
laravel/           Laravel 13 + PHP 8.3 + MySQL 8 port (unexecuted — see laravel/README.md)
```

## Deploying against MySQL 8

See [`docs/DEPLOY_MYSQL.md`](docs/DEPLOY_MYSQL.md). Short version: create the
database, apply `database/schema.mysql8.sql`, set `DB_CONNECTION=mysql` +
`DB_HOST/DB_USER/DB_PASS/DB_NAME`, start the app — the 211-rule catalog syncs
itself idempotently on boot/scan.

## Known limitations (honest list)

- **Not Lighthouse.** Performance/CWV-ish numbers are deterministic heuristics
  from measured TTFB, byte budgets and blocking-resource counts. Point
  `PSI_API_KEY`/a Lighthouse sidecar at the same URLs for Google-grade lab data.
- **No axe-core yet.** Contrast/tap-target checks need layout — requires headless
  Chromium; not bundled.
- **No TLS cert inspection** — Node's `fetch` hides the certificate. Terminate
  TLS upstream or use the PSI driver to cover it.
- **Catalog: 211 of the spec's ~228 enumerated checks** — the spec's own list
  enumerates exactly 211 unique IDs; 140 are implemented today, the rest are
  tracked honestly as `implemented=0` (returned by `/api/v1/rules` and shown in
  Settings → Rule coverage).
- **Nuxt/Lighthouse/CI badge** — spec §17 items are documented in the prompt but
  not part of this build.
- The **Laravel 13 port** (`laravel/`) exists but is **unexecuted** — no
  `composer install`, no migration, no HTTP request has ever run against it.
  Treat its first boot as beta; see `laravel/README.md`.

## License

See [LICENSE](LICENSE).
