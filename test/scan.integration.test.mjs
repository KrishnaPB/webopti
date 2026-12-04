// End-to-end: crawl a fixture site on an ephemeral port against an isolated in-memory DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

process.env.DB_SQLITE_PATH = ':memory:';
process.env.WEBOPTI_ALLOW_PRIVATE = '1';

const LONG_TEXT = 'Widget maintenance contracts keep your fleet online with guaranteed response times. '.repeat(6).trim();

const FIXTURE = {
  '/': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home - Fixture Co</title>
<meta name="description" content="Fixture Co builds reliable widget maintenance contracts for industrial fleets across Karnataka.">
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><h1>Fixture Co Widgets</h1><p>${LONG_TEXT}</p>
<a href="/about">About</a> <a href="/gone">Broken link</a> <a href="/offlimits">Disallowed</a> <a href="/loop">Loop</a></body></html>`,
  '/about': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>About - Fixture Co</title>
<meta name="description" content="About the Fixture Co maintenance team, our service level agreements and our spare-parts pipeline.">
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><h1>About Fixture Co</h1><p>${LONG_TEXT}</p><a href="/">Home</a></body></html>`,
  '/gone': `<!doctype html><html><head><title>404</title></head><body>missing</body></html>`,
};

function serve(hits) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    hits.add(u.pathname);
    if (u.pathname === '/robots.txt') { res.writeHead(200, {'Content-Type':'text/plain'}); res.end('User-agent: WebOptiBot\nDisallow: /offlimits'); return; }
    if (u.pathname === '/loop') { res.writeHead(302, {Location:'/loop'}); res.end(); return; }
    if (u.pathname === '/gone') { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end(FIXTURE['/gone']); return; }
    const body = FIXTURE[u.pathname];
    if (body) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); }
    else { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('nope'); }
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

test('full crawl of fixture site completes and attributes issues to pages', { timeout: 30000 }, async () => {
  const { initSchema, query, run } = await import('../server/db.mjs');
  const { startScan, subscribeScan } = await import('../server/scan.mjs');
  await initSchema();

  const hits = new Set();
  const srv = await serve(hits);
  const { port } = srv.address();
  const root = `http://127.0.0.1:${port}/`;

  const ins = await run('INSERT INTO websites (name, root_url, url_hash, crawl_config, status) VALUES (?,?,?,?,?)',
    ['Fixture Co', root, randomBytes(16).toString('hex'), JSON.stringify({ maxPages: 20, maxDepth: 3, concurrency: 2 }), 'active']);
  const siteId = ins.lastInsertRowid;

  const { scanId } = await startScan(siteId, { trigger: 'test', maxPages: 20 });
  const terminal = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('scan timed out')), 25000);
    subscribeScan(scanId, (evt) => {
      if (evt.type === 'completed' || evt.type === 'failed') { clearTimeout(t); resolve(evt); }
    });
  });
  srv.close();

  assert.equal(terminal.type, 'completed', 'scan should complete');

  const scans = await query('SELECT * FROM scans WHERE id = ?', [scanId]);
  const scan = scans[0];
  assert.equal(scan.status, 'completed');
  assert.ok(scan.score_composite >= 0 && scan.score_composite <= 100);
  assert.ok(['A', 'B', 'C', 'D', 'F'].includes(scan.grade));
  assert.equal(scan.pages_failed, 0, JSON.stringify(scan));
  assert.ok(scan.pages_ok >= 3, 'expected /, /about, /gone to be fetched');

  const pages = await query('SELECT * FROM pages WHERE scan_id = ? ORDER BY url', [scanId]);
  const gone = pages.find(p => p.url.endsWith('/gone'));
  assert.ok(gone, 'expected /gone row');
  assert.equal(gone.http_status, 404);

  const issues = await query('SELECT * FROM issues WHERE scan_id = ?', [scanId]);
  assert.equal(pages.find(p=>p.url.endsWith('/loop'))?.http_status,302);
  assert(issues.some(i=>i.rule_id==='TECH-005' && i.page_id===pages.find(p=>p.url.endsWith('/loop')).id));
  assert.ok(!hits.has('/offlimits'));
  assert.ok(issues.some(i=>i.rule_id==='TECH-015'));
  assert.ok(issues.length > 0, 'expected findings');
  const tech002 = issues.filter(i => i.rule_id === 'TECH-002');
  assert.ok(tech002.length >= 1, '404 page must produce TECH-002');
  assert.ok(tech002.every(i => i.page_id != null), 'TECH-002 must be page-attributed');
  assert.ok(issues.every(i => i.fingerprint && i.fingerprint.length === 40), 'fingerprints required');

  const summary = JSON.parse(scan.summary_json);
  assert.ok(summary.sevCount.critical >= 1, 'a 404 page is a critical finding');
  assert.ok(Array.isArray(summary.topFixes) && summary.topFixes.length > 0);
});
