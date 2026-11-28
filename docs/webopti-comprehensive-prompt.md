# WebOpti — Comprehensive Build Prompt
### "Analyze & Optimize ANY Website, Page-by-Page — to the Fullest"
#### Master specification / AI-builder prompt for a Laravel 13 + MySQL 8 website-auditing & optimization platform

---
## 0. How to Use This Document

This file is a **single, self-contained "comprehensive prompt"**. It can be used two ways:

1. **As an AI-builder prompt** — paste the entire document (or the relevant sections) into an AI coding agent (Claude/GPT/Cursor/Codex/Gemini) with the instruction: *"Build this application exactly as specified. Do not skip or stub out any feature. Ask before using any paid third-party service. Produce a working, tested repository."*
2. **As a product specification (PRD + SRS)** — a human engineering team can implement it directly.

**Placeholders to replace before running:** `{{APP_URL}}`, `{{PSI_API_KEY}}`, `{{CRUX_API_KEY}}`, `{{AI_PROVIDER_API_KEY}}`, `{{DB_NAME}}`, `{{MAIL_FROM}}`, `{{GITHUB_REPO}}`.

**Ground rules for whoever executes this prompt:**
- Build the **complete** application described here. If something is genuinely ambiguous, choose the most sensible default, implement it, and document the decision in `docs/DECISIONS.md` — do not silently drop scope.
- Every module must be backed by **real, working code** — no fake/stub analyzers. Rule engines must evaluate actual fetched HTML/headers; tests must prove it with fixtures.
- Where an external API is optional (PageSpeed Insights, CrUX, GSC, AI providers), ship a **working offline default** (local Node Lighthouse runner, self-contained rules) so the app is fully functional with zero API keys.
- MySQL 8 is the **only** supported database. Do not use SQLite/PostgreSQL-only features.

**Research-backed:** every factual claim about metrics, thresholds, API limits and framework features below is grounded in the sources listed in §20 (Research Sources).

---
## 1. Product Vision

> **One-liner:** WebOpti is a multi-tenant SaaS platform that crawls *every page* of any website you are authorized to analyze, audits each page across **performance, technical SEO, on-page SEO, security, accessibility, best practices, content quality and mobile usability**, scores it, tracks it over time, and generates **implementation-ready fixes** — from meta tags and schema markup to server config snippets and AI-written copy — so the site can be optimized to the fullest.

What makes it different from a homepage-only speed test:

- **Page-by-page deep audit.** Not sampling (unless configured): discover 100% of URLs via sitemap + `robots.txt` + recursive internal-link crawling (incl. JS-rendered links), then audit *each* page.
- **Beyond speed.** Combines Lighthouse-class performance metrics with a 200+-check crawler audit (à la Screaming Frog / Sitebulb), security-headers grading (à la securityheaders.com), WCAG accessibility checks (axe-core), and content analysis — one report, one score, one prioritized fix plan.
- **Not just analysis — optimization.** Every issue ships with a fix: what to change, why, and copy-paste-ready code (HTML/meta/JSON-LD, `.htaccess`, Nginx, Apache, Laravel/Blade, CSS/JS, `cwebp` commands), plus an AI "Fix Engine" that rewrites titles/descriptions/schema and emits a downloadable **Optimization Pack** (ZIP).
- **Tracks progress.** Scheduled re-audits, scan-to-scan diffs, regression alerts, and trend dashboards.

---
## 2. Target Users & Use Cases

| Persona | Need | Key features used |
|---|---|---|
| SEO agency / consultant | Audit client sites end-to-end, deliver white-label reports | Teams, client websites, scheduled audits, white-label PDF, crawl comparison |
| In-house dev / DevOps | Find perf regressions before release | Scheduled audits, regression alerts, CI webhook, budgets |
| Content & marketing team | Better titles/descriptions/content | On-page SEO module, AI Fix Engine, content quality rules |
| Small business owner | "Is my site OK?" in 5 minutes | One-click scan, plain-English report, quick wins list |
| Security-conscious admin | Headers/TLS/cookies/mixed content | Security module, header config generator |

**Ownership & authorization model (mandatory, see §5):** users may only run *full-site crawls* on sites they verify (DNS TXT, HTML file, or meta-tag verification) or that are otherwise public-homepage-scan-only. This protects the platform legally and reputationally.

---
## 3. Non-Negotiable Technology Stack

### 3.1 Backend
- **Laravel 13** (first released **March 17, 2026**; zero-breaking-change major). Requires **PHP 8.3+** (PHP 8.2 is not supported). Use Laravel 13 features natively:
  - **Native PHP Attributes** (`#[Table]`, `#[Fillable]`, `#[Hidden]`, `#[Tries]`, `#[Timeout]`, `#[Queue]`, `#[Command]`) where idiomatic — but property-based config remains acceptable.
  - **First-party Laravel AI SDK** (stable, provider-agnostic: OpenAI / Anthropic / Google) for the AI Fix Engine.
  - **Laravel Reverb with the database driver** → real-time scan progress over WebSockets **without Redis** (fall back to Redis only if horizontally scaling).
  - **First-party JSON:API resources** for the public API.
  - Passkey authentication (WebAuthn) via the official starter kit / Fortify, **plus** 2FA (TOTP) as fallback.
  - `Cache::touch()`, `Queue::route()`, Model Reactions — use where they fit.
- **MySQL 8.0+ / 8.4 LTS** — the single system of record. Must use: InnoDB, `utf8mb4` / `utf8mb4_0900_ai_ci`, window functions, CTEs (incl. **recursive CTEs** for link-graph traversal), JSON columns + `JSON_TABLE()`/`JSON_EXTRACT()`, generated columns with indexes, `CHECK` constraints, FULLTEXT indexes, `EXPLAIN ANALYZE`. MySQL-specific syntax is explicitly allowed and encouraged (see §9).
- **Queues:** `database` driver by default (zero extra infra), Horizon+Redis when scaling. Bus batches (`Bus::batch`) for crawl orchestration; rate-limited workers; `ShouldBeUnique`/`ShouldBeEncrypted` where appropriate.
- **Scheduler:** cron-driven `schedule:run` for recurring audits, snapshot retention, and report delivery.
- **Broadcasting:** Reverb (database driver) + Laravel Echo for live scan progress bars/log streams.

### 3.2 Audit engines (the "brains")
- **Primary/sidecar:** a small **Node.js 20+ service** (`/services/lighthouse-runner`) running **Lighthouse 13** (the version powering PageSpeed Insights since Oct 20, 2025) in headless Chrome (`puppeteer` + `puppeteer-cluster` for a browser pool + `axe-core` for WCAG rules). Exposes one endpoint: `POST /audit { url, options } → { lighthouse, axe, screenshotBase64, timing }`. Laravel calls it from queue workers over HTTP. **This is the default, zero-cost, unlimited-scale driver.**
- **Optional driver:** **Google PageSpeed Insights API v5** (hosted Lighthouse, 25,000 free queries/day, **one URL per request**, keyless calls are not reliably supported — a Google Cloud API key is required; full responses can be several MB; CrUX field data in PSI is being discontinued → pull field data from the **CrUX API / CrUX History API** instead). Implement behind the same `LighthouseDriver` interface.
- **HTTP crawler:** Laravel `Http` client / Guzzle with `Http::pool()` concurrency, redirect chains recorded hop-by-hop, cookie jar, gzip/brotli decode, size-capped bodies (default 5 MB), timeout budget per request.
- **HTML parsing:** `symfony/dom-crawler` + `symfony/css-selector`; charset-aware decode (`mb_convert_encoding` / HTML5 lib). Link graph stored relationally.
- **Content similarity (duplicate detection):** SimHash (64-bit) per page → Hamming distance ≤ 3 ⇒ near-duplicate; exact duplicate via SHA-256 of normalized text.

### 3.3 Frontend
- **Inertia.js + Vue 3 + TypeScript + Tailwind CSS v4 + shadcn-vue** (or the official Laravel 13 Vue starter kit). Charts: **ECharts**. Tables: TanStack Table. No SPA build separate from Laravel; keep the monolith.
- Responsive, dark/light mode, WCAG 2.2 AA on the app itself (dogfood the accessibility checklist).

### 3.4 Key Composer/NPM packages (suggested, all current as of Nov 2026)
- `spatie/laravel-permission` (RBAC), `spatie/laravel-activitylog`, `spatie/laravel-medialibrary` (screenshots/report files), `spatie/schema-org` (JSON-LD generation), `spatie/laravel-sitemap`, `spatie/browsershot` (optional screenshots via service), `spatie/laravel-health`.
- `maatwebsite/excel` (XLSX export), `barryvdh/laravel-dompdf` (reports; or Browsershot for pixel-perfect PDF), `laravel/cashier` (optional Stripe billing), `pestphp/pest` (tests), `nunomaduro/larastan` (static analysis), `laravel/pint`.

### 3.5 Infrastructure (dev & prod)
- **Docker Compose / Laravel Sail** services: `app` (php 8.3-fpm), `nginx`, `mysql:8.4`, `node-lighthouse` (node:20 + chrome), `reverb`, `queue` (supervisord: crawl-workers, lighthouse-workers, default), `scheduler` (one cron loop), optional `redis`.
- **Deploy:** Laravel Forge / Ploi / plain VPS (or Vapor for serverless DB-less parts — but MySQL 8 + long-running crawls favor a VPS/container). Supervisor for workers; systemd for Reverb.

---
## 4. Research-Backed Foundations (what the web says — do not contradict)

### 4.1 Core Web Vitals — the metrics Google uses as ranking signals
| Metric | Good | Needs improvement | Poor |
|---|---|---|---|
| **LCP** (Largest Contentful Paint) | ≤ 2.5 s | ≤ 4.0 s | > 4.0 s |
| **INP** (Interaction to Next Paint) | ≤ 200 ms | ≤ 500 ms | > 500 ms |
| **CLS** (Cumulative Layout Shift) | ≤ 0.1 | ≤ 0.25 | > 0.25 |
| FCP | ≤ 1.8 s | ≤ 3.0 s | — |
| TBT (lab proxy for INP) | ≤ 200 ms | ≤ 600 ms | — |
| Speed Index | ≤ 3.4 s | ≤ 5.8 s | — |
| TTFB | ≤ 0.8 s | ≤ 1.8 s | — |

Lighthouse 13 **performance-score metric weights**: TBT 30%, LCP 25%, CLS 25%, FCP 10%, Speed Index 10%. Scores: 0–49 poor / 50–89 needs improvement / 90–100 good. (PWA category was removed in Lighthouse 12.)

### 4.2 Field vs lab data
- **Lab data** = Lighthouse (controlled, reproducible-ish, varies run-to-run).
- **Field data** = CrUX (real users, 75th percentile, needs sufficient traffic). **CrUX in the PSI API is being discontinued** → for field data, use the **CrUX API** (current 28-day) and **CrUX History API** (up to 40 weekly periods) as separate integrations. Origin-level fallback when URL-level data is missing.
- Store **both** (lab from local runner/PSI, field from CrUX when available) and label them clearly in the UI; never mix them in one chart series.

