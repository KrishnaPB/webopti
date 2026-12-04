# Audit coverage and evidence

Both crawlers use `shared/rules.json` (211 stable IDs) and `shared/fixes.json` (183 fix types). `implemented` means an evaluator exists, **not** that it ran or passed on a particular URL. Results without supporting evidence do not incur penalties. HTTP/markup risk indicators are not Web Vitals. A published issue includes a recommendation even when the fix requires an editorial or infrastructure decision rather than a code snippet.

| Source | Examples | Conditions / limits |
|---|---|---|
| Fetched HTML, headers, crawl graph | Canonical/Link disagreement, `hreflang`, boilerplate descriptions, broken internal links, content age | An unvisited alternate is **not** called broken. URL membership uses discovered sitemaps; negative coverage needs a complete sample. An advertised sensitive filename is reported as a link for review, **never downloaded**. |
| Sampled resources | Fonts, caching, CSS imports, minification, declared source maps and OG images | First-party, bounded GET/HEAD sample. Cache headers and minification are indicators, not proof. No guessed filenames. |
| TLS / DNS | Certificate identity/expiry, negotiated TLS and ALPN, OCSP response; optional SPF and DMARC | Metadata from one handshake, not an exhaustive protocol scan. No application data sent over untrusted TLS. A DNS timeout is unknown, not a missing record. |
| Chromium + axe-core | Applicable WCAG A/AA checks (including contrast, form labels and hidden focus), motion, mobile geometry, horizontal overflow, input font sizes | 375 CSS px, script-free HTML snapshot with inline and sampled first-party CSS. Violations and rules needing manual review are recorded separately. No third-party network, target JavaScript, authentication or user interactions. Not a WCAG conformance certificate. |
| Lighthouse lab | LCP, CLS, FCP, Speed Index, TBT, long tasks, category scores and top estimated savings when available | Mobile Lighthouse JSON from a recent local report or PageSpeed Insights. TBT is a lab responsiveness indicator, **not INP**. When a measured metric exists it supersedes that rule's markup heuristic, even if it passes. |
| CrUX field | URL-level PHONE p75 LCP, INP, CLS and collection period | Separate opt-in API. No substitution of origin averages, desktop data, synthetic values or TBT. Sparse URLs and local demos usually have no field data. |
| Dictionaries / editorial signals | Spelling candidates, focus-keyword use, cannibalization | Optional Hunspell-compatible dictionaries for en/de/fr/es/pt/it. Suggestions require human review. Keywords are explicit, not inferred search demand. |

## Configure collection

Set these process variables (or use `laravel/.env` for the PHP app). Restart queue workers after changes. When using Laravel's config cache, export the worker variables in the process environment as well.

| Setting | Effect |
|---|---|
| `WEBOPTI_AUDIT_ORIGINS` | Comma-separated **exact** origins, including scheme and non-standard port, that the operator owns/has permission to audit. Enables full discovery and supplemental sampling there. Other public targets get a one-page snapshot. Do not configure untrusted origins. |
| `WEBOPTI_ALLOW_PRIVATE=1` | Local loopback demo/testing only; do not enable on a public installation. Crawler fetches refuse private network addresses by default. |
| `WEBOPTI_SAMPLE_PAGES` | Number of early crawl pages eligible for asset/layout/provider samples (default 3, maximum 50). This is separate from the HTML page budget. |
| `CHROME_BIN` | Path to Chrome/Chromium on the worker. Keep Chrome's sandbox enabled. `WEBOPTI_FIXTURE_BROWSER=1` is a **test-only** override for trusted loopback fixtures on CI. |
| `WEBOPTI_LHR_DIR` | Private directory outside the web root containing trusted mobile Lighthouse reports, named `sha256(exact URL).json`. Only matching requested URLs and reports less than 24 hours old are accepted. Local reports take priority over PSI. |
| `PSI_API_KEY`, `CRUX_API_KEY` | Independently enable Google's PSI v5 and CrUX APIs. On opted-in public HTTPS pages without a query string these providers receive the page URL. Keys stay in the worker. Provider errors and lack of field coverage are returned as statuses, not scores. |
| `WEBOPTI_EXTERNAL_LINKS=1` | Opt in to a small external HEAD sample (up to three declared links and the OG image); private addresses are refused. |
| `WEBOPTI_DNS=1`, `WEBOPTI_SPELLCHECK=1` | Enable mail-domain TXT checks / language-aware spelling candidates. |

Set `focusKeywords` (object keyed by URL path), `focusKeyword` (fallback), or `pwa: true` in a website's `crawl_config` JSON to enable those contextual checks. A page can also declare `<meta name="focus-keyword" content="…">`.

### Reproduce a real lab sample without a Google key

With the trusted bundled demo already served on loopback, install the root dev dependencies (`npm ci`) and run from the repository root:

```sh
export APP_URL=http://127.0.0.1:8080
export CHROME_BIN=/usr/bin/google-chrome  # or your Chromium executable
export WEBOPTI_AUDIT_ORIGINS="$APP_URL"
export WEBOPTI_LHR_DIR="$(mktemp -d)"
node tools/measure-demo.mjs
(cd laravel && php artisan webopti:demo)
```

For other owned sites, run Lighthouse in your own isolated browser environment and put its mobile LHR JSON under the matching hash in that directory, or configure PSI. The normal crawler does **not** execute remote page scripts to manufacture lab results. `tools/measure-demo.mjs` is intentionally restricted to the local fixture.

Open a page in the dashboard, or request `GET /api/v1/scans/{id}/pages`. `measurements` separates lab and field values, sampling status and missing sources. The JSON report includes this evidence; the Optimization Pack has `measurements.json` next to `issues.json`. A historical scan made before the evidence table existed returns `null`, not backfilled metrics.
