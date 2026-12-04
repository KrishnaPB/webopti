// WebOpti — zero-dependency HTTP server (Node 22): dashboard, REST API, SSE, demo site.
// Production target: Laravel 13 + MySQL 8 (see docs/DEPLOY_MYSQL.md). This runtime mirrors it.
import http from 'node:http';
import {registerBundledDemo} from './audit/network.mjs';
import { readFile, copyFile } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, run, initSchema, nowIso, dialect } from './db.mjs';
import { startScan, subscribeScan, parseSiteConfig } from './scan.mjs';
import { buildReportHtml, buildOptimizationPack } from './report.mjs';
import { normalizeUrl } from './util.mjs';
import { seedRules } from './rules-seed.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(__dirname);
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const APP_ORIGIN = process.env.WEBOPTI_ORIGIN || `http://127.0.0.1:${PORT}`;
const ALLOW_PRIVATE = process.env.WEBOPTI_ALLOW_PRIVATE === '1';
const SEED_DEMO = process.env.SEED_DEMO !== 'false';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const STRICT_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'self'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const DEMO_HEADERS = { 'Server': 'Apache/2.4.41 (Ubuntu)' }; // deliberately lax for the demo site

const sendJson = (res, code, obj, extra = {}) => { const body = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...STRICT_HEADERS, ...extra }); res.end(body); };
const sendText = (res, code, text, type = 'text/plain; charset=utf-8', extra = {}) => { res.writeHead(code, { 'Content-Type': type, ...STRICT_HEADERS, ...extra }); res.end(text); };
async function readJsonBody(req, limit = 256 * 1024) { let size = 0; const chunks = []; for await (const c of req) { size += c.length; if (size > limit) throw new Error('body too large'); chunks.push(c); } if (!chunks.length) return {}; return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
const safeJoin = (base, rel) => { const p = normalize(join(base, rel)); if (!p.startsWith(normalize(base))) return null; return p; };

// ---------- API handlers ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api','v1',...]
  const m = (i) => decodeURIComponent(parts[i] || '');
  const J = (code, obj, headers) => sendJson(res, code, obj, headers);

  if (parts[0] !== 'api') return false;

  // /api/v1/health
  if (parts.length === 3 && parts[2] === 'health') return J(200, { ok: true, dialect, time: nowIso() }), true;

  // /api/v1/rules — full catalog + implementation status
  if (parts.length === 3 && parts[2] === 'rules') {
    const rows = await query('SELECT id, category, name, severity, implemented FROM rules ORDER BY category, id');
    return J(200, { total: rows.length, implemented: rows.filter(r => r.implemented).length, rules: rows }), true;
  }

  // /api/v1/sites
  if (parts.length === 3 && parts[2] === 'sites' && req.method === 'GET') {
    const sites = await query('SELECT * FROM websites ORDER BY id');
    const enriched = [];
    for (const s of sites) {
      const ls = await query('SELECT id, status, score_composite, grade, pages_count, finished_at FROM scans WHERE website_id = ? ORDER BY id DESC LIMIT 1', [s.id]);
      enriched.push({ ...s, crawl_config: safeJson(s.crawl_config), latest_scan: ls[0] || null });
    }
    return J(200, { sites: enriched }), true;
  }
  if (parts.length === 3 && parts[2] === 'sites' && req.method === 'POST') {
    const body = await readJsonBody(req);
    let raw = String(body.url || '').trim();
    if (!raw) return J(422, { error: 'url is required' }), true;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
    let u; try { u = new URL(raw); } catch { return J(422, { error: 'invalid url' }), true; }
    if (!['http:', 'https:'].includes(u.protocol)) return J(422, { error: 'only http(s) URLs are allowed' }), true;
    if (!ALLOW_PRIVATE && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)/.test(u.hostname)) return J(403, { error: 'private network targets are blocked (set WEBOPTI_ALLOW_PRIVATE=1 to override)' }), true;
    const n = normalizeUrl(u.toString());
    const name = (body.name || u.hostname).slice(0, 200);
    const existing = await query('SELECT id FROM websites WHERE url_hash = ?', [n.hash]);
    if (existing.length) return J(200, { site_id: existing[0].id, existing: true }), true;
    const crawl = JSON.stringify({ maxPages: Number(body.maxPages || 500), maxDepth: Number(body.maxDepth || 10), concurrency: 4, includeSubdomains: false, respectRobots: true });
    const ins = await run('INSERT INTO websites (name, root_url, url_hash, crawl_config, status, badge_token) VALUES (?,?,?,?,?,?)', [name, n.normalized, n.hash, crawl, 'active', Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2)]);
    return J(201, { site_id: ins.lastInsertRowid, root_url: n.normalized }), true;
  }

  // /api/v1/sites/:id
  if (parts.length === 4 && parts[2] === 'sites' && req.method === 'GET') {
    const s = await query('SELECT * FROM websites WHERE id = ?', [Number(parts[3])]);
    if (!s.length) return J(404, { error: 'site not found' }), true;
    const ls = await query('SELECT * FROM scans WHERE website_id = ? ORDER BY id DESC LIMIT 1', [s[0].id]);
    const summary = ls.length ? await query('SELECT * FROM scan_summaries WHERE scan_id = ?', [ls[0].id]) : [];
    const sum = summary[0] ? { ...summary[0], issues_by_severity: safeJson(summary[0].issues_by_severity), category_scores: safeJson(summary[0].category_scores), top_fixes: safeJson(summary[0].top_fixes) } : null;
    return J(200, { site: { ...s[0], crawl_config: safeJson(s[0].crawl_config) }, latest_scan: ls[0] || null, summary: sum }), true;
  }

  // /api/v1/sites/:id/scans — start a scan
  if (parts.length === 5 && parts[2] === 'sites' && parts[4] === 'scans' && req.method === 'POST') {
    const body = await readJsonBody(req).catch(() => ({}));
    const { scanId } = await startScan(Number(parts[3]), { trigger: 'api', maxPages: body.maxPages });
    return J(202, { scan_id: scanId, scanId }), true;
  }

  const scanId = parts.length >= 4 && parts[2] === 'scans' ? Number(parts[3]) : null;

  // /api/v1/scans/:id/events — SSE
  if (scanId && parts.length === 5 && parts[4] === 'events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...STRICT_HEADERS });
    res.write('retry: 2000\n\n');
    const unsub = subscribeScan(scanId, (evt) => { res.write(`data: ${JSON.stringify(evt)}\n\n`); if (evt.type === 'completed' || evt.type === 'failed') { /* keep open for late subscribers */ } });
    req.on('close', unsub);
    const hb = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => clearInterval(hb));
    return true;
  }

  // /api/v1/scans/:id
  if (scanId && parts.length === 4 && req.method === 'GET') {
    const rows = await query('SELECT * FROM scans WHERE id = ?', [scanId]);
    if (!rows.length) return J(404, { error: 'scan not found' }), true;
    const s = rows[0]; s.summary_json = safeJson(s.summary_json);
    const counts = await query("SELECT severity, COUNT(*) c FROM issues WHERE scan_id = ? GROUP BY severity", [scanId]);
    return J(200, { scan: s, issue_counts: Object.fromEntries(counts.map(r => [r.severity, Number(r.c)])) }), true;
  }

  // /api/v1/scans/:id/pages
  if (scanId && parts.length === 5 && parts[4] === 'pages') {
    const u = new URL(req.url, 'http://x');
    const q = u.searchParams.get('q') || '', status = u.searchParams.get('status') || '';
    let sql = `SELECT id, url, path, depth, http_status, ttfb_ms, bytes, title, word_count, indexability, score_composite, fetched_at,
      (SELECT COUNT(*) FROM issues i WHERE i.page_id = pages.id) AS issue_count, (SELECT measurements FROM page_audits a WHERE a.page_id = pages.id) AS measurements
      FROM pages WHERE scan_id = ?`;
    const args = [scanId];
    if (q) { sql += ' AND (url LIKE ? OR title LIKE ?)'; args.push(`%${q}%`, `%${q}%`); }
    if (status) { sql += ' AND http_status = ?'; args.push(Number(status)); }
    sql += ' ORDER BY depth, url LIMIT 500';
    return J(200, { pages: (await query(sql, args)).map(p=>({...p,measurements:safeJson(p.measurements)})) }), true;
  }

  // /api/v1/scans/:id/issues  + PATCH /api/v1/scans/:id/issues/:issueId
  if (scanId && parts.length >= 5 && parts[4] === 'issues') {
    if (parts.length === 5 && req.method === 'GET') {
      const u = new URL(req.url, 'http://x');
      const sev = u.searchParams.get('severity') || '', cat = u.searchParams.get('category') || '', q = u.searchParams.get('q') || '', status = u.searchParams.get('status') || '';
      let sql = `SELECT i.*, p.url AS page_url FROM issues i LEFT JOIN pages p ON p.id = i.page_id WHERE i.scan_id = ?`;
      const args = [scanId];
      if (sev) { sql += ' AND i.severity = ?'; args.push(sev); }
      if (cat) { sql += ' AND i.category = ?'; args.push(cat); }
      if (status) { sql += ' AND i.status = ?'; args.push(status); }
      if (q) { sql += ' AND (i.title LIKE ? OR i.rule_id LIKE ? OR p.url LIKE ?)'; args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      sql += " ORDER BY CASE i.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, i.category, i.rule_id LIMIT 1000";
      const rows = await query(sql, args);
      for (const r of rows) r.detail = safeJson(r.detail);
      return J(200, { issues: rows }), true;
    }
    if (parts.length === 6 && req.method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!['open', 'in_progress', 'ignored', 'wontfix', 'fixed'].includes(body.status)) return J(422, { error: 'invalid status' }), true;
      await run('UPDATE issues SET status = ? WHERE id = ? AND scan_id = ?', [body.status, Number(parts[5]), scanId]);
      return J(200, { ok: true }), true;
    }
    if (parts.length === 6 && req.method === 'GET') {
      const rows = await query('SELECT i.*, p.url AS page_url, p.title AS page_title, p.http_status FROM issues i LEFT JOIN pages p ON p.id = i.page_id WHERE i.id = ? AND i.scan_id = ?', [Number(parts[5]), scanId]);
      if (!rows.length) return J(404, { error: 'issue not found' }), true;
      const it = rows[0]; it.detail = safeJson(it.detail);
      const rec = await query('SELECT * FROM recommendations WHERE issue_id = ?', [it.id]);
      it.recommendation = rec[0] ? { ...rec[0], snippets: safeJson(rec[0].snippets_json) } : null;
      return J(200, { issue: it }), true;
    }
  }

  // /api/v1/scans/:id/report.csv | report.json
  if (scanId && parts.length === 5 && /^report\.(csv|json)$/.test(parts[4])) {
    const fmt = parts[4].split('.')[1];
    const issues = await query('SELECT i.*, p.url AS page_url FROM issues i LEFT JOIN pages p ON p.id = i.page_id WHERE i.scan_id = ? ORDER BY i.severity, i.category', [scanId]);
    if (fmt === 'json') return J(200, { scan_id:scanId, issues, pages:await pageMeasurements(scanId), generated_at: nowIso() }, { 'Content-Disposition': `attachment; filename="webopti-scan-${scanId}.json"` }), true;
    const csv = ['rule_id,severity,category,title,page_url,status'].concat(issues.map(i => [i.rule_id, i.severity, i.category, csvEsc(i.title), csvEsc(i.page_url || 'site-wide'), i.status].join(','))).join('\n');
    return sendText(res, 200, csv, 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="webopti-scan-${scanId}.csv"` }), true;
  }

  // /api/v1/scans/:id/optimization-pack.zip
  if (scanId && parts.length === 5 && parts[4] === 'optimization-pack.zip') {
    const scanRows = await query('SELECT * FROM scans WHERE id = ?', [scanId]); if (!scanRows.length) return J(404, { error: 'scan not found' }), true;
    const scan = scanRows[0];
    const siteRows = await query('SELECT * FROM websites WHERE id = ?', [scan.website_id]); const site = siteRows[0];
    const issues = await query('SELECT i.*, p.url AS page_url FROM issues i LEFT JOIN pages p ON p.id = i.page_id WHERE i.scan_id = ?', [scanId]);
    const pages = await query('SELECT * FROM pages WHERE scan_id = ?', [scanId]);
    const recs = await query('SELECT r.* FROM recommendations r JOIN issues i ON i.id = r.issue_id WHERE i.scan_id = ?', [scanId]);
    const recsByIssue = new Map(recs.map(r => [r.issue_id, r]));
    const zip = buildOptimizationPack({ site, scan, issues, recsByIssue, pages, measurements:await pageMeasurements(scanId) });
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="webopti-optimization-pack-${scanId}.zip"`, 'Content-Length': zip.length, ...STRICT_HEADERS });
    return res.end(zip), true;
  }

  return false;
}
const safeJson = (s, raw = false) => { try { return JSON.parse(s); } catch { return raw ? null : s; } };
async function pageMeasurements(id) {
  const rows=await query('SELECT p.url, a.measurements FROM pages p LEFT JOIN page_audits a ON a.page_id=p.id WHERE p.scan_id=? ORDER BY p.id',[id]);
  return rows.map(p=>({...p,measurements:safeJson(p.measurements)}));
}
const csvEsc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;