### 4.3 Whole-site auditing model (how the best tools work — replicate it)
**Unlighthouse / Screaming Frog / Sitebulb pattern (validated by sources in §20):**
1. **Discover URLs:** parse `robots.txt` (incl. `Sitemap:` directives) → fetch and recursively expand sitemap indexes (`.xml`, `.xml.gz`) → else/also start at homepage and follow internal links → also parse RSS/Atom feeds → merge with manual lists / uploaded CSVs / GSC page exports.
2. **Filter scope:** same eTLD+1 (configurable: include subdomains/subdirectories), strip fragments, normalize (lowercase scheme+host, default ports, sorted query params where order-insignificant, trailing-slash policy), drop non-HTML (unless resource audit), respect `X-Robots-Tag`/`noindex` only for *crawl flags* (still record the page, mark non-indexable).
3. **Audit in parallel:** worker pool (browser pool for Lighthouse; async pool for HTTP checks), per-host rate limiting (default ≤ 4 concurrent requests/host, configurable), global concurrency cap, politeness delay, retry with backoff (429/5xx), circuit breaker per host.
4. **Aggregate:** per-page scores → site rollups (mean, p50, % failing), issue clustering by rule across pages, crawl-depth/orphan detection via link graph.

Screaming Frog ships **300+ checks**; WebOpti's core catalog (§7) targets **220+**, organized into 8 categories with severities and weights.

### 4.4 Security headers — the core 6 (graded 0–100 by securityheaders.com; all six required for a hardened posture)
1. `Strict-Transport-Security` — `max-age=31536000; includeSubDomains; preload` (≥ 1 year required for preload).
2. `Content-Security-Policy` — no `unsafe-inline`/`unsafe-eval`, no wildcard `*` sources; prefer nonces/hashes; include `frame-ancestors`.
3. `X-Frame-Options` — `SAMEORIGIN` or `DENY` (legacy; CSP `frame-ancestors` supersedes).
4. `X-Content-Type-Options` — `nosniff`.
5. `Referrer-Policy` — `strict-origin-when-cross-origin` (or stricter).
6. `Permissions-Policy` — disable unused features (`camera=(), microphone=(), geolocation=()`).

Bonus checks: COOP/COEP/CORP (cross-origin isolation), `X-Permitted-Cross-Domain-Policies`, cookie flags (`Secure; HttpOnly; SameSite=Lax|Strict`), disclosure headers (`Server`, `X-Powered-By`) flagged, `Alt-Svc`/HTTP-3 detection. Target a **grade B minimum**, A/A+ recommended.

### 4.5 Consensus technical-SEO audit items (2026 checklists)
HTTPS everywhere + HTTP→HTTPS redirect · valid sitemap containing only canonical 200 URLs · clean robots.txt (must not block CSS/JS or important pages) · canonicals pointing to indexable 200 URLs · no redirect chains (>1 hop) or loops · no 4xx/5xx/soft-404s · hreflang reciprocal with `x-default` · noindex on pages absent from sitemap · orphan-page detection · crawl-depth ≤ 3 for important pages · unique titles (50–60 chars) & descriptions (150–160 chars) · exactly one H1 · logical H2→H3 hierarchy (no skipped levels) · 2+ internal links per page with descriptive anchors (never "click here"/"read more") · image alt text · image dimensions (prevents CLS) · WebP/AVIF · lazy-loading · thin content < 300 words flagged · Flesch reading-ease 60–70 target · exact-duplicate & near-duplicate (simhash) detection · structured data (JSON-LD) valid against schema.org + Google rich-results constraints · Open Graph/Twitter cards · single consistent `www`/non-`www` and scheme · trailing-slash consistency · 2xx preferred for indexable pages.

### 4.6 Laravel 13 facts to build on (released March 2026; support: bug fixes to Q3 2027, security to Q1 2028)
PHP 8.3 required · native PHP attributes (optional everywhere) · **first-party AI SDK** (provider-agnostic: OpenAI/Anthropic/Google; write once, switch providers) · **Reverb database driver** (WebSockets on MySQL, no Redis) · passkeys in starter kits/Fortify · JSON:API Resources · `Cache::touch()` · `Queue::route()` / `#[Queue]` · Model Reactions · multi-tenancy starter kits (URL-based team context) · `Http::pool()` defaults to concurrency 2 · MySQL `DELETE…JOIN` respects `ORDER BY/LIMIT` · test isolation for str factories.

### 4.7 MySQL 8 capabilities the design should exploit
Window functions (`ROW_NUMBER()`, `RANK()`, `LAG()` for trend/deltas) · CTEs & **recursive CTEs** (link-graph crawl depth, cycle detection) · JSON (`JSON_EXTRACT`, `JSON_TABLE`, multi-valued indexes) · generated columns + secondary indexes on them (e.g., `url_hash_bin`, `domain`) · `CHECK` constraints · FULLTEXT indexes (`MATCH … AGAINST`) on stored page text · histograms & `EXPLAIN ANALYZE` · `utf8mb4_0900_ai_ci` · InnoDB redo/undo for crash safety · invisible indexes for safe tuning.


---
## 5. Hard Constraints & Ethical Guardrails (enforce in product, not just docs)

1. **Scan authorization.** A full-site crawl of a target requires one of: (a) ownership verification — `dns_txt: webopti-verify=<token>` on the domain, an uploaded `/.well-known/webopti-verify.html`, or a `<meta name="webopti-verify" content="<token>">`; (b) it's the user's own verified property (e.g., after GSC connection, pages list imported). Without verification: **homepage-only public scan**, clearly labeled "Limited public snapshot".
2. **Respect robots.txt** by default (toggle "ignore robots.txt" requires verification + explicit warning). Honor `Crawl-delay` if present. Identify honestly: default UA `WebOptiBot/1.0 (+{{APP_URL}}/bot)`; configurable for your own sites.
3. **Politeness & budget:** per-host concurrency cap (default 4), global rate limit, max pages per scan (plan-limited; default cap 10,000, absolute cap 100,000), max depth (default 10), body-size cap, total time budget (default 30 min/scan, configurable). Pause/resume/cancel anytime; partial results always usable.
4. **The optimizer NEVER modifies the target site.** For sites you don't control, "optimization" = analysis + ready-to-apply fix kit. For your own stack, offer optional first-party helper (e.g., a `spatie`-style config snippet generator; never silently deploy).
5. **Privacy & retention:** HTML snapshots stored compressed (gzip) and purged after N days (default 30, configurable per team); page text kept for duplicate detection then discarded; URLs with obvious PII query params (`*token*`, `*session*`, `*email*`) are redacted in storage and reports.
6. **No credential stuffing, brute force, or vulnerability exploitation.** This is an auditor, not a pentest tool. TLS checks are handshake-level only. Respect rate limits; circuit-break on repeated 429/5xx.
7. **Factual honesty:** every score shows its data source (lab vs field), run timestamp, and device (mobile/desktop). AI output must cite rule IDs and may not invent metrics or savings — unverifiable claims are forbidden; say "estimated" and explain the estimate basis.
8. **Legal:** ToS must prohibit abusive crawling; add `/bot` page with crawler IP ranges & opt-out instructions (`User-agent: WebOptiBot`, `Disallow: /` honored).

---
## 6. Functional Scope — Feature Modules

### Module A — Websites & Projects (multi-tenant)
- Team per account (every resource belongs to `team_id`); roles: Owner, Admin, Member, Viewer (+ custom roles via spatie/permission).
- "Add Website" wizard: URL → auto-normalize → detect platform/headers/TLS → verification choice → create `Website` → optional immediate scan.
- Site settings: crawl config (max pages, depth, include subdomains, path include/exclude regex, respect robots, UA string, auth for staging: basic-auth/cookie/header, IP allowlist note), schedule (cron preset: daily/weekly/monthly + custom), retention, report branding, notification channels.
- Website states: `pending_verification → verified → scanning → scanned → monitoring`. Suspended/moved handling: if host stops resolving ×3 consecutive scheduled scans → auto-pause + alert.

### Module B — URL Discovery & Crawler Engine (the "analyze every page" core)
- **Seeds:** homepage; `robots.txt` (parse all `Sitemap:` lines); sitemaps (XML + sitemap index recursion + `.gz`; tolerate HTML-as-sitemap fallback); RSS/Atom/JSON feeds; user list (textarea, one per line); uploaded CSV; GSC "Pages" export import; manual "add URL".
- **Recursive link crawl:** same-origin scope filter (regex/suffix match on eTLD+1 or subdomain list), same-protocol preference, skip binary extensions (`.pdf .zip .jpg ...` configurable), strip `#fragments`, canonicalize query ordering (configurable allowlist of significant params), drop session/tracking params (`utm_*`, `gclid`, `fbclid`, `sid`, `sessionid`) — store raw + normalized both.
- **Discovery sources tagged** per page: `sitemap | link:<parent_url> | robots | seed | manual | feed | gsc` — powers orphan detection (in link graph but not reachable / not linked from anywhere) and sitemap-coverage report (in sitemap but 404/redirect/noindex).
- **Crawl frontier:** priority queue (seeds → depth 1 → depth 2 …; configurable); visited-set via `url_hash` unique insert (`INSERT IGNORE`); atomic page budget counter (`scans.pages_committed` with `GET_LOCK` or atomic `UPDATE … WHERE pages_committed < budget`); dedupe across rescans.
- **Fetcher:** HEAD first for content-type/length (optional), then GET; manual redirect handling records `redirect_chain: [{url, status, ms, server, location}]`, flags chains > 1 hop, loops (hash set), and mixed schemes; gzip/br decode; ETag/Last-Modified stored for re-crawl diffing (`If-None-Match`/`If-Modified-Since` → 304 = unchanged, skip re-audit but carry forward prior results with `stale=true`).
- **JS rendering pass (two-tier):** Tier 1 raw HTML parse (links + meta). Tier 2 optional headless-Chrome render for pages whose content/links look JS-bound (heuristic: <some min text>, `<div id="app">`, `__NEXT_DATA__`, React/Vue markers, or zero extracted links). Rendered DOM re-parsed; diff count reported ("JS-hidden links found: 14").
- **External resource audit:** collect subresources (SCRIPT/LINK/IMG/SOURCE/VIDEO/IFRAME/FONT via CSS `@font-face`/`url()` scan); classify internal/external/third-party (by eTLD+1); record bytes, cache headers, `http(s)` scheme (mixed content detection), CDN detection (via `Server`/`Via`/known CDN header signatures + CNAME hint), compression of text assets, and image-vs-budget analysis.
- **Crawl outputs persisted:** `pages`, `page_contents` (extracted text + FULLTEXT), `page_resources`, `links` (from_page_id, to_url_hash, anchor_text, rel, is_nofollow, position) — the link graph powers Module G/orphan/depth reports via recursive CTEs.

### Module C — Per-Page Audit Engines (8 rule packs, 220+ checks; full catalog in §7)
Implement as **rule classes** implementing `AuditRule` (`id()`, `category()`, `severity()`, `applies(page)`, `evaluate(pageContext): RuleResult[]`), registered in a RuleRegistry with per-site enable/disable/override. Pure functions of `PageContext` (headers, HTML DOM, timing, Lighthouse JSON, axe JSON, redirects, TLS info) → deterministic, unit-testable.
Categories: **Technical SEO · On-Page SEO · Performance · Security · Accessibility · Best Practices · Content Quality · Mobile/UX**.

### Module D — Lighthouse / Performance Integration (dual driver)
- `LighthouseDriver` interface → `LocalLighthouseService` (default; POST to `{{NODE_LIGHTHOUSE_URL}}/audit`, retries ×2, timeout 120 s/page, returns Lighthouse JSON + axe JSON + screenshot) and `PsiApiDriver` (Google PSI v5, `strategy=mobile|desktop|both`, categories `performance accessibility best-practices seo`, API key from `.env`/team integration, quota guard: daily counter vs 25k/day free tier, queue throttle).
- Run **both strategies** (mobile default-first, desktop optional) — mobile is what Google indexes.
- Persist **lab metrics** (LCP, INP proxy=TBT, CLS, FCP, SI, TTFB) *and* raw Lighthouse category scores, plus per-audit pass/fail details (top opportunities with estimated savings, diagnostics). Optionally fetch **CrUX field data** (`loadingExperience`-equivalent via CrUX API, origin fallback) into `field_metrics`.
- Budgets per site (e.g., page weight ≤ 1.5 MB, requests ≤ 70, JS ≤ 400 KB) → violations flagged as rule findings.
- Node service hardening: `--max-old-space-size`, capped concurrency (default 4 Chrome instances), crash isolation (puppeteer-cluster retries), request interception to block images? **No** — Lighthouse needs full loads; instead cap wasted audits via cached results + ETag 304 skip.

