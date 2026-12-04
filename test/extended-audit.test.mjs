import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { auditPage } from '../server/audit/page.mjs';
import { auditSite } from '../server/audit/site.mjs';
import { discover } from '../server/audit/discovery.mjs';
import { fromCrux, fromLighthouse } from '../server/audit/providers.mjs';
import { addressFor } from '../server/audit/network.mjs';
import { CATALOG } from '../server/analyse/catalog.mjs';
const records = new Map(CATALOG.map((r) => [r[0], r]));
function has(result, ids) {
  const index = new Set(result.findings.map((f) => f.ruleId));
  for (const id of ids.split(' ')) assert(index.has(id), `${id} missing: ${[...index]}`);
  for (const f of result.findings) {
    assert(records.get(f.ruleId)?.[7]);
    assert(f.detail.source);
  }
}
const root = 'https://example.test/';
const offline = { status: 'not measured' };
const base = {
  url: root,
  status: 200,
  html: '<html lang="en"><title>Page</title><main>Hi</main></html>',
  headers: { etag: '123', 'content-security-policy': 'upgrade-insecure-requests' },
};
const assets = { status: 'fixture', css: [], scripts: [], fonts: [], maps: [], external: [], assets: [] };
const noLab = () => ({ lab: null, field: null, labStatus: 'no data', fieldStatus: 'no data' });
const none = { providers: noLab, layout: () => offline, resources: () => assets };
test('HTML, declared assets and site config produce attributed evidence (no machine probing)', async () => {
  const html = `<!doctype html><html lang="ar"><head><title>Sample</title><link rel="stylesheet" href="app.css"><script type="application/ld+json">{"@type":"Article","headline":123,"datePublished":"2019-10-10"}</script></head>
  <body><h2 role="presentation">X</h2><article><p>${'word '.repeat(151)}</p></article><a href="/a">a</a><a href="/A/">A</a><a href="https://www.example.test/a">www</a>
  <img src="image.png" onerror="report()"><input aria-invalid="true"><script src="app.js"></script></body></html>`;
  const data = await auditPage(
    {
      ...base,
      url: root + '123?page=2&sort=name',
      depth: 8,
      headers: {},
      httpVersion: '1.1',
      html,
      config: { focusKeyword: 'machinery', pwa: true },
    },
    {
      ...none,
      resources: () => ({
        ...assets,
        css: [
          {
            url: root + 'app.css',
            text: '@font-face{font-family:A;src:url(a.woff)}\n' + '.a { color: red; }\n'.repeat(1500),
          },
        ],
        scripts: [{ url: root + 'app.js', text: '\n    foo();'.repeat(300) }],
        assets: [{ headers: {} }],
        fonts: [{ bytes: 120000 }],
        maps: ['/app.js.map'],
        external: [{ host: 'other.test', status: 410 }],
        og: 404,
        nestedImport: true,
      }),
    },
  );
  has(
    data,
    'TECH-034 TECH-035 TECH-038 TECH-040 TECH-030 ONPAGE-016 ONPAGE-019 ONPAGE-029 ONPAGE-033 ONPAGE-034 PERF-014 PERF-018 PERF-019 PERF-023 PERF-026 PERF-027 PERF-028 PERF-035 PERF-037 A11Y-015 BP-006 BP-007 BP-008 BP-014 CONTENT-005 CONTENT-009 CONTENT-014',
  );
  const http = await auditPage(
    {
      ...base,
      url: 'http://example.test/',
      html: '<title>Index of /</title><h1>Index of /</h1><link rel="canonical" href="/a"><input type="password">',
      headers: { link: '</b>; rel="canonical"' },
    },
    none,
  );
  has(http, 'TECH-046 SEC-022 SEC-023');
});
test('spelling uses the declared language dictionary; unsupported languages are skipped', async (t) => {
  const previous = process.env.WEBOPTI_SPELLCHECK;
  t.after(() =>
    previous == null ? delete process.env.WEBOPTI_SPELLCHECK : (process.env.WEBOPTI_SPELLCHECK = previous),
  );
  process.env.WEBOPTI_SPELLCHECK = '1';
  const bad = await auditPage(
    { ...base, html: '<html lang="en"><p>There is a mispelling here.</p></html>' },
    none,
  );
  has(bad, 'CONTENT-013');
  assert(
    !(await auditPage({ ...base, html: '<html lang="ja"><p>mispelling</p>' }, none)).findings.some(
      (f) => f.ruleId === 'CONTENT-013',
    ),
  );
});
test('site audit uses observed pages, sitemap-specific counts, alternates, and handshake evidence', async () => {
  const f = { indexable: true, lang: 'en', focus: 'widgets', desc: 'a'.repeat(121), hreflang: [] };
  const pages = [
    {
      id: 1,
      url: root,
      http_status: 200,
      facts: {
        ...f,
        canonical: root + 'canonical',
        hreflang: [
          { lang: 'fr', url: root + 'two' },
          { lang: 'de', url: root + 'dead' },
        ],
      },
    },
    { id: 2, url: root + 'two', http_status: 200, facts: f },
    { id: 3, url: root + 'dead', http_status: 301, final_url: 'https://other.test/', facts: null },
  ];
  const data = await auditSite({
    root,
    pages,
    blocked: [root + 'private'],
    discovery: {
      urls: [root, root + 'dead'],
      maps: [{ url: root + 'sitemap.xml', count: 50001, uniform: true }],
      complete: true,
    },
    network: {
      alternateStatus: 200,
      unknownStatus: 200,
      spf: false,
      dmarc: true,
      tls: {
        validTo: '2018-01-01',
        hostMismatch: true,
        stapled: false,
        protocol: 'TLSv1.1',
        alpn: 'http/1.1',
      },
    },
  });
  has(
    data,
    'TECH-006 TECH-012 TECH-015 TECH-016 TECH-017 TECH-022 TECH-023 TECH-024 TECH-025 TECH-039 TECH-041 TECH-043 TECH-044 TECH-045 TECH-047 ONPAGE-010 CONTENT-015 PERF-025 SEC-018 SEC-019 SEC-020 SEC-026 SEC-027',
  );
  assert.equal(data.findings.find((f) => f.ruleId === 'TECH-016').pageId, 2);
  const unknown = await auditSite({
    root,
    pages: [pages[0]],
    discovery: { urls: [], maps: [], complete: false },
    network: {},
    blocked: [],
  });
  assert.deepEqual(
    unknown.findings.map((f) => f.ruleId),
    ['TECH-023'],
  );
});
test('browser and provider predicates, inclusive good thresholds and missing evidence', async () => {
  const bad = await auditPage(base, {
    ...none,
    layout: () => ({
      status: 'measured',
      violations: [{ id: 'color-contrast' }, { id: 'aria-hidden-focus' }],
      animations: 1,
      reducedAnimations: 1,
      undersized: 2,
      smallCrowded: 2,
      bodyFontPx: 11,
      scrollWidth: 500,
      wide: 1,
      overlays: 1,
      hover: 'a:hover',
      smallInputs: 1,
    }),
    providers: () => ({
      lab: {
        source: 'Lighthouse fixture',
        device: 'mobile',
        consoleErrors: 1,
        lcpMs: 4200,
        speedIndexMs: 3500,
        unusedCssBytes: 100001,
        accessibility: 79,
        'best-practices': 79,
      },
      field: { source: 'CrUX fixture', lcpMs: 2600, inpMs: 80, cls: 0.08 },
    }),
  });
  has(
    bad,
    'A11Y-002 A11Y-012 A11Y-013 A11Y-018 A11Y-019 MOBILE-002 MOBILE-003 MOBILE-004 MOBILE-005 MOBILE-006 MOBILE-007 MOBILE-010 MOBILE-011 PERF-001 PERF-005 PERF-010 BP-003 BP-015',
  );
  assert.equal(bad.findings.find((f) => f.ruleId === 'PERF-001').severity, 'critical');
  assert.match(bad.findings.find((f) => f.ruleId === 'PERF-001').title, /Lighthouse lab: LCP 4200 ms/);
  const mid = await auditPage(base, {
    ...none,
    providers: () => ({ lab: { lcpMs: 3000, source: 'Lighthouse fixture', device: 'mobile' } }),
  });
  assert.equal(mid.findings.find((f) => f.ruleId === 'PERF-001').severity, 'warning');
  const good = await auditPage(base, {
    ...none,
    providers: () => ({
      lab: { accessibility: 80, 'best-practices': 80, speedIndexMs: 3400, unusedCssBytes: 100000 },
      field: { lcpMs: 2500, inpMs: 200, cls: 0.1 },
    }),
  });
  assert.deepEqual(good.findings, []);
  const unknown = await auditPage(base, none);
  assert.deepEqual(unknown.findings, []);
  assert.equal(unknown.measurements.lab, null);
  assert.equal(unknown.measurements.field, null);
});
test('provider contracts: URL-level PHONE p75 only, no origin fallback, no converting null to zero', () => {
  assert.equal(fromCrux({ key: { origin: root, formFactor: 'PHONE' }, metrics: {} }), null);
  assert.equal(fromCrux({ key: { url: root, formFactor: 'DESKTOP' }, metrics: {} }), null);
  const f = fromCrux({
    key: { url: root, formFactor: 'PHONE' },
    metrics: {
      cumulative_layout_shift: { percentiles: { p75: '0.00' } },
      interaction_to_next_paint: { percentiles: { p75: null } },
    },
  });
  assert.equal(f.cls, 0);
  assert.equal(f.inpMs, null);
  const l = fromLighthouse({
    audits: { 'total-blocking-time': { numericValue: 50 } },
    categories: { accessibility: { score: 0.8 } },
  });
  assert.equal(l.tbtMs, 50);
  assert.equal(l.accessibility, 80);
  assert.equal(l.lcpMs, null);
  assert(!('inpMs' in l));
  assert.equal(fromLighthouse({ runtimeError: {} }), null);
});
test('sitemap index traversal is bounded, same-origin and cycle-safe', async () => {
  const routes = {
    '/robots.txt': 'User-agent: *\nDisallow: /private/\nSitemap: https://third.test/map',
    '/sitemap.xml': `<sitemapindex><sitemap><loc>${root}sitemap.xml</loc></sitemap><sitemap><loc>${root}child</loc></sitemap></sitemapindex>`,
    '/child': `<urlset><url><loc>${root}a</loc><lastmod>2999-01-01</lastmod></url></urlset>`,
  };
  const visited = [];
  const info = await discover(root, async (url) => {
    assert.equal(new URL(url).hostname, 'example.test');
    visited.push(url);
    return { status: 200, body: Buffer.from(routes[new URL(url).pathname]) };
  });
  assert.deepEqual(info.urls, [root + 'a']);
  assert.equal(info.maps[0].future, '2999-01-01');
  assert.equal(visited.length, 3);
});
test('asset collector follows declared same-origin CSS imports, fonts and source maps, not guessed paths', async (t) => {
  const routes = {
    '/style.css': ['text/css', '@import url(child.css);@font-face{src:url(font.woff2)}'],
    '/child.css': ['text/css', '@import "nested.css";'],
    '/main.js': ['text/javascript', 'hello();\n//# sourceMappingURL=main.js.map'],
    '/main.js.map': ['application/json', '{}'],
    '/font.woff2': ['font/woff2', 'font'],
    '/og': ['text/plain', 'not found'],
  };
  const hits = [];
  const srv = createServer((q, r) => {
    hits.push(q.url);
    const a = routes[q.url];
    r.writeHead(q.url === '/og' ? 404 : 200, {
      'Content-Type': a[0],
      'Content-Length': Buffer.byteLength(a[1]),
    });
    r.end(a[1]);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const env = ['WEBOPTI_AUDIT_ORIGINS', 'WEBOPTI_ALLOW_PRIVATE'].map((k) => [k, process.env[k]]);
  t.after(() => {
    for (const [k, v] of env) v == null ? delete process.env[k] : (process.env[k] = v);
  });
  process.env.WEBOPTI_AUDIT_ORIGINS = new URL(url).origin;
  process.env.WEBOPTI_ALLOW_PRIVATE = '1';
  const { resources } = await import('../server/audit/resources.mjs');
  const html =
    '<link rel="stylesheet" href="style.css"><script src="main.js"></script><meta property="og:image" content="og">';
  const result = await auditPage({ ...base, url, html, withinBudget: true }, { ...none, resources });
  has(result, 'BP-007 PERF-018 PERF-027 ONPAGE-029');
  assert.deepEqual(new Set(hits), new Set(Object.keys(routes)));
});
test('auxiliary requests cannot reach private, credentialed or sensitive destinations', async () => {
  for (const u of [
    'http://127.0.0.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/',
    'file:///tmp/',
    'http://user@127.0.0.1/',
    'http://example.test/.env',
  ])
    await assert.rejects(() => addressFor(u));
});
test(
  'real Chromium + axe on a local snapshot (never page scripts)',
  { skip: !process.env.CHROME_BIN },
  async () => {
    const { layout } = await import('../server/audit/browser.mjs');
    const html =
      '<meta name="viewport" content="width=device-width"><style>body{color:#eee;background:white;font-size:10px}button{width:12px;height:12px;padding:0}</style><button>A</button><button>B</button><input style="font-size:11px"><div style="width:700px">Wide text</div><script>document.body.remove()</script>';
    const r = await layout(html, [], 'http://127.0.0.1/');
    assert.equal(r.status, 'measured');
    assert.equal(r.bodyFontPx, 10);
    assert(r.scrollWidth >= 700);
    assert(r.smallInputs > 0);
    assert(r.smallCrowded >= 2);
    assert(r.violations.some((v) => v.id === 'color-contrast'));
  },
);

test('robots failure defers the crawl; malformed XML is not a valid sitemap', async () => {
  await assert.rejects(() => discover(root, async () => ({ status: 503 })), /deferred/);
  const d = await discover(root, async (u) =>
    u.endsWith('robots.txt') ? { status: 404 } : { status: 200, body: Buffer.from('<urlset><url></urlset>') },
  );
  assert.deepEqual(d.maps, []);
});