// ---------- demo helpers ----------
function demoRobots(origin) { return `User-agent: *\nAllow: /\nDisallow: /private/\nSitemap: ${origin}/sitemap.xml\n`; }
function demoSitemap(origin) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = ['/demo-site/index.html', '/demo-site/thin.html', '/demo-site/dup1.html', '/demo-site/dup2.html', '/demo-site/services.html', '/demo-site/target.html'];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${origin}${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`;
}

async function seedDemo() {
  const list = await query('SELECT id FROM websites WHERE root_url = ?', [`${APP_ORIGIN}/demo-site/`]);
  if (list.length) {
    const scans = await query('SELECT COUNT(*) AS c FROM scans WHERE website_id = ?', [list[0].id]);
    if (Number(scans[0].c) > 0) return console.log('[seed] demo site already scanned — skipping');
    await startScan(list[0].id, { trigger: 'cli' });
    return console.log('[seed] re-running demo scan…');
  }
  const crawl = JSON.stringify({ maxPages: 50, maxDepth: 4, concurrency: 2, respectRobots: true });
  const ins = await run('INSERT INTO websites (name, root_url, url_hash, crawl_config, status, badge_token) VALUES (?,?,?,?,?,?)',
    ['Acme Widgets (bundled demo)', `${APP_ORIGIN}/demo-site/`, (await import('node:crypto')).createHash('sha256').update(`${APP_ORIGIN}/demo-site/`).digest('hex'), crawl, 'active', 'demo-badge-token']);
  console.log('[seed] created demo website id', ins.lastInsertRowid, '— starting scan in ~1s');
  setTimeout(() => startScan(ins.lastInsertRowid, { trigger: 'cli' }).catch(e => console.error('[seed] scan failed', e)), 800);
}

// ---------- server ----------
async function handler(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;

    // API
    if (url.pathname.startsWith('/api/')) { const handled = await api(req, res, url); if (handled) return; return sendJson(res, 404, { error: 'not found' }); }

    // dynamic SEO files for the demo fixture site
    if (url.pathname === '/robots.txt') return sendText(res, 200, demoRobots(origin), 'text/plain; charset=utf-8');
    if (url.pathname === '/sitemap.xml') return sendText(res, 200, demoSitemap(origin), 'application/xml; charset=utf-8');

    // demo fixture site — deliberately lax headers so the analyzer has real findings
    if (url.pathname.startsWith('/demo-site/')) {
      let rel = url.pathname.replace(/^\/demo-site\//, '');
      if (rel === '' || rel.endsWith('/')) rel += 'index.html'; // directory index
      if (rel === 'redirect') { res.writeHead(301, { Location: '/demo-site/target.html', ...DEMO_HEADERS }); return res.end(); }
      if (rel === 'broken.html') { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...DEMO_HEADERS }); return res.end('<!DOCTYPE html><html><head><title>Not Found</title></head><body><h1>Not Found</h1><p>The requested resource is not here.</p></body></html>'); }
      const file = safeJoin(join(ROOT, 'public', 'demo-site'), rel);
      if (!file || !existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...DEMO_HEADERS }); return res.end('<h1>404</h1>'); }
      const ext = extname(file).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', ...DEMO_HEADERS };
      if (rel === 'services.html') headers['Set-Cookie'] = 'session=DEMO_INSECURE_COOKIE; Path=/'; // no Secure/HttpOnly/SameSite — intentionally
      res.writeHead(200, headers);
      return res.end(await readFile(file));
    }

    // printable report
    const reportMatch = url.pathname.match(/^\/scan\/(\d+)\/report$/);
    if (reportMatch) {
      const scanId = Number(reportMatch[1]);
      const scanRows = await query('SELECT * FROM scans WHERE id = ?', [scanId]); if (!scanRows.length) return sendText(res, 404, 'scan not found');
      const scan = scanRows[0];
      const site = (await query('SELECT * FROM websites WHERE id = ?', [scan.website_id]))[0];
      const issues = await query('SELECT i.*, p.url AS page_url FROM issues i LEFT JOIN pages p ON p.id = i.page_id WHERE i.scan_id = ? ORDER BY CASE i.severity WHEN \'critical\' THEN 0 WHEN \'warning\' THEN 1 ELSE 2 END', [scanId]);
      const pages = await query('SELECT url, http_status, score_composite, ttfb_ms, bytes, word_count FROM pages WHERE scan_id = ? ORDER BY score_composite ASC', [scanId]);
      return sendText(res, 200, buildReportHtml({ site, scan, issues, pages, summary: null, recsByIssue: new Map() }), 'text/html; charset=utf-8');
    }

    // static (dashboard + assets + vendor echarts)
    if (url.pathname === '/favicon.ico') return sendText(res, 404, '');
    let rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = safeJoin(join(ROOT, 'public'), rel);
    if (!file || !existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain', ...STRICT_HEADERS }); return res.end('Not found'); }
    const ext = extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300', ...STRICT_HEADERS });
    return res.end(await readFile(file));
  } catch (e) {
    console.error('[http] error', e);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal error', message: String(e.message || e) });
    else res.end();
  }
}

await initSchema();
await seedRules();
// vendor echarts for the preview browser (no CDN)
try { await copyFile(join(ROOT, 'node_modules', 'echarts', 'dist', 'echarts.min.js'), join(ROOT, 'public', 'vendor', 'echarts.min.js')); } catch (e) { console.warn('[vendor] echarts copy skipped:', e.message); }

const server = http.createServer(handler);
server.listen(PORT, HOST, () => {
  console.log(`WebOpti listening on http://${HOST}:${PORT}  (dialect=${dialect}, origin=${APP_ORIGIN})`);
  if (SEED_DEMO) registerBundledDemo(APP_ORIGIN);
  if (SEED_DEMO) seedDemo().catch(e => console.error('[seed] failed', e));
});