### Module E — Scoring & Grades
- **Page score** per category: `100 − Σ penalties`, penalties = `severity_weight × rule_weight`, diminishing returns per rule family (cap), floor 0. Defaults: Critical −12, Warning −5, Notice −1.5; rule weight 0.5–2.0 from catalog.
- **Composite page score** = weighted blend: Performance 25%, On-Page SEO 15%, Technical SEO 15%, Security 15%, Accessibility 15%, Best Practices 5%, Content 5%, Mobile/UX 5% (tunable in settings).
- **Site score** = trimmed mean (drop top/bottom 5%) to avoid outlier domination; also report p10/p50/p90 and % pages ≥ 90.
- **Letter grades** A ≥90, B 80–89, C 70–79, D 60–69, F <60. **Star meter + trend arrow** (improving/regressing vs previous scan, via `LAG()`).
- **Issue fingerprinting** (`sha1(rule_id + url_hash + stable_element_key)`) → issues carry across scans: `new / persisting / fixed / regressed / ignored`. "Fixed since last scan" counts celebrated in the report.

### Module F — Issue Tracking & Workflow
- Global issue inbox (filter by team/site/severity/category/status/assignee), bulk actions (assign, snooze 30d, mark ignored with reason, link to ticket), comments, @mentions → notifications.
- Issue detail: evidence (DOM snippet/selector, header dump, LCP element screenshot), **why it matters**, **how to fix** (multi-stack snippets), **affected pages** (all), **estimated impact** (Lighthouse savings or heuristic), **status timeline**.
- Auto-verify fix on next scan: fingerprint absent → auto-`fixed`, moved to "Resolved" with timestamp.

### Module G — Reports & Exports
- **Report types:** Executive Summary (2–3 pages, grade, top-10 fixes), Technical Deep-Dive (all findings, per-page), Category reports (Perf/SEO/Security/A11y), Delta report (vs baseline scan), White-label client report (logo/brand colors/agency name/custom cover).
- **Formats:** printable HTML (beautiful, self-contained, inline critical CSS) → PDF via DomPDF/Browsershot; CSV; XLSX (multi-sheet: Summary, Issues, Pages, Resources, Trends); machine JSON (CI).
- Scheduled report email (weekly digest) with attachment or signed link; Slack/Teams webhook on regressions (score drop ≥ 5 points, new critical issue, CWV regression, verification lost).

### Module H — Optimization & AI Fix Engine ("optimize to the fullest")
- **Fix library:** every rule carries a `fix` block: human explanation + **code snippets in multiple stacks** (Nginx, Apache `.htaccess`, plain HTML, PHP, Laravel/Blade, Node, CSS/JS, shell/`cwebp`/`svgo`) + official doc link + effort estimate (S/M/L) + typical impact.
- **Auto-fix generators (concrete outputs):**
  1. **Meta optimizer:** AI-rewrite of missing/oversized/duplicated `<title>` (≤ 60 chars) & meta description (≤ 160) per page, primary-keyword-aware; output Blade/HTML diff.
  2. **Schema builder:** detect page type (Article/Product/FAQ/Breadcrumb/Organization/LocalBusiness via DOM+content heuristics) → generate validated `application/ld+json` (spatie/schema-org), inject-ready snippet.
  3. **Header snippet generator:** per-finding CSP (nonce-based, report-only → enforce rollout plan), HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy blocks for Nginx/Apache/static-host `_headers` file (Netlify/Cloudflare).
  4. **Image fix-it:** list every offending image with byte size, missing dimensions/alt, suggested WebP/AVIF + `<img width height loading="lazy" decoding="async" srcset sizes>` rewrite + ready `cwebp` loop script.
  5. **Redirect & canonical patch:** text/CSV mapping of redirect chains → single 301 targets; canonical/hreflang tag block per page.
  6. **Caching/compression block:** Nginx/Apache config for gzip+brotli, immutable year-long caching for fingerprinted assets, ETag, `Cache-Control` map.
  7. **Robots & sitemap generator:** recommended `robots.txt` + regenerated clean `sitemap.xml` (200/canonical/indexable URLs only).
  8. **Performance patch kit:** preconnect/dns-prefetch list, critical CSS notes, font-display:swap, render-blocking deferral list (async/defer/module), third-party script triage table (keep/async/facade/remove with byte cost).
- **Optimization Pack (ZIP download):** `README.md` (prioritized, effort-vs-impact ordered), `snippets/`, `patches/` (as unified diffs where applicable), `sitemap.xml`, `robots.txt`, `headers/*`, `schema/*.jsonld`, `images/` report. One click from any completed scan.
- **AI Fix Engine (Laravel AI SDK):** provider-agnostic (OpenAI/Anthropic/Gemini — configurable per team; keys in `.env` or per-team integration, encrypted at rest). Prompts are versioned in-repo (`resources/ai-prompts/`), system-prompted to: cite rule IDs, never invent metrics, output JSON-schema-validated fixes, keep within HTML spec. Features: bulk meta rewrite, schema suggestion, "explain this issue like a client", "why did performance drop?" (scan-diff analysis), prioritized 5-step action plan. Every AI output is labeled "AI-generated — review before applying". Hard guardrails: max tokens, temperature ≤ 0.3, refusal on off-topic, PII redaction of page content before sending (strip query strings, tokens, emails).
- **Quick Wins view:** sort issues by (impact × ease) — "highest ROI fixes first". **Impact model:** sum of Lighthouse opportunity savings + heuristic weights per rule; displayed as "~1.2 s LCP gain" only when derived from actual Lighthouse estimates; otherwise "Medium impact" (never fabricated numbers).

### Module I — Scheduling, Monitoring & Alerts
- Recurring scans (daily/weekly/monthly/custom cron), diff vs previous run, **regression detection** (any CWV bucket change; score drop; new critical; previously-fixed issue returns = "regressed"), alert via email / Slack / Teams / generic webhook.
- **SLA-style targets per site:** "Keep LCP < 2.5 s & score ≥ 90" with breach notifications.
- **Change detection:** stores `content_hash` + `headers_hash` — pages whose bytes didn't change are re-audited cheaply (skip Lighthouse unless cache TTL elapsed).
- Status page-ish public badge: `{{APP_URL}}/badge/{siteToken}.svg` showing latest score (opt-in) — nice growth loop.

### Module J — Dashboard & UI (Inertia+Vue)
Screens: (1) **Team Dashboard** — health gauge (site score), trend 90-day chart, "pages needing attention", recent scans, top failing rules site-wide, quick-add-site. (2) **Website Overview** — score card, CWV p75 cards (CrUX when available), category bars, issue severity donut, "fixed vs new" delta, pages crawled map (crawl depth), sitemap health. (3) **Scan Progress** — live: discovery feed, pages/min, queue depth, browser pool usage, estimated finish, cancel. (4) **Pages Explorer** — TanStack table, 200k-row capable (server-side): columns: url, status, indexable, depth, score, bytes, load ms, LCP/CLS/TBT, issues count; filter/sort/search (FULLTEXT), column toggle, export CSV. (5) **Page Detail** — screenshot, filmstrip?, metrics vs targets, waterfall-ish resource table (blocking bytes by type), headers dump (syntax-highlighted), meta/H1-H6/schema displays, links in/out, issues list with fixes, raw Lighthouse JSON viewer, "view before/after HTML". (6) **Issues Board** — kanban by status or list grouped by rule; bulk fix-kit export. (7) **Compare Scans** — side-by-side A/B: score deltas per category, issues new/fixed/regressed, pages added/removed, weight/request diffs. (8) **Trends** — line/area charts (score, CWV p75, % good pages, total bytes) with annotation of deploy dates (manual). (9) **Reports** — build, preview, white-label, download/email, schedule. (10) **Settings** — website config, schedules, integrations (PSI/CrUX/GSC/GA4/Slack), team & roles, billing/plan, API tokens, verification tokens, badge. (11) **Public scan landing** — paste URL → limited public audit (hero feature, great for marketing) with signup upsell.

### Module K — Public API & Integrations (JSON:API)
- **REST endpoints (JSON:API spec, Laravel 13 resources):** `POST /api/v1/sites`, `GET /api/v1/sites/{id}`, `POST /api/v1/sites/{id}/scans`, `GET /api/v1/scans/{id}`, `GET /api/v1/scans/{id}/pages`, `GET /api/v1/scans/{id}/issues`, `GET /api/v1/scans/{id}/report.{json,csv,pdf}`, `POST /api/v1/webhooks`. Auth: Sanctum tokens; ability scopes (`sites:read`, `scans:write`, …). Rate limit: 60 req/min (plan-scalable). Pagination: cursor. Errors: JSON:API error objects.
- **Outgoing webhooks:** `scan.completed`, `scan.failed`, `issue.regressed`, `score.dropped` — signed (`X-WebOpti-Signature` HMAC-SHA256), retried ×5 exponential backoff, delivery log.
- **Inbound integrations:** Google Search Console (OAuth, import page list + clicks/impressions to prioritize pages by traffic!), GA4 (traffic-weighted scoring), PSI/CrUX APIs, Slack, generic webhooks, (optional) Jira/Linear issue creation.

### Module L — Plans, Quotas & Billing (optional but specified)
- Plans: **Free** (1 site, 200 pages/scan, weekly, public badge off, report watermark) · **Starter** $19 (5 sites, 1k pages/scan, daily, PDF) · **Pro** $59 (15 sites, 10k pages, hourly?, API, white-label-lite, AI fixes/mo cap) · **Agency** $199 (50 sites, 50k pages, white-label full, multi-user 20 seats, SLA alerts) · custom Enterprise. Enforce quotas in middleware + metering tables (`usage_counters`). Stripe via Cashier; trial 14 days; invoices; proration; webhook sync. (Can be disabled via `FEATURE_BILLING=false` for self-hosted.)


---
## 7. Rule Catalog (seed into `rules` table; target 220+ — tune weights freely, keep IDs stable)

Severity: **C** = Critical, **W** = Warning, **N** = Notice. "Auto" = machine-checkable without human judgment (all are). Every rule ships with: title, description, why-it-matters, multi-stack fix snippets, doc link, default severity+weight — see `docs/rule-catalog.md` contract in deliverables.

