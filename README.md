# WebOpti — Website Optimization Platform

WebOpti crawls the reachable pages of an authorized website within its configured budget, audits it against a 211-rule catalog
(performance, technical SEO, on-page SEO, security, accessibility, best
practices, content, mobile), scores each page and the site, and ships a
prioritized, apply-ready **Optimization Pack** — fix snippets for Nginx /
Apache / Laravel / HTML / shell, plus suggested `sitemap.xml`, `robots.txt`,
`_headers` and security configuration.

**Two editions:** the [Laravel 13 / PHP 8.3 / MySQL 8 application](laravel/README.md) and the Node 22 reference at this directory root (SQLite by default). They share the 211-rule catalog, fix guidance and extended audit engine. [CI](.github/workflows/webopti.yml) exercises the Laravel stack against MySQL 8.4, including a browser-driven scan and exports. The Node fixture suite uses SQLite.

**Evidence matters:** an implemented rule does not mean it was measured on every page. The dashboard and exports distinguish HTML risk indicators, Chromium/axe observations, Lighthouse lab data and CrUX field p75. Unavailable measurements stay unavailable. See [audit evidence and configuration](docs/AUDIT_EVIDENCE.md).

## Quickstart (Node reference)

```bash
npm ci
npm start                 # http://localhost:8080  (seeds + scans the bundled demo site)
npm test                  # rule, provider, integration and fixture crawl tests
WEBOPTI_ALLOW_PRIVATE=1 npm run scan -- scan http://127.0.0.1:8080/demo-site/ --max-pages 50   # local demo only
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
| `WEBOPTI_ALLOW_PRIVATE` | unset | allow loopback fixtures for local testing only (the Node server recognizes its own bundled demo) |
| `WEBOPTI_AUDIT_ORIGINS` | unset | exact, operator-authorized origins for full crawls and optional observation drivers; other public sites receive a homepage snapshot |
| `WEBOPTI_COLLAPSE_INDEX` | unset | set `0` to stop collapsing `/index.html` → `/` during URL normalization |
| `SCAN_MAX_PAGES_HARD` | `10000` | absolute crawl budget ceiling |

## What it does

- **Site-wide crawl** — robots.txt + XML sitemap seeds, breadth-first from the
  homepage, same-origin (start a separate scan for each authorized subdomain), fragment/tracking-param
  normalization, `/index.html` collapsing, redirect-loop detection, configurable
  `maxPages` and `maxDepth`. Robots exclusions are always honored. Redirects are recorded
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
  README prioritized by penalty weight, `fixes/NN-rule.md` per rule, `issues.json`, `measurements.json`,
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
server/            Node 22 HTTP app (API + SSE + static)
  analyse/         catalog.mjs (211 rules), rules-page.mjs, rules-site.mjs, fixes.mjs, fetch.mjs
  scan.mjs         crawl → audit → persist orchestrator (EventSource bus)
  report.mjs       printable report + store-mode ZIP builder (Optimization Pack)
  cli.mjs          npm run scan -- scan <url> [--max-pages N]
public/            dashboard (vanilla JS + ECharts) + bundled demo site
database/          schema.sqlite.sql (local)  ·  schema.mysql8.sql (production DDL)
docs/              the build spec + deployment notes
test/              node:test suites — unit + a full end-to-end fixture crawl
laravel/           Laravel 13 + PHP 8.3 + MySQL 8 app (see laravel/README.md)
server/audit/      shared rule evaluators, discovery, layout and measurement drivers
shared/            single catalog and fix data used in both editions
```

## Deploying against MySQL 8

See [`docs/DEPLOY_MYSQL.md`](docs/DEPLOY_MYSQL.md). Short version: create the
database, apply `database/schema.mysql8.sql`, set `DB_CONNECTION=mysql` +
`DB_HOST/DB_USER/DB_PASS/DB_NAME`, start the app — the 211-rule catalog syncs
itself idempotently on boot/scan.

## Verification and limits

- Run `npm test` at the root. The real layout/axe test runs when `CHROME_BIN` is set; it is explicitly skipped without Chrome. PHP unit tests are `composer test` in `laravel/`.
- The Laravel [integration workflow](.github/workflows/webopti.yml) verifies the demo scan, database queue, live progress, dashboard, CSV/JSON/HTML reports and ZIP downloads against PHP 8.3 / MySQL 8.4. This is a fixture test, not a production load test.
- All **211 rules** have evaluators; **183 curated fix types** cover them. Rule availability depends on the page, crawl sample, operator consent and configured drivers. URLs not visited are not declared broken. Suggestions are not applied automatically.
- Layout checks are made against a script-free snapshot. Full Lighthouse runs and real-user metrics are separate paths. No live external PSI/CrUX calls are made in CI. See [AUDIT_EVIDENCE.md](docs/AUDIT_EVIDENCE.md).
- Run the service behind trusted access; an unauthenticated multi-tenant SaaS, payments and scheduled alerts are outside this edition.

## License

See [LICENSE](LICENSE).