### 7.1 Technical SEO (TECH)
| ID | Check | Sev | Logic / threshold |
|---|---|---|---|
| TECH-001 | HTTP status is 5xx | C | status ≥ 500 |
| TECH-002 | HTTP status 4xx | C | 400–499 (except 401/403 for auth-protected staging with correct handling) |
| TECH-003 | Soft 404 | W | 200 status but page matches 404 patterns (title/H1 contains "not found"/"404", tiny body) |
| TECH-004 | Redirect chain > 1 hop | W | chain length ≥ 2; flag ≥ 3 as Critical |
| TECH-005 | Redirect loop | C | same URL appears twice in chain |
| TECH-006 | Redirect to different scheme/host unexpectedly | N | http→https OK (should exist, not a problem); cross-host 301 flagged for review |
| TECH-007 | Missing canonical | W | no <link rel="canonical"> and no Link: <url>; rel=canonical header |
| TECH-008 | Canonical points to non-200 | C | target status ≠ 200 |
| TECH-009 | Canonical points to redirect | W | target is 3xx (must point to final URL) |
| TECH-010 | Canonical ↔ noindex conflict | C | page noindex yet canonical declares it preferred |
| TECH-011 | Canonical points to different domain | W | cross-domain canonical — intended for syndication only; flag |
| TECH-012 | Canonicalized page in sitemap | W | sitemap lists URL whose canonical ≠ itself |
| TECH-013 | `noindex` on important page | C | noindex AND (in sitemap OR has inbound internal links ≥ 3) → contradiction |
| TECH-014 | X-Robots-Tag blocks indexing | C | `noindex`/`none` header on indexable-intended page |
| TECH-015 | Blocked by robots.txt | W | disallowed path requested by crawler (record; crawl honestly) |
| TECH-016 | Missing from sitemap | N | indexable 200 page not in any discovered sitemap |
| TECH-017 | In sitemap but non-200/redirect/noindex | W | sitemap hygiene |
| TECH-018 | Sitemap missing/invalid/unparseable | C | unreachable, HTML error, > 50k URLs unsplit, gzip corrupt |
| TECH-019 | robots.txt missing or unparseable | W | 200 expected at `/robots.txt` |
| TECH-020 | robots.txt blocks CSS/JS/assets | C | disallow of `*.css`, `*.js`, or asset dirs |
| TECH-021 | robots.txt blocks entire site | C | `Disallow: /` (unless verification intentionally pending — still flag) |
| TECH-022 | hreflang not reciprocal | W | A→B declared without B→A |
| TECH-023 | hreflang missing x-default | N | multi-locale pages should include x-default |
| TECH-024 | hreflang target 404/redirect/noindex | C | broken alternate targets |
| TECH-025 | hreflang locale mismatch (lang≠hreflang) | W | e.g. `<html lang="fr">` with `hreflang="de"` self-ref |
| TECH-026 | Orphan page (no internal links) | W | zero inbound edges in link graph (and not in nav/footer) |
| TECH-027 | Deep page > 3 clicks from home | N | crawl depth ≥ 4 |
| TECH-028 | Internal redirect in links | W | internal `<a href>` targets a redirecting URL |
| TECH-029 | Broken internal link (404/5xx) | C | crawled target status ≥ 400 |
| TECH-030 | Broken external link | N | external target ≥ 400 (HEAD/GET sample, batched, polite) |
| TECH-031 | Excessive internal links on page | N | > 150 links — diluted crawl equity |
| TECH-032 | Duplicate page (exact) | W | sha256(normalized) seen before in scan |
| TECH-033 | Near-duplicate page | N | simhash hamming ≤ 3 vs another page |
| TECH-034 | Duplicate URL variants both linked | N | with/without trailing slash, case variants linked internally |
| TECH-035 | Mixed www / non-www | W | both versions return 200 (no canonical host) |
| TECH-036 | Mixed http/https internal URLs | W | internal links or assets over http on https page |
| TECH-037 | Non-HTTPS asset/page | C | any http:// subresource (mixed content) |
| TECH-038 | Parameter URL indexation | W | query-param URLs indexable without canonical consolidation |
| TECH-039 | Feed/sitemap pagination missing `rel` or split | N | sitemap > 50k or 50MB unsplit |
| TECH-040 | Faceted/infinite crawl trap detected | W | pattern matches `calendar|filter|page=*&sort=*` beyond depth 6, > 500 URLs |
| TECH-041 | www→non-www (or reverse) not enforced | W | both hostnames serve 200 |
| TECH-042 | HTTP→HTTPS redirect missing | C | http://$host doesn't 301 to https |
| TECH-043 | TLS certificate expiring < 30 days / expired / self-signed | C / W | from handshake inspection |
| TECH-044 | TLS protocol obsolete (< TLS 1.2) | C | negotiated < TLS1.2 |
| TECH-045 | Unknown URL returns soft-200 (no 404 page) | W | probe `/{random-nonexistent}` — 200 instead of 404 means soft-404 template |
| TECH-046 | `Link:` header vs HTML canonical mismatch | N | both present and disagree |
| TECH-047 | Sitemap lastmod far in future / same on all URLs | N | sitemap quality tells search engines nothing |

### 7.2 On-Page SEO (ONPAGE)
| ID | Check | Sev | Logic / threshold |
|---|---|---|---|
| ONPAGE-001 | Missing `<title>` | C | absent |
| ONPAGE-002 | Title too short | W | < 30 chars |
| ONPAGE-003 | Title too long | W | > 60 chars (pixel-verify if possible; else char proxy) |
| ONPAGE-004 | Duplicate title across pages | W | same normalized title on ≥ 2 indexable URLs |
| ONPAGE-005 | Title identical to H1 (ok) but keyword-stuffed | N | repeated token > 4× in title |
| ONPAGE-006 | Missing meta description | W | absent |
| ONPAGE-007 | Meta description too short | N | < 70 chars |
| ONPAGE-008 | Meta description too long | N | > 160 chars (truncated in SERP) |
| ONPAGE-009 | Duplicate meta description | W | ≥ 2 indexable pages share it |
| ONPAGE-010 | Meta description thin/boilerplate | N | same 120-char prefix repeated sitewide |
| ONPAGE-011 | Missing H1 | C | no `<h1>` |
| ONPAGE-012 | Multiple H1s | W | > 1 `<h1>` (or `role=heading aria-level=1`) |
| ONPAGE-013 | H1 too long | N | > 70 chars |
| ONPAGE-014 | Heading hierarchy skipped | W | h1→h3 without h2, etc. |
| ONPAGE-015 | Empty heading element | W | h1–h6 with no text |
| ONPAGE-016 | Headings used for styling only | N | heading inside `<p>`-like inline context or empty-styled spans > headings |
| ONPAGE-017 | URL too long | N | path > 75 chars |
| ONPAGE-018 | URL has uppercase/underscores/spaces | W | non-preferred characters |
| ONPAGE-019 | URL not descriptive (id-only/token-like) | N | path segments all numeric/UUID with no slug |
| ONPAGE-020 | URL has too many params | N | > 2 significant query params |
| ONPAGE-021 | Image missing alt | W | `<img>` without `alt` (decorative must use empty alt + role) |
| ONPAGE-022 | Meaningless alt text | N | alt = filename / "image" / "photo123" |
| ONPAGE-023 | Image missing width/height | W | no dimension attrs → CLS risk |
| ONPAGE-024 | Image not WebP/AVIF | N | jpg/png > 100 KB without modern format |
| ONPAGE-025 | Oversized image | W | file bytes > 200 KB (hero) / 100 KB (content) |
| ONPAGE-026 | Missing `loading="lazy"` below fold | N | imgs without lazy attr beyond first viewport heuristic |
| ONPAGE-027 | Missing Open Graph tags | W | og:title/og:description/og:image absent |
| ONPAGE-028 | Missing Twitter card | N | twitter:card absent (falls back poorly) |
| ONPAGE-029 | OG image URL broken/404 | N | og:image target ≥ 400 |
| ONPAGE-030 | Structured data absent | N | no JSON-LD/microdata found |
| ONPAGE-031 | JSON-LD parse error | C | invalid JSON in ld+json |
| ONPAGE-032 | Schema type missing required prop | W | e.g., Product without `offers`, Article without `headline`/`datePublished` |
| ONPAGE-033 | Schema validation error (Google rich results) | W | validator mismatch vs schema.org |
| ONPAGE-034 | Focus keyword absent from title+H1+description | W | when focus keyword set for the site |
| ONPAGE-035 | Keyword stuffing in body | W | density > 3% for any 1–3 gram |
| ONPAGE-036 | Missing `lang` on `<html>` | W | WCAG + SEO requirement |
| ONPAGE-037 | Favicon missing | N | 404 for /favicon.ico or declared icon link |
| ONPAGE-038 | Malformed canonical (e.g. `rel="canonica1"`, protocol-relative, unenclosed href) | N | robustness regex on raw HTML |
| ONPAGE-039 | Viewport meta missing/invalid | W | `<meta name="viewport">` absent — mobile-first indexing risk |

### 7.3 Performance (PERF)
| ID | Check | Sev | Logic / threshold |
|---|---|---|---|
| PERF-001 | LCP > 2.5 s (mobile lab) | C/W | > 4.0 s Critical; 2.5–4.0 Warning (desktop uses 2.5/4.0 too) |
| PERF-002 | CLS > 0.1 | C/W | > 0.25 Critical; 0.1–0.25 Warning |
| PERF-003 | INP proxy TBT > 200 ms | W | > 600 ms Critical |
| PERF-004 | FCP > 1.8 s | W | > 3.0 s Critical |
| PERF-005 | Speed Index > 3.4 s | N | > 5.8 s Warning |
| PERF-006 | TTFB > 0.8 s | W | > 1.8 s Critical — server/edge problem |
| PERF-007 | Total page weight > 2 MB | W | configurable budget |
| PERF-008 | Requests > 80 | W | budget |
| PERF-009 | Render-blocking resources > 2 | W | CSS/JS in `<head>` without async/defer/media/print |
| PERF-010 | Unused CSS > 100 KB (est.) | N | from Lighthouse `unused-css-rules` |
| PERF-011 | Unused JS > 150 KB (est.) | N | from Lighthouse `unused-javascript` |
| PERF-012 | Text compression missing (gzip/br) | W | HTML/CSS/JS served without content-encoding |
| PERF-013 | Stale/far-future cache headers absent | W | static assets `max-age` < 1 month or missing; fingerprinted assets not `immutable` |
| PERF-014 | No ETag/Last-Modified | N | 304 revalidation impossible |
| PERF-015 | Image not lazy-loaded below fold | N | cross-ref ONPAGE-026 |
| PERF-016 | LCP image not prioritized | W | LCP element is `<img>` without `fetchpriority="high"` and not preloaded |
| PERF-017 | Missing preconnect for 3rd-party origins | N | origins used but no preconnect/dns-prefetch |
| PERF-018 | Web font without `font-display: swap|fallback|optional` | W | render-blocking text invisible (FOIT) |
| PERF-019 | Web font > 100 KB or > 3 families | N | font payload bloat |
| PERF-020 | Render-blocking 3rd-party script | W | e.g. chat/analytics in `<head>` sync |
| PERF-021 | Third-party bytes > 30% of page | W | budget; facade/lazy-load suggestion |
| PERF-022 | Images missing `srcset` (responsive) | N | single fixed image for all viewports |
| PERF-023 | CSS/JS not minified | W | detect whitespace ratio / sourcemap comments |
| PERF-024 | HTML not minified | N | > 15% removable whitespace |
| PERF-025 | HTTP/1.1 only (no H2/H3) | W | ALPN didn't negotiate h2/h3 |
| PERF-026 | No CDN detected | N | asset hosts not edge-cached (informational) |
| PERF-027 | CSS @import chain (nested) | N | serial dependency downloads |
| PERF-028 | Missing critical CSS / all CSS render-blocking | N | large CSS, no inline critical suggestion |
| PERF-029 | `Cache-Control: no-store` on static assets | W | accidental no-cache |
| PERF-030 | `Server` header reveals stack+version | N | info-disclosure (cross-ref SEC-011) |
| PERF-031 | Duplicate JS libraries (2 versions) | W | jQuery 1.x + 3.x etc. via content sniff |
| PERF-032 | Huge DOM (> 1,500 nodes) | N | Lighthouse total-elements |
| PERF-033 | Long tasks > 200 ms blocking main thread | W | Lighthouse TBT audit details |
| PERF-034 | Unoptimized hero/LCP image > 500 KB | C | specific rule for the LCP asset |
| PERF-035 | Missing `Content-Length`/`Transfer-Encoding` oddities | N | protocol anomalies from fetch timing |
| PERF-036 | DNS lookup > 300 ms / connect > 500 ms (p75-ish single run) | N | timing phases exposed for diagnostics |
| PERF-037 | Service worker absent (PWA-lite) | N | optional; only if site opts in |
| PERF-038 | Lighthouse performance score < 50 | C | rollup signal (also reported per category) |

### 7.4 Security (SEC)
| ID | Check | Sev | Logic |
|---|---|---|---|
| SEC-001 | HTTPS not enforced (http 200) | C | see TECH-042 |
| SEC-002 | Mixed content (page https, subresource http) | C | any `http://` subresource |
| SEC-003 | HSTS missing | W | header absent |
| SEC-004 | HSTS insufficient | N | `max-age` < 31536000, missing includeSubDomains |
| SEC-005 | CSP missing | W | header absent (or meta http-equiv absent) |
| SEC-006 | CSP allows `unsafe-inline` | W | script-src/style-src contains it |
| SEC-007 | CSP allows `unsafe-eval` | W | script-src contains it |
| SEC-008 | CSP has wildcard `*` source | W | `*` or `https:` broad source |
| SEC-009 | CSP frame-ancestors missing & no XFO | W | clickjacking protection absent |
| SEC-010 | X-Frame-Options missing/invalid | N | redundant w/ CSP frame-ancestors but graded by tools |
| SEC-011 | `X-Content-Type-Options: nosniff` missing | W | MIME sniffing risk |
| SEC-012 | Referrer-Policy missing | N | default leaks full URLs cross-origin |
| SEC-013 | Permissions-Policy missing | N | powerful features unrestricted |
| SEC-014 | Cookies missing `Secure` | W | any `Set-Cookie` w/o Secure on https |
| SEC-015 | Cookies missing `HttpOnly` | W | session-like cookies w/o HttpOnly |
| SEC-016 | Cookies missing `SameSite` | N | absent or `None` without Secure |
| SEC-017 | Server/X-Powered-By disclosure | N | version strings leaked |
| SEC-018 | TLS version < 1.2 or weak cipher (3DES/RC4) | C | handshake scan |
| SEC-019 | Certificate SAN mismatch | C | hostname not covered |
| SEC-020 | Certificate expires < 14 days | C | urgent auto-renew alarm |
| SEC-021 | Insecure form action (http) or form posts cross-origin w/o HTTPS | W | form targets |
| SEC-022 | Password/basic-auth page over HTTP | C | credentials in cleartext |
| SEC-023 | Directory listing enabled | W | path ends with `/` returns autoindex |
| SEC-024 | `.git/` or `.env` or backup files exposed | C | probe `/.git/HEAD`, `/.env`, `/backup.zip` (HEAD only, non-destructive, verified-sites only) |
| SEC-025 | Subresource Integrity (SRI) missing on CDN scripts | N | `<script src=https://cdn...>` without integrity |
| SEC-026 | SPF/DMARC missing (domain-level, optional) | N | DNS TXT lookup when enabled |
| SEC-027 | OCSP stapling / TLS SCT missing | N | informational grade |

### 7.5 Accessibility (A11Y) — axe-core mapped, WCAG 2.2 A/AA
| ID | Check | Sev | Source |
|---|---|---|---|
| A11Y-001 | Images missing alt (axe: `image-alt`) | W | axe-core |
| A11Y-002 | Color contrast < 4.5:1 (normal text) / 3:1 (large/graphics) | W | axe `color-contrast` |
| A11Y-003 | Form element without label (`label`, aria-label) | C | axe `label` |
| A11Y-004 | Interactive element not keyboard reachable | C | axe `keyboard`, `tabindex`>0 audit |
| A11Y-005 | Missing `lang` (cross-listed ONPAGE-036) | W | axe `html-has-lang` |
| A11Y-006 | Focus indicator not visible | W | CSS probe + axe |
| A11Y-007 | ARIA role invalid / required attr missing (`aria-*`) | W | axe `aria-*` rule family |
| A11Y-008 | Duplicate IDs | W | axe `duplicate-id` |
| A11Y-009 | Heading order broken (a11y view) | N | axe `heading-order` (cross-ref ONPAGE-014) |
| A11Y-010 | Link name not descriptive (axe `link-name`) — "click here" | N | axe |
| A11Y-011 | Document landmarks missing (main/nav/banner) | N | axe `landmark-*` |
| A11Y-012 | Motion/animation without reduced-motion respect | N | CSS `prefers-reduced-motion` probe |
| A11Y-013 | Tap/click target < 24×24 CSS px | N | CSS geometry probe (WCAG 2.2 target size) |
| A11Y-014 | Video without captions/track | W | `<video>` no `<track kind=captions>` |
| A11Y-015 | Form errors not announced (`aria-describedby`/live region) | N | heuristic |
| A11Y-016 | `autoplay` media without muted | N | probe |
| A11Y-017 | Skip-link missing | N | first focusable not "skip to content" |
| A11Y-018 | Focus trap/unmanaged modal (basic heuristic) | W | JS heuristic + axe `aria-hidden-focus` family |
| A11Y-019 | Lighthouse accessibility score < 80 | W | rollup signal |

### 7.6 Best Practices (BP)
| ID | Check | Sev | Logic |
|---|---|---|---|
| BP-001 | Doctype missing (quirks mode) | W | first bytes not `<!DOCTYPE html>` |
| BP-002 | Charset not declared or not UTF-8 | W | `<meta charset>` absent/wrong |
| BP-003 | Console errors on load | W | captured via headless console listener |
| BP-004 | Deprecated API usage (document.write etc.) | N | Lighthouse best-practices audit |
| BP-005 | Vulnerable JS library (known CVE list, e.g., jQuery<3.5) | C | version sniff vs bundled `cve-list.json` |
| BP-006 | Images with correct aspect ratio not reserved | N | Lighthouse |
| BP-007 | Source maps exposed in prod | N | .map 200 publicly (informational; can leak source) |
| BP-008 | `<html>` missing dir/lang where RTL content detected | N | |
| BP-009 | DOCTYPE/html syntax errors (mismatched tags) | W | parse5/html5 validator |
| BP-010 | Page served as `text/plain` or wrong MIME | C | content-type sniff mismatch |
| BP-011 | Favicon 404 | N | cross-ref ONPAGE-037 |
| BP-012 | `http-equiv=refresh` used (soft redirect) | W | accessibility/SEO anti-pattern |
| BP-013 | iframe without title | W | axe-ish, BP cross-listed |
| BP-014 | Mixed content autofix headers missing (`upgrade-insecure-requests`) | N | |
| BP-015 | Lighthouse best-practices score < 80 | W | rollup signal |

### 7.7 Content Quality (CONTENT)
| ID | Check | Sev | Logic |
|---|---|---|---|
| CONTENT-001 | Thin content < 300 words (indexable) | W | extracted text word count |
| CONTENT-002 | Very thin < 100 words | C | |
| CONTENT-003 | Flesch Reading Ease < 30 (very hard) | N | en only; locale-aware toggle |
| CONTENT-004 | Reading grade > 12 | N | FK grade level |
| CONTENT-005 | Paragraph wall > 150 words without break | N | readability |
| CONTENT-006 | Lorem ipsum / placeholder detected | W | regex |
| CONTENT-007 | Duplicate content vs other page | W | simhash ≤ 3 |
| CONTENT-008 | Title/content mismatch (clickbait heuristic) | N | low token overlap title↔body |
| CONTENT-009 | Date-sensitive: article > 24 months old w/o updated date | N | `dateModified`/byline date |
| CONTENT-010 | No internal links out (dead-end content) | W | outbound internal edges = 0 |
| CONTENT-011 | Generic anchor text share > 30% | N | "click here/read more/here" ratio |
| CONTENT-012 | External links without descriptive anchors | N | |
| CONTENT-013 | Spelling errors (Hunspell, en/de/fr/es/pt/it) | N | top-N suggestions; opt-in |
| CONTENT-014 | Missing author/byline (articles/blogs) | N | schema or byline probe |
| CONTENT-015 | Keyword cannibalization (two pages same focus keyword) | W | site-wide aggregate |

### 7.8 Mobile & UX (MOBILE)
| ID | Check | Sev | Logic |
|---|---|---|---|
| MOBILE-001 | viewport missing/incorrect | W | cross-ref ONPAGE-039 |
| MOBILE-002 | Tap targets < 48×48 px w/ < 8 px spacing | W | geometry probe |
| MOBILE-003 | Font size < 12 px body text on mobile | N | computed styles @375px |
| MOBILE-004 | Horizontal scroll at 360/390 px | W | `scrollWidth > clientWidth` in headless |
| MOBILE-005 | Content wider than viewport / fixed-width elements | W | probe |
| MOBILE-006 | Intrusive interstitial/overlay on load | W | z-index 999+ fixed overlay at t=0 w/ CTA — UX penalty |
| MOBILE-007 | Hover-only affordance (no focus/active state) | N | heuristic |
| MOBILE-008 | `maximum-scale=1` / `user-scalable=no` | W | accessibility anti-pattern |
| MOBILE-009 | Mobile Lighthouse score < 50 | C | rollup |
| MOBILE-010 | Input zoom triggers > 1.5× (font-size < 16px inputs) | N | iOS zoom heuristic |
| MOBILE-011 | Core Web Vitals (field, mobile p75) failing | C/W | from CrUX when available |

### 7.9 Optimization Opportunity signals (not failures — feed the Fix Engine)
OPT-001 prioritize LCP image preload · OPT-002 inline critical CSS · OPT-003 preconnect top origins · OPT-004 font subsetting/swap · OPT-005 next-gen image batch · OPT-006 script deferral list · OPT-007 third-party facade (YouTube/maps) · OPT-008 caching header matrix · OPT-009 404→301 consolidation map · OPT-010 internal-link insertion candidates (orphan rescue) · OPT-011 schema gap fill (Article/FAQ/Breadcrumb) · OPT-012 meta rewrite candidates · OPT-013 compression enablement (br first) · OPT-014 CDN enablement candidates · OPT-015 critical-request-chain shortening.

**Total core checks: 211 enumerated rules (the “≈ 228” estimate in earlier drafts) + opportunity signals. All severities/weights tunable per team; catalog versioned (`rules` table `version`).**


---
## 8. System Architecture

### 8.1 Component diagram (modular monolith + one Node sidecar)
```
┌─────────────────────────────────────────────────────────────┐
│                       Laravel 13 App (PHP 8.3)              │
│                                                             │
│  Web (Inertia+Vue)   REST API (JSON:API, Sanctum)   Webhooks│
│        │                     │                              │
│  Controllers ──► Domain Services ──► Eloquent (MySQL 8)     │
│        │                     │                              │
│  Bus Batches / Jobs:                                        │
│   ScanDispatcher → DiscoveryJob → FrontierBatch             │
│   CrawlPageJob → AnalyzePageJob → LighthouseJob (remote)   │
│   AggregateScanJob → IssueTrackingService → NotifyJob      │
│        │                     │                              │
│  Rule Engine (220+ AuditRule classes)   Scoring/Grading     │
│  AI Fix Engine (Laravel AI SDK)   Report Builder (PDF/CSV)  │
└───────┬──────────────────────────────┬─────────────────────┘
        │ HTTP (Http::pool, retries)   │ Echo + Reverb (DB driver)
        ▼                              ▼
┌───────────────────┐          ┌──────────────────┐
│ Node sidecar      │          │ WebSocket clients│
│ lighthouse-runner │          │ (scan progress)  │
│ Lighthouse 13 +   │          └──────────────────┘
│ axe-core +        │
│ puppeteer-cluster │          ┌──────────────────┐
└───────────────────┘          │ MySQL 8.4        │
   POST /audit                 │ utf8mb4, JSON,   │
                               │ CTEs, FULLTEXT   │
                               └──────────────────┘
```

### 8.2 Scan pipeline (sequence)
1. `POST /sites/{site}/scans` → validates site+verification, creates `scans(status=queued)`, dispatches `RunScanJob`.
2. `RunScanJob` → parses robots.txt, `SitemapResolverJob` (recursive sitemap index/gzip) → merges seeds → creates `crawl_frontier` rows (INSERT IGNORE) → `Bus::batch([...crawlJobs])->then(AggregateScanJob)->catch(MarkScanFailedJob)` with `allowFailures()`.
3. Each `CrawlPageJob(url)`: fetch (redirects manual, ≤10 hops) → store `pages` row (+ `page_contents`) → parse DOM → extract links → **feed frontier** (scope/depth/budget check, atomic counter, unique hash) → enqueue `AnalyzePageJob` + (if JS-suspect) `RenderPageJob` → after both, enqueue `CollectMetricsJob` (headers/timing already have) and `LighthouseJob` (per plan/config: every page | sampled | homepage-only).
4. `AnalyzePageJob` runs all applicable rule categories (network-free except external-link batch HEAD checks, rate-limited).
5. `LighthouseJob` → sidecar → store `lighthouse_results(page_id, strategy, json JSON, scores, cwv)`; on sidecar failure, fall back to PSI API if key configured, else mark page `perf_unavailable` (non-fatal).
6. Batch `then()` → `AggregateScanJob`: per-page scores → site rollup → issue fingerprinting diff vs last completed scan (`new/persisting/fixed/regressed/ignored`) → summary JSON + `scan_summaries` row → badge token update → notifications (email/Slack/webhook) → Reverb broadcast `scan.completed`.
7. Reports generated on demand or on schedule (never block the scan completion).

### 8.3 Concurrency & control
- Per-host: `PerHostRateLimiter` (Redis if available else MySQL `GET_LOCK`/counter rows) default 4 rps; global queue concurrency: `crawl=8`, `lighthouse=2`–`4` (CPU-bound), `analyze=16` (I/O-light). Horizon/Supervisor tune via `.env` (`CRAWL_WORKERS`, `LIGHTHOUSE_WORKERS`).
- Atomic page budget: `UPDATE scans SET pages_committed = pages_committed + 1 WHERE id = ? AND pages_committed < budget` — zero rows ⇒ budget exhausted ⇒ frontier stops expanding (in-flight jobs finish).
- Idempotency: `CrawlPageJob` keyed by `(scan_id, url_hash)`; safe on retry. `AggregateScanJob` guarded by scan status check.
- Timeouts/retries: crawl 30 s/req, ≤ 3 retries w/ backoff + jitter on 429/5xx/conn-c reset; circuit breaker: 5 consecutive host failures ⇒ pause host, notify.
- Resumability: frontier rows persisted; `scan:resume {id}` re-enqueues unprocessed rows.

### 8.4 Caching & retention
- ETag/Last-Modified revalidation for rescans (unchanged pages skip Lighthouse, reuse issues with `stale=1` badge).
- Page snapshots gzip to `storage/app/snapshots/{scan_id}/{page_id}.html.gz`, pruned by retention job (`scan:prune`, default 30 days).
- FULLTEXT index on `page_contents.text` for in-app search; `links` table indexed `(to_url_hash)` for reverse-lookup ("who links to this 404?").

---
## 9. Database Schema (MySQL 8 / 8.4 LTS) — authoritative DDL intent

Conventions: InnoDB; `BIGINT UNSIGNED` PKs; `utf8mb4_0900_ai_ci`; `created_at/updated_at`; soft deletes (`deleted_at`) on user-facing entities; JSON where the shape is genuinely schemaless; `url_hash CHAR(64)` = SHA-256 of normalized URL; `CHECK` constraints enforce enums/ranges (MySQL 8.0.16+ parses+enforces them).

```sql
teams            (id, name, slug UNIQUE, plan_id FK, trial_ends_at, settings JSON, timestamps)
users            (id, name, email UNIQUE, password nullable, passkey creds table → passkeys (id, user_id, credential JSON, last_used_at),
                  two_factor_secret TEXT nullable, timestamps)
team_user        (team_id, user_id, role ENUM('owner','admin','member','viewer'), PRIMARY KEY(team_id,user_id))
plans            (id, code UNIQUE[free|starter|pro|agency], name, max_sites, max_pages_per_scan, max_scans_per_day,
                  ai_fixes_per_month, white_label BOOL, api_access BOOL, price_cents, stripe_price_id nullable)
subscriptions    (id, team_id, plan_id, stripe_id nullable, status, trial_ends_at, ends_at)

websites         (id, team_id FK, name, root_url VARCHAR(2048), domain VARCHAR(255) GENERATED ALWAYS AS (...) STORED,
                  url_hash CHAR(64), verification_status ENUM('unverified','pending','verified'), verification_method,
                  verification_token CHAR(64), verify_checked_at, platform_hint VARCHAR(64) nullable,  -- wp, shopify, nginx-ghost...
                  crawl_config JSON  -- {max_pages:5000, max_depth:10, include_subdomains:false, concurrency:4,
                                     --  respect_robots:true, include_paths:[], exclude_paths:['/admin/*'],
                                     --  significant_params:[], strip_params:['utm_*','gclid'], auth:{type:'basic', user_env:'SITE_x_USER', pass_env:'SITE_x_PASS'}}
                  lighthouse_config JSON, badge_token CHAR(64) nullable, status ENUM('active','paused','archived'),
                  timestamps, UNIQUE(team_id, url_hash))

scans            (id, website_id FK, type ENUM('full','sitemap_only','list','delta'), trigger ENUM('manual','schedule','api','webhook'),
                  status ENUM('queued','discovering','crawling','analyzing','lighthouse','aggregating','completed','failed','canceled'),
                  budget_pages INT, pages_committed INT DEFAULT 0, pages_ok INT, pages_failed INT, pages_skipped INT,
                  issues_new INT, issues_fixed INT, issues_regressed INT,
                  score_performance TINYINT UNSIGNED, score_seo TINYINT, score_a11y TINYINT, score_best TINYINT,
                  score_security TINYINT, score_technical TINYINT, score_composite TINYINT UNSIGNED,
                  grade CHAR(1), cwv_json JSON, summary_json JSON, config_snapshot JSON, error TEXT nullable,
                  started_at, finished_at, duration_ms INT UNSIGNED GENERATED ALWAYS AS (TIMESTAMPDIFF(...)) VIRTUAL, timestamps,
                  KEY(website_id, created_at), CHECK (score_composite BETWEEN 0 AND 100))

pages            (id, scan_id FK, website_id FK (denormalized for speed), url VARCHAR(2048), url_hash CHAR(64),
                  path VARCHAR(1024), depth TINYINT UNSIGNED, discovered_via ENUM('seed','sitemap','robots','link','manual','feed','gsc'),
                  parent_page_id FK NULL, http_status SMALLINT UNSIGNED, content_type VARCHAR(127),
                  final_url VARCHAR(2048) NULL, redirect_chain JSON NULL, response_ms INT UNSIGNED, bytes INT UNSIGNED,
                  html_gzip_path VARCHAR(512) NULL, title VARCHAR(512) NULL, meta_description VARCHAR(1024) NULL, h1 VARCHAR(512) NULL,
                  word_count SMALLINT UNSIGNED, canonical VARCHAR(2048) NULL, meta_robots VARCHAR(255) NULL,
                  content_sha256 CHAR(64) NULL, simhash BIGINT UNSIGNED NULL, indexability ENUM('indexable','noindex','blocked','canonicalized'),
                  fetched_at DATETIME(3), stale TINYINT(1) DEFAULT 0, timestamps,
                  UNIQUE(scan_id, url_hash), KEY(website_id, url_hash), KEY(scan_id, http_status))

page_contents    (page_id PK FK pages.id ON DELETE CASCADE, text MEDIUMTEXT NOT NULL,
                  FULLTEXT KEY ft_text (text))

page_resources   (id, page_id FK, url VARCHAR(2048), type ENUM('script','style','image','font','media','xhr','document','other'),
                  mime VARCHAR(127), bytes INT UNSIGNED NULL, scheme ENUM('http','https'), is_third_party TINYINT(1),
                  is_render_blocking TINYINT(1), cache_max_age INT NULL, compression ENUM('br','gzip','none','unknown'), cdn VARCHAR(64) NULL,
                  KEY(page_id, type), KEY(is_third_party))

links            (id, scan_id FK, from_page_id FK pages.id, to_url_hash CHAR(64), to_url VARCHAR(2048),
                  anchor_text VARCHAR(512), rel VARCHAR(127) NULL, is_nofollow TINYINT(1), position ENUM('body','nav','footer','sidebar'),
                  KEY(from_page_id), KEY(to_url_hash), KEY(scan_id, to_url_hash))

rules            (id VARCHAR(16) PK,   -- e.g. 'PERF-001'
                  category ENUM('technical','onpage','performance','security','accessibility','best_practices','content','mobile'),
                  name VARCHAR(255), description TEXT, why_it_matters TEXT, severity ENUM('critical','warning','notice'),
                  weight DECIMAL(3,2) DEFAULT 1.00, fix_effort ENUM('S','M','L'), docs_url VARCHAR(512), auto_fix_type VARCHAR(64) NULL,
                  enabled TINYINT(1) DEFAULT 1, catalog_version INT, UNIQUE KEY(id, catalog_version))

issues           (id, scan_id FK, page_id FK NULL, website_id FK, rule_id VARCHAR(16) FK rules.id,
                  fingerprint CHAR(40) NOT NULL,  -- sha1(rule_id+url_hash+element_key)
                  severity ENUM(...), category ENUM(...), title VARCHAR(512), detail JSON,  -- evidence: selector, header name/value, expected/actual
                  status ENUM('open','in_progress','ignored','wontfix','fixed') DEFAULT 'open',
                  assignee_id FK NULL, first_seen_scan_id FK NULL, last_seen_scan_id FK NULL,
                  estimated_savings JSON NULL,  -- {seconds:0.42, kb:120} ONLY from real Lighthouse estimates
                  timestamps, KEY(fingerprint), KEY(website_id, status, severity), KEY(scan_id, severity))

recommendations   (id, issue_id FK, fix_title VARCHAR(512), fix_type ENUM('meta','schema','headers','image','redirect','caching','content','config','code'),
                  target_stack ENUM('html','nginx','apache','laravel','node','css','js','shell') NULL,
                  snippet MEDIUMTEXT, ai_generated TINYINT(1) DEFAULT 0, language VARCHAR(32), timestamps, KEY(issue_id))

reports          (id, scan_id FK, website_id FK, type ENUM('executive','technical','delta','client_white_label'),
                  format ENUM('pdf','html','csv','xlsx','json'), branding JSON NULL, file_path VARCHAR(512), created_by FK, timestamps)

scan_summaries   (id, scan_id UNIQUE FK, website_id FK, p10/50/90_score TINYINT, pct_pages_90plus TINYINT,
                  pages_total INT, bytes_total BIGINT, requests_total INT, cwv_lcp_ms INT NULL, cwv_cls_x1000 INT NULL, cwv_inp_ms INT NULL,
                  field_json JSON NULL, wins_json JSON /* [issue_fingerprint…] fixed vs previous */, UNIQUE KEY(scan_id))

integrations     (id, team_id FK, provider ENUM('psi','crux','gsc','ga4','slack','teams','webhook','openai','anthropic','google_ai'),
                  label VARCHAR(128), credentials_encrypted TEXT NOT NULL, meta JSON, is_active, timestamps)

schedules        (id, website_id FK UNIQUE, cron VARCHAR(64), next_run_at DATETIME, last_run_at, enabled TINYINT(1),
                  notify_email CSV, notify_webhook_id FK NULL, timestamps)

verifications    (id, website_id FK, method ENUM('dns_txt','html_file','meta_tag'), token CHAR(64), verified_at NULL, last_checked_at, timestamps)
usage_counters   (team_id, month CHAR(7) /*'2026-11'*/, pages_scanned INT, lighthouse_runs INT, ai_fixes INT, reports INT, PRIMARY KEY(team_id, month))
activity_log     (id, team_id, user_id NULL, event VARCHAR(64), properties JSON, created_at)  -- or spatie/activitylog
webhook_deliveries (id, team_id, event VARCHAR(64), payload JSON, status, attempt INT, response_code NULL, next_retry_at NULL, created_at)
```

**MySQL-8-specific techniques to use, not just tables:**
- Recursive CTE for crawl depth & orphan detection over `links`; cycle-safe with a path array.
- Window functions for: "top failing rule per site" (`RANK() OVER (PARTITION BY category ORDER BY cnt DESC)`), scan-to-scan deltas (`score - LAG(score) OVER (PARTITION BY website_id ORDER BY finished_at)`), percentile rollups (`PERCENT_RANK`).
- `JSON_TABLE()` to explode `redirect_chain`/`cwv_json` into rows for reporting.
- Generated columns: `pages.url_host` (from url), `scans.score_bucket GENERATED … STORED` for dashboard GROUP BYs.
- Multi-valued index on JSON array of issue rule_ids (MySQL 8 supports MV indexes on `JSON_EXTRACT` casts) for fast "sites affected by PERF-016" queries.
- CHECK constraints on score ranges; `utf8mb4_0900_ai_ci`; `ANALYZE TABLE` after big crawls; `innodb_buffer_pool_size` guidance in README.

---
## 10. REST API (JSON:API, /api/v1) — contract sketch

`POST /sites` → 201 (verification token returned) · `POST /sites/{id}/verify` · `GET /sites` · `POST /sites/{id}/scans {type, strategy:'mobile|desktop|both', lighthouse:'all|sample:N|home'}` → 202 `{scan_id}` · `GET /scans/{id}` → status+progress+summary · `GET /scans/{id}/pages?filter[status_code]=404&sort=-issues_count&page[cursor]=…` · `GET /scans/{id}/issues?filter[severity]=critical&filter[category]=performance` · `GET /issues/{id}` (evidence+fixes) · `PATCH /issues/{id} {status}` · `GET /scans/{id}/report?format=pdf|csv|xlsx|json` · `POST /sites/{id}/badge-token` · `POST /webhooks {url, events[], secret}` · `GET /me/usage`.

Auth: Sanctum PAT with abilities; 401/403/404/409/422 JSON:API errors; `X-Request-Id`; idempotency-key on POST /scans (same key ⇒ same scan). OpenAPI 3.1 spec generated (`l5-swagger` or hand-written YAML in `docs/openapi.yaml`) + CI check it stays in sync.


---
## 11. UX / UI Specification (Inertia + Vue 3 + Tailwind v4 + shadcn-vue)

**Design language:** clean, data-dense but breathable; dark-first with light mode; 8px grid; Inter/Geist; accent = electric lime on near-black (performance/energy metaphor) with accessible contrast ≥ 4.5:1; severity colors: critical #ef4444, warning #f59e0b, notice #38bdf8, pass #22c55e — never color-alone (always icon + label).

**Layout:** collapsible sidebar (Dashboard / Websites / Issues / Compare / Reports / Settings) + top bar (team switcher with plan badge, global search `/⌘K` FULLTEXT over pages/issues, scan CTA, notifications). Command palette: "Scan https://…", "Go to issue PERF-001", "Download last report".

**Key visualizations (ECharts):** score gauge w/ grade; CWV p50/p75 area vs threshold lines; category horizontal bars; issue-severity stacked bar per category; bytes-by-type donut; 90-day trend lines; crawl-depth histogram; before/after waterfall bars (from resource timings) — no fake precision, label estimates.

**Page Detail layout (3-column):** left = screenshot + filmstrip strip + metrics table w/ ✓/✗ vs thresholds; middle = tabs [Issues | Resources waterfall table | Headers | Meta & Schema | Links | Raw HTML (gzipped viewer, syntax-highlighted) | Raw Lighthouse JSON]; right = score rail (category scores, letter grade, "Fix this page" button → Optimization Pack filtered to page).

**Empty/loading/error states everywhere** (skeletons shimmer; failed scan → actionable error card with "Resume" / "Retry failed pages" / copyable diagnostics). **i18n-ready** (all strings via lang files; en default). **Keyboard navigable; focus-visible rings; reduced-motion respected.** The app must pass its own A11y ruleset — enforce in CI with axe on critical screens.

---
## 12. Security of the Application Itself

- Passkeys (WebAuthn) primary; TOTP 2FA fallback; session rotation; remember-me opt-out; `SANCTUM` stateful for web, token abilities for API.
- RBAC via spatie/permission; team-scoped route policies on EVERY model (`WebsitePolicy`, `ScanPolicy`…); authorization tested (Pest `actingAs` cross-team negative tests).
- All integration secrets (PSI/CrUX/AI keys, basic-auth for target sites) encrypted at rest (`Crypt`/`encrypted` cast), never shown after save (set-only + "rotate" flow), masked in logs (`Log::withoutContext`, Monolog scrubs patterns).
- CSP/HSTS/XCTO/Referrer-Policy/Permissions-Policy **on the app itself** (dogfood) — grade A on securityheaders.com; strict CORS (none needed — same origin + API tokens); CSRF on web; rate limits: `/scan` endpoints throttled per team; login/throttle.
- Input validation = Form Requests; URL validation (scheme http/https only, no `file://`/`gopher://`, no private/RFC1918/loopback/link-local targets at the crawler — **SSRF protection**: resolve host → block 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7, metadata endpoints 169.254.169.254; re-check after every redirect hop; TOCTOU-safe via resolution-at-connect).
- Dependency & supply chain: `composer audit` + `npm audit` in CI; lockfiles committed; Renovate/Dependabot; CSP `report-uri` collected.
- Privacy: GDPR-ish — data export per team (JSON ZIP), delete-team cascade purge incl. snapshots & reports; privacy policy; DPA-ready subprocessor list (PSI/Google if enabled, AI provider if enabled — all optional, documented).
- Audit log of sensitive actions (verification, schedule change, credential set, report share, member invite) surfaced in team settings.

---
## 13. Non-Functional Requirements & Quality Bars

| Concern | Target |
|---|---|
| Scan throughput | ≥ 60 pages/min per node for Tier-1 (HTTP-only) crawl; Lighthouse limited by pool (≥ 20 pages/min at 4 chrome workers) |
| Scale validated | 5,000-page site completes Tier-1 audit < 10 min; full (with Lighthouse on all pages mobile+desktop) overnight-class — support `lighthouse: 'sample:N'` to keep it minutes |
| Availability | Web 99.9% target; failed scan must never corrupt prior data (transactions; `scan_summaries` written once) |
| Data integrity | All findings FK-referenced; cascade rules explicit; orphan detection via recursive CTE returns 0 rows on healthy DB (health check) |
| Accuracy | Rule engines ≥ 90% precision on fixture corpus (see §14); false-positive reports in-app feedback button per issue ("Not an issue") feeding weight tuning |
| Observability | Laravel Pulse (or Telescope in dev), structured JSON logs, queue-depth + scan-duration metrics, alert when failure rate > 5%; `/health` endpoint for uptime monitors |
| Cost guardrails | Per-team monthly page quota enforced pre-dispatch; daily PSI counter; AI token budget per plan; storage alerts at 80% disk |

---
## 14. Testing & QA Strategy

- **Pest** unit tests for **every rule class** with minimal HTML fixtures (`tests/Fixtures/rules/{RULE-ID}/*.html` — pass & fail cases); ≥ 1 test per rule, 100% rule coverage mandatory in CI (arch test: "every rule id in `rules` seeder has ≥ 2 fixtures").
- Fake network: `Http::fake()` for crawler/pipeline tests; a **fixture WWW server** (Pest + `symfony/process` php -S fixture site with known issues — an intentionally-broken demo site under `tests/fixture-site/` or `demo/`) for an end-to-end crawl test: assert exact expected issue set & score.
- Queue/batch faking; `Bus::fake()` assertions (AnalyzeJob dispatched, budget respected); concurrent-crawl test (two frontier workers racing same URL → exactly one `pages` row — unique key proof).
- Browser/feature tests: `laravel/dusk` (or Pest browser plugin) for golden path: login → add site → scan fixture → issue list → fix snippet visible → report downloads → scan comparison.
- Static analysis: Larastan level 6+ green; Pint enforced; `composer audit`; GitHub Actions matrix (PHP 8.3/8.4 × MySQL 8.0/8.4 services).
- **Golden fixture site** doubles as the demo environment (`DEMO_MODE=true` seeds a completed scan of `demo-site.test` so reviewers see a full UI instantly, incl. white-label report).

---
## 15. DevOps, Configuration & Deliverables

**`.env.example` (must ship):**
```
APP_NAME=WebOpti APP_URL={{APP_URL}} APP_KEY=
DB_CONNECTION=mysql DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE={{DB_NAME}} DB_USERNAME= DB_PASSWORD=
QUEUE_CONNECTION=database   # or redis + horizon in prod
SESSION_DRIVER=database CACHE_STORE=database
REVERB_APP_ID=webopti REVERB_APP_KEY= REVERB_APP_SECRET= REVERB_HOST=… REVERB_PORT=8080 REVERB_SCHEME=https
NODE_LIGHTHOUSE_URL=http://localhost:8050   # sidecar
PSI_API_KEY={{PSI_API_KEY}}                 # optional
CRUX_API_KEY={{CRUX_API_KEY}}               # optional
OPENAI_API_KEY={{AI_PROVIDER_API_KEY}}      # or ANTHROPIC_API_KEY / GEMINI_API_KEY — AI Fix Engine optional
AI_PROVIDER=openai  AI_MODEL=gpt-…  AI_MAX_TOKENS=1200
MAIL_MAILER=smtp MAIL_FROM_ADDRESS={{MAIL_FROM}} …
FEATURE_BILLING=false STRIPE_KEY= STRIPE_SECRET= STRIPE_WEBHOOK_SECRET=
SNAPSHOT_RETENTION_DAYS=30  SCAN_MAX_PAGES_HARD=100000  CRAWL_DEFAULT_CONCURRENCY=4
```

**Repo layout:**
```
webopti/
├─ app/ {Console, Http, Jobs, Models, Services/{Crawling,Rules,Lighthouse,Scoring,Reports,AiFix,Monitoring}, Support}
├─ database/{migrations, seeders [RuleSeeder 220+ rules, PlanSeeder, DemoSeeder], factories}
├─ resources/{js [Inertia Vue pages + components], views/reports, ai-prompts/*.md}
├─ routes/{web.php, api.php, console.php, channels.php}
├─ services/lighthouse-runner/ {src/server.js, src/audit.js (lighthouse+axe+screenshot), Dockerfile, package.json}
├─ tests/ {Feature, Unit, Fixtures, fixture-site/ (intentionally broken demo)}
├─ docker/ {nginx.conf, supervisord.conf, php8.3-fpm.ini}
├─ docs/ {webopti-comprehensive-prompt.md, openapi.yaml, DECISIONS.md, DEPLOYMENT.md, RULE_CATALOG.md}
├─ docker-compose.yml  .env.example  README.md  CONTRIBUTING.md
```

**Definition of Done (verify one by one):**
1. `docker compose up` → migrated MySQL 8, seeded demo scan visible at login (demo@webopti.test / password), Reverb progress works.
2. Add a real verified site or the fixture site → crawl discovers every page; counts match sitemap+link-graph expectation.
3. Each of the 220+ rules visibly fires on fixture site (its "rule coverage" admin page lists rule → fixture → observed result).
4. Lighthouse (mobile & desktop) runs via sidecar with **no API keys**; PSI driver swaps via `.env` only.
5. Optimization Pack ZIP downloads for a scan: contains README, snippets, patched sitemap.xml, robots.txt, header configs, schema JSON-LD, meta rewrite CSV.
6. Reports: PDF (executive + technical), CSV, XLSX, JSON all download; white-label branding applied when configured.
7. Scheduled scan runs (scheduler container); deliberate score regression → email/Slack alert fires (tested with fixture).
8. Cross-team isolation test green; SSRF test green; verification flow (DNS/HTML/meta) green; badge SVG renders.
9. CI green: Pint, Larastan L6, Pest ≥ 80% coverage overall (rules 100%), build frontend, fixture E2E.
10. README: 10-minute local setup, env docs, architecture diagram, screenshots, API examples (curl), badges.


---
## 16. Phased Delivery Plan & Acceptance Gates

**Phase 0 — Scaffolding (2–4 days):** repo, Laravel 13 + starter kit + Inertia/Vue, MySQL migrations, Sail/docker, CI skeleton, auth + teams + passkeys/2FA, base layout + dark mode, health checks. *Gate:* CI green, login + create team works.
**Phase 1 — MVP Audit Loop (1–2 weeks):** site add + verification (meta tag only), crawler Tier-1 (robots/sitemap/links, normalization, frontier, budget), 8 rule packs for **HTML-only** checks (no Lighthouse yet), issues list, page detail, HTML report, seed/demo. *Gate:* fixture-site E2E passes; 60+ rules firing; scan of 200-page fixture < 3 min.
**Phase 2 — Performance + Deep Crawl (1–2 weeks):** Node sidecar Lighthouse+axe integration (mobile/desktop), PSI driver, JS-suspect second-pass rendering, resource waterfall, scoring/composite/grades, issue fingerprinting + dedupe, trends snapshots. *Gate:* CWV + axe results on fixture; score matches hand-verified rubric ±2 pts.
**Phase 3 — Optimization Engine (1–2 weeks):** fix library wired for every rule (multi-stack snippets), Optimization Pack ZIP, meta/schema/header/image/redirect generators, AI Fix Engine (Laravel AI SDK, guardrails + budgets), Quick Wins ROI view. *Gate:* pack contents valid (schema validates, headers parse, sitemap.xml passes Google's sitemap parser rules).
**Phase 4 — SaaS Readiness (1–2 weeks):** scheduling + regression alerts (email/Slack/webhook), scan comparison, white-label PDF/XLSX/CSV exports, public API (JSON:API + Sanctum + OpenAPI), badge SVG, plans/quotas/Cashier (behind flag), retention pruning, GSC/GA4 import (traffic-weighted priorities), hardening (SSRF, rate limits, audit log), docs + demo. *Gate:* full DoD checklist in §15 passes.

---
## 17. Edge Cases & Failure Modes (must handle, must test)

- Infinite calendar/faceted URLs → depth+pattern traps + per-pattern cap + `nofollow` awareness.
- Canonical→redirect→200: resolve chain fully; report final.
- Login-required sections: skip gracefully or use per-site basic-auth config; never crawl the target's own auth endpoints with creds it wasn't given.
- 5xx on homepage mid-scan → scan continues, pages flagged; circuit breaker pauses after N consecutive host failures.
- Huge pages (> 5 MB) → truncate parse, record as `oversize`, still score other categories.
- Non-HTML (PDF/zip/img) → resource-audited, not page-audited; never stored beyond headers + size.
- Charsets & encodings (windows-1251, Shift_JIS) → decode per `Content-Type` charset / `<meta>` sniff; mojibake detection (replacement-char ratio).
- Very slow hosts (> 30 s TTFB) → timeout, record `timeout` status, count in failure budget; report lists them.
- Broken sitemap gzip → fall back to plain XML; fall back to link crawl; warn user.
- Self-signed/staging TLS → allow per-site `verify_tls=false` with loud warning + verification requirement.
- Redirect loops cross-host, `Location: javascript:` (never follow), scheme-relative `//host/path` handling.
- Duplicate content at scale → simhash bucketing O(n log n) with sorted 64-bit keys; exact sha set in Redis/DB.
- Time-of-check vs time-of-use on SSRF re-resolution; DNS rebinding resistance (pin connect IP or re-resolve+recheck per hop).
- Concurrency bug class: two workers commit same page → `UNIQUE(scan_id, url_hash)` + `INSERT IGNORE` makes it a non-event; assert in test.
- Unicode domains (IDN) → normalize punycode; emoji in URLs → percent-encode, don't crash.
- Lighthouse flap: run `samples` (default 1, option 3) and store median; always show variance (min–max) in UI.

---
## 18. "Optimized to the Fullest" — Coverage Checklist (the bar for completeness)

For every page of the site, after a WebOpti scan you must know:

☐ Status code, final URL, redirect chain, timing, bytes, content-type
☐ Indexability verdict + canonical resolution + robots/meta/X-Robots evidence
☐ Title/description/H1 quality + sitewide duplicates
☐ Heading hierarchy, lang, charset, viewport, doctype
☐ Images: count, bytes, formats, alt, dimensions, lazy, responsive, LCP-image priority
☐ Links: internal/external counts, anchors, broken links, depth, inbound count (orphans)
☐ CWV + full Lighthouse (mobile/desktop): LCP/CLS/TBT/FCP/SI/TTFB + all opportunities & diagnostics + screenshot
☐ axe-core WCAG findings + A11y category score
☐ Security posture: HTTPS, TLS version/cert expiry/SAN, mixed content, all 6 core headers + cookies flags + disclosure headers (+ SPF/DMARC optional)
☐ Content: word count, readability, duplication, stuffing, cannibalization
☐ Structured data: presence, parse validity, required props per detected type, OG/Twitter cards
☐ Mobile: viewport, targets, font size, overflow, Lighthouse mobile score
☐ Site level: sitemap coverage, robots.txt health, orphan/dead-end pages, duplicate clusters, crawl-depth distribution, CWV p75 (field data if available), trend vs previous scan
☐ And for every finding: a fix — explanation + code snippet (stack-appropriate) + effort + impact — plus one-click **Optimization Pack** containing everything apply-ready.

If any box is missing, the build is incomplete.

---
## 19. Questions the Builder Must Answer Before Writing Code (and my recommended defaults)

1. Hosting model? → **Self-hosted friendly monolith; SaaS-ready** (teams, plans) behind `FEATURE_BILLING` flag, default off for self-host.
2. Queue infra? → **Database driver default**; document Redis/Horizon switch for >10 concurrent scans.
3. PDF engine? → **DomPDF default** (zero external deps), Browsershot optional for pixel-perfect.
4. Lighthouse cost? → Local sidecar default (free, unlimited-ish); PSI API optional with quota UI.
5. Multi-locale app UI? → English only at launch; structure for i18n (`lang/` files, no hard-coded strings).
6. AI default? → `AI_PROVIDER=none` unless keys set; rules-based fixes always 100% functional offline.
7. Demo data? → `DemoSeeder` ships a completed scan of the fixture site (see §14) — instant gratification after install.
8. License? → Your choice; keep `LICENSE` (repo already has one) consistent with any bundled assets.

---
## 20. Research Sources (consulted 2026-11-28; verify before quoting in marketing)

- Laravel 13 release & features (PHP 8.3, AI SDK, Reverb DB driver, passkeys, JSON:API, Cache::touch, Mar 17 2026): https://cube.nl/en/knowledge-base/laravel-13 · https://thetechinfo.net/laravel/laravel-13-released-everything-you-need-to-know/ · https://impacttechlab.com/laravel-13-release/ · https://dev.to/acquaintsoft/laravel-13-whats-new-and-what-changed-mig
- PageSpeed Insights API: 25k/day, one URL/request, response structure, CrUX discontinuation → https://unlighthouse.dev/learn-lighthouse/pagespeed-insights-api · https://developers.google.com/speed/docs/insights/release_notes · https://www.debugbear.com/blog/pagespeed-insights-api · https://busyless.space/seo-apis/pagespeed-insights
- Unlighthouse (whole-site Lighthouse: sitemap/robots/crawl discovery, parallel Chrome workers, dashboard): https://unlighthouse.dev/guide/getting-started/how-it-works · https://unlighthouse.dev/learn-lighthouse/bulk-lighthouse-testing
- Screaming Frog feature set (300+ checks, JS rendering, crawl comparison): https://screamingfrog.co.uk/seo-spider/ · https://crawlraven.com/blog/screaming-frog-review
- GTmetrix / CWV thresholds & lab vs field: https://inetventures.com/seo-glossary/gtmetrix · https://seology.ai/blog/site-speed-tools-comparison · https://wplook.com/website-speed/
- Technical SEO audit checklists 2026 (robots, sitemap, canonical, hreflang, orphan, one-H1, 50–60 title, 150–160 desc, 2+ internal links, thin < 300 words): https://joshwillett.com/blog/technical-seo-audit-checklist/ · https://searchengineinfo.org/seo/technical-seo/technical-seo-audit-checklist-2026/ · https://www.seoninja.com/blog/seo/seo-audit-checklist/ · https://www.digitalmarketingagency.sg/blog/website-audit-checklist
- Security headers core six & grading: https://securityheaders.fyi/ · https://www.ssl.org/security-headers · https://datascale.de/en/resources/checks/headers/
- WCAG 2.2 / axe-core accessibility rule mapping: Deque axe-core (https://github.com/dequelabs/axe-core) — apply its rule IDs directly in the A11Y pack.

---
## 21. Assumptions & Scope Notes

- "Analyze any website" is fully supported for **authorized** targets (verification or homepage-only public snapshot otherwise) — see §5. This is a product requirement, not a limitation.
- "Optimize to the fullest" = **diagnose everything + deliver apply-ready fixes + track verification of fixes**. No tool can literally rewrite and redeploy an arbitrary third-party site; WebOpti delivers everything needed to close that gap, including for Laravel-based targets (generated Blade/config snippets) and static/headless targets (headers files, sitemap/robots).
- MySQL 8 is used for all persistence incl. queues (default) and broadcasting (Reverb DB driver) — zero Redis/Elasticsearch required at launch; both are documented upgrade paths.
- Field-data (CrUX) and GSC/GA4 enrichments degrade gracefully when unavailable — the app is fully useful with `PSI_API_KEY`, `CRUX_API_KEY`, AI keys all empty.
- Math checks: Lighthouse perf weights (TBT .30/LCP .25/CLS .25/FCP .10/SI .10), CWV buckets, title/description lengths, HSTS ≥ 1 year, "one H1," "noindex+sitemap = contradiction," `UNIQUE(scan_id,url_hash)` — all intentional; don't "fix" them without updating this spec and the seeders.

---
### Final instruction to the AI/human builder
Implement this specification end-to-end, in the phased order of §16, satisfying the Definition of Done (§15) and the Coverage Checklist (§18). Where reality disagrees with this document (a changed API, a deprecation, a version bump), choose the **current (Nov 2026)** reality, implement it, and record the deviation + rationale in `docs/DECISIONS.md`. Ship quality, not surface area: every rule must genuinely fire on the fixture site, every fix must be copy-paste applicable, every claim in the UI must be traceable to measured data.

**Now build WebOpti.**
