// WebOpti scan orchestrator — crawl → per-page rules → site rules → persist.
import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { normalizeUrl, sha256, wordCount } from './util.mjs';
import { fetchWithRedirects } from './analyse/fetch.mjs';
import { evaluatePage } from './analyse/rules-page.mjs';
import { evaluateSite, evaluateNoindexLinked } from './analyse/rules-site.mjs';
import { CATALOG, SEV_PENALTY, CATEGORY_WEIGHTS, gradeFor } from './analyse/catalog.mjs';
import { fixFor } from './analyse/fixes.mjs';
import { seedRules } from './rules-seed.mjs';
import { query, run, nowIso } from './db.mjs';

const RULES = new Map(CATALOG.map(r => [r[0], { id: r[0], category: r[1], name: r[2], severity: r[3], weight: r[4], effort: r[5], fixType: r[6], implemented: !!r[7] }]));
const PRIVATE = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)/i;
const SKIP_EXT = /\.(pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp[34]|wav|avi|mov|mkv|webm|json|xml|rss|csv|txt|md)$/i;
// gap-fill imports (cheerio load)
import robotsParser from 'robots-parser';
import { fullCrawl, owned } from './audit/common.mjs';
import { discover } from './audit/discovery.mjs';
import { auditPage } from './audit/page.mjs';
import { auditSite, failedTransport } from './audit/site.mjs';
import { permitted } from './audit/network.mjs';

// ---------- scan event bus (SSE / CLI) ----------
const listeners = new Map(); // scanId -> Set<fn>
const history = new Map();   // scanId -> event[] (bounded)
export function emitScan(scanId, evt) {
  const e = { ...evt, at: Date.now() };
  if (!history.has(scanId)) history.set(scanId, []);
  const h = history.get(scanId); h.push(e); if (h.length > 500) h.shift();
  for (const fn of listeners.get(scanId) || []) { try { fn(e); } catch {} }
}
export function subscribeScan(scanId, fn) {
  if (!listeners.has(scanId)) listeners.set(scanId, new Set());
  listeners.get(scanId).add(fn);
  for (const e of history.get(scanId) || []) fn(e);
  return () => listeners.get(scanId)?.delete(fn);
}

export function parseSiteConfig(site) {
  try { return typeof site.crawl_config === 'string' ? JSON.parse(site.crawl_config || '{}') : (site.crawl_config || {}); } catch { return {}; }
}

export async function startScan(websiteId, opts = {}) {
  await seedRules(); // issues.rule_id is FK → rules.id; keep every entry point safe
  const sites = await query('SELECT * FROM websites WHERE id = ?', [websiteId]);
  if (!sites.length) throw new Error('website not found');
  const site = sites[0];
  const cfg = { ...parseSiteConfig(site), ...(opts.config || {}) };
  const budget = fullCrawl(site.root_url) ? Math.max(1, Math.min(Number(opts.maxPages || cfg.maxPages || 500), Number(process.env.SCAN_MAX_PAGES_HARD || 10000))) : 1;
  const maxDepth = Number(cfg.maxDepth ?? 10);
  const ins = await run('INSERT INTO scans (website_id, type, trigger_type, status, budget_pages, started_at) VALUES (?,?,?,?,?,?)',
    [websiteId, opts.type || 'full', opts.trigger || 'manual', 'queued', budget, nowIso()]);
  const scanId = ins.lastInsertRowid;
  // run in background
  setImmediate(() => runScan(scanId, site, cfg, budget, maxDepth).catch(async (e) => {
    console.error('[scan] failed', e);
    await run('UPDATE scans SET status = ?, error = ?, finished_at = ? WHERE id = ?', ['failed', String(e.stack || e).slice(0, 2000), nowIso(), scanId]);
    emitScan(scanId, { type: 'failed', message: String(e.message || e) });
  }));
  return { scanId };
}

async function runScan(scanId, site, cfg, budget, maxDepth) {
  const t0 = Date.now();
  await run('UPDATE scans SET status = ? WHERE id = ?', ['crawling', scanId]);
  emitScan(scanId, { type: 'status', status: 'crawling' });

  const root = new URL(site.root_url);
  const isPrivateHost = PRIVATE.test(root.hostname);
  const sameSite = (raw) => { try { return new URL(raw).origin === root.origin; } catch { return false; } };

  // ---------- seeds: robots.txt + sitemaps ----------
  const full = fullCrawl(root.href);
  let discovery;
  try { discovery = await discover(root.href,undefined,{homeOnly:!full}); }
  catch(error) {
    const info=await failedTransport(root.href);
    for(const issue of info.findings)await insertIssue(scanId,site.id,null,issue);
    await run('UPDATE scans SET summary_json=? WHERE id=?',[JSON.stringify({siteObservations:info.network}),scanId]);
    throw error;
  }
  if (discovery.crawlDelay>30) throw Error('robots.txt crawl-delay exceeds job budget; crawl deferred');
  const sitemapUrls = discovery.urls, robotsInfo = {body:discovery.robotsText, status:discovery.robotsStatus};
  const robots = robotsParser(new URL('/robots.txt', root).href, robotsInfo.body);
  const blocked = [], facts = [];
  const sampleLimit = Math.min(50, Math.max(0, Number(process.env.WEBOPTI_SAMPLE_PAGES ?? 3)));

  // robots-based findings (site-level)
  const siteIssues = [];
  const addSiteIssue = (ruleId, severity, title, detail) => siteIssues.push({ ruleId, severity, title, pageId: null, detail });
  if (robotsInfo.status === 404) addSiteIssue('TECH-019', 'warning', 'robots.txt missing (404)', { url: new URL('/robots.txt', root).toString() });
  if (robotsInfo.body) {
    if (/disallow:\s*\/\s*($|\n)/i.test(robotsInfo.body)) addSiteIssue('TECH-021', 'critical', 'robots.txt disallows the entire site (Disallow: /)', {});
    if (/disallow:[^\n]*(\.css|\.js|\/assets?\/|\/static\/|\/wp-content\/)/i.test(robotsInfo.body)) addSiteIssue('TECH-020', 'critical', 'robots.txt blocks CSS/JS/static assets (breaks rendering for crawlers)', {});
  } else if (robotsInfo.status >= 500) addSiteIssue('TECH-019', 'warning', `robots.txt returned HTTP ${robotsInfo.status}`, {});

  // ---------- frontier ----------
  const visited = new Set();
  const frontier = [];
  const enqueue = (url, depth, via, parentUrl) => {
    let n; try { n = normalizeUrl(url); } catch { return; }
    if (depth > maxDepth) return;
    if (visited.has(n.hash)) return;
    if (!sameSite(n.normalized)) return;
    if (SKIP_EXT.test(new URL(n.normalized).pathname)) return;
    visited.add(n.hash);
    if (!permitted(robots,n.normalized)) { if(blocked.length<50)blocked.push(n.normalized); return; }
    frontier.push({ url: n.normalized, hash: n.hash, depth, via, parentUrl: parentUrl || null });
  };
  enqueue(root.toString(), 0, 'seed', null);
  for (const u of sitemapUrls) enqueue(u, 1, 'sitemap', null);
  emitScan(scanId, { type: 'discovery', sitemapUrls: sitemapUrls.length, robotsStatus: robotsInfo.status });

  const pages = [];         // rows array (after inserts)
  const pageTexts = [];
  let committed = 0, ok = 0, failed = 0, bytesTotal = 0, requestsTotal = 0;
  const CONCURRENCY = discovery.crawlDelay ? 1 : Math.min(8, Math.max(1,Number(cfg.concurrency)||4));

  // NB: frontier grows while we crawl — advance the cursor by what we actually
  // sliced (not by CONCURRENCY) or newly enqueued pages get skipped wholesale.
  let i = 0;
  while (i < frontier.length && committed < budget) {
    const batch = frontier.slice(i, i + Math.min(Math.max(1,CONCURRENCY), budget - committed));
    i += batch.length;
    if(discovery.crawlDelay)await new Promise(ok=>setTimeout(ok,1000*discovery.crawlDelay));
    const results = await Promise.all(batch.map((item, idx) => fetchPageJob(scanId, site, item, robots, robotsInfo.body, full && !discovery.crawlDelay && committed+idx < sampleLimit).catch(e => ({ item, error: e }))));
    for (const res of results) {
      if (res.skipped) { continue; }
      if (res.error || res.pageRow == null) { failed++; if (res.item) emitScan(scanId, { type: 'page_error', url: res.item.url, message: String(res.error?.message || 'fetch failed') }); continue; }
      committed++; ok++;
      pages.push(res.pageRow);
      const {id,url,http_status,indexability,final_url}=res.pageRow; facts.push({id,url,http_status,indexability,final_url,facts:res.facts});
      pageTexts.push({ pageId: res.pageRow.id, url: res.pageRow.url, sha: res.pageRow.content_sha256, text: res.textSample });
      bytesTotal += res.pageRow.bytes || 0;
      requestsTotal += res.resourceCount || 1;
      // feed frontier
      for (const link of res.internalLinks) enqueue(link, res.pageRow.depth + 1, 'link', res.pageRow.url);
    }
    await run('UPDATE scans SET pages_committed = ? WHERE id = ?', [committed, scanId]);
    emitScan(scanId, { type: 'progress', committed, failed, frontier: frontier.length - i, budget });
  }

  const extra = await auditSite({root:root.href,pages:facts,discovery,blocked});
  siteIssues.push(...extra.findings);

  // ---------- HTTPS enforcement check (https sites, non-loopback) ----------
  if (root.protocol === 'https:' && !isPrivateHost && full) {
    try { const r = await fetchWithRedirects('http://' + root.host + '/', { method: 'HEAD', maxHops: 0 }); if (r.status === 200) { addSiteIssue('TECH-042', 'critical', 'HTTP endpoint returns 200 — HTTPS not enforced', {}); addSiteIssue('SEC-001', 'critical', 'HTTP served without redirect', {}); } } catch {}
  }

  // ---------- post-crawl site rules ----------
  const links = await query('SELECT l.* FROM links l WHERE l.scan_id = ?', [scanId]);
  siteIssues.push(...evaluateSite(pages, links, pageTexts));
  siteIssues.push(...evaluateNoindexLinked(pages, links));

  // ---------- persist site-level issues ----------
  const seenSite = new Set();
  for (const si of siteIssues) {
    const k = si.ruleId + '|' + (si.pageId ?? 0) + '|' + JSON.stringify(si.detail || {}).slice(0, 300);
    if (seenSite.has(k)) continue; seenSite.add(k);
    try { await insertIssue(scanId, site.id, si.pageId ?? null, si); }
    catch (e) { console.error('[scan] site issue insert failed', si.ruleId, String(e.message || e)); }
  }

  if (!committed) throw Error(failed ? 'No pages could be audited; see the worker log.' : 'No auditable pages within scope and robots policy.');

  // ---------- aggregate & score ----------
  const allIssues = await query('SELECT * FROM issues WHERE scan_id = ?', [scanId]);
  const byPage = new Map();
  for (const it of allIssues) { const k = it.page_id ?? 0; if (!byPage.has(k)) byPage.set(k, []); byPage.get(k).push(it); }
  const pageRows = await query('SELECT * FROM pages WHERE scan_id = ?', [scanId]);
  const perPageComposite = [];
  const catSums = Object.fromEntries(Object.keys(CATEGORY_WEIGHTS).map(c => [c, 0]));
  for (const p of pageRows) {
    const issues = byPage.get(p.id) || [];
    const catScore = computeCategoryScores(issues);
    const composite = compositeOf(catScore);
    perPageComposite.push(composite);
    for (const c of Object.keys(catSums)) catSums[c] += catScore[c];
    await run('UPDATE pages SET score_composite = ? WHERE id = ?', [composite, p.id]);
  }
  const n = Math.max(1, pageRows.length);
  const avgCat = Object.fromEntries(Object.entries(catSums).map(([c, s]) => [c, Math.round(s / n)]));
  const compositeAvg = perPageComposite.length ? Math.round(perPageComposite.reduce((a, b) => a + b, 0) / perPageComposite.length) : 0;
  const sorted = [...perPageComposite].sort((a, b) => a - b);
  const pct = (q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
  const pct90 = sorted.length ? Math.round(100 * sorted.filter(s => s >= 90).length / sorted.length) : 0;
  const sevCount = { critical: 0, warning: 0, notice: 0 };
  for (const it of allIssues) sevCount[it.severity] = (sevCount[it.severity] || 0) + 1;
  const topFixes = rankTopFixes(allIssues);
  const grade = gradeFor(compositeAvg);

  await run(`UPDATE scans SET status='completed', pages_ok=?, pages_failed=?, bytes_total=?, requests_total=?,
    score_performance=?, score_technical=?, score_onpage=?, score_security=?, score_accessibility=?, score_best_practices=?, score_content=?, score_mobile=?,
    score_composite=?, grade=?, pages_count=?, summary_json=?, finished_at=? WHERE id=?`,
    [ok, failed, bytesTotal, requestsTotal,
     avgCat.performance, avgCat.technical, avgCat.onpage, avgCat.security, avgCat.accessibility, avgCat.best_practices, avgCat.content, avgCat.mobile,
     compositeAvg, grade, pageRows.length,
     JSON.stringify({ scope:full?'Full crawl':'Limited public snapshot', siteObservations:extra.network, sevCount, topFixes, avgCat, pct10: pct(0.1), pct50: pct(0.5), pct90: pct(0.9), pct90plus: pct90, durationMs: Date.now() - t0 }),
     nowIso(), scanId]);
  await run('DELETE FROM scan_summaries WHERE scan_id = ?', [scanId]);
  await run('INSERT INTO scan_summaries (scan_id, website_id, p10_score, p50_score, p90_score, pct_pages_90plus, issues_by_severity, category_scores, top_fixes) VALUES (?,?,?,?,?,?,?,?,?)',
    [scanId, site.id, pct(0.1), pct(0.5), pct(0.9), pct90, JSON.stringify(sevCount), JSON.stringify(avgCat), JSON.stringify(topFixes)]);
  emitScan(scanId, { type: 'completed', scanId, composite: compositeAvg, grade, pages: pageRows.length, issues: allIssues.length, durationMs: Date.now() - t0 });
}

function computeCategoryScores(issues) {
  const pen = Object.fromEntries(Object.keys(CATEGORY_WEIGHTS).map(c => [c, 0]));
  for (const it of issues) { const w = RULES.get(it.rule_id)?.weight ?? 1; pen[it.category] = (pen[it.category] || 0) + (SEV_PENALTY[it.severity] || 5) * w; }
  return Object.fromEntries(Object.entries(pen).map(([c, p]) => [c, Math.max(0, Math.round(100 - p))]));
}
function compositeOf(cat) { return Math.round(Object.entries(CATEGORY_WEIGHTS).reduce((acc, [c, w]) => acc + w * (cat[c] ?? 100), 0)); }
function rankTopFixes(issues) {
  const byRule = new Map();
  for (const it of issues) { const r = byRule.get(it.rule_id) || { ruleId: it.rule_id, category: it.category, severity: it.severity, count: 0 }; r.count++; byRule.set(it.rule_id, r); }
  return [...byRule.values()].map(r => ({ ...r, name: RULES.get(r.ruleId)?.name || r.ruleId, penalty: r.count * (SEV_PENALTY[r.severity] || 5) * (RULES.get(r.ruleId)?.weight ?? 1) }))
    .sort((a, b) => b.penalty - a.penalty).slice(0, 8);
}

async function insertIssue(scanId, websiteId, pageId, { ruleId, severity, title, detail }) {
  const fp = createHash('sha1').update(`${ruleId}|${pageId ?? 0}|${JSON.stringify(detail || {}).slice(0, 120)}`).digest('hex');
  const ins = await run('INSERT INTO issues (scan_id, page_id, website_id, rule_id, fingerprint, severity, category, title, detail) VALUES (?,?,?,?,?,?,?,?,?)',
    [scanId, pageId, websiteId, ruleId, fp, severity, RULES.get(ruleId)?.category || 'technical', title, JSON.stringify(detail || {})]);
  const fix = fixFor(ruleId);
  if (fix) await run('INSERT INTO recommendations (issue_id, fix_title, fix_type, effort, impact, snippet, snippets_json) VALUES (?,?,?,?,?,?,?)',
    [ins.lastInsertRowid, fix.title, fix.fixType, fix.effort, fix.impact, fix.primary || null, JSON.stringify(fix.snippets || {})]);
}

// ---------- one page job ----------
async function fetchPageJob(scanId, site, item, robots, robotsText, withinBudget) {
  const res = await fetchWithRedirects(item.url, {robots, localOrigin:new URL(site.root_url).origin});
  const ct = String(res.headers['content-type'] || '');
  const base = { id: null };
  if (res.error && !res.status) throw new Error(res.error);

  // ---------- redirect-only row (status from first hop; target enqueued separately) ----------
  const finalN = res.finalUrl ? normalizeUrl(res.finalUrl) : null;
  const redirected = finalN && finalN.hash !== item.hash;
  if (redirected) {
    const chain = res.redirectChain || [];
    const hopStatus = chain.length ? chain[0].status : (res.status || 301);
    let path = '/'; try { path = new URL(item.url).pathname; } catch {}
    const ins = await run(`INSERT INTO pages (scan_id, website_id, url, url_hash, path, depth, discovered_via, parent_url, http_status, content_type, final_url, redirect_chain, bytes, compression, indexability, fetched_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [scanId, site.id, item.url, item.hash, path, item.depth, item.via, item.parentUrl || null, hopStatus, ct.slice(0, 120) || null, res.finalUrl,
       JSON.stringify(chain), 0, 'unknown', 'canonicalized', nowIso()]);
    const pageId = ins.lastInsertRowid;
    if (chain.length > 1) { try { await insertIssue(scanId, site.id, pageId, { ruleId: 'TECH-004', severity: 'warning', title: `Redirect chain of ${chain.length} hops`, detail: { chain: chain.map(h => `${h.status} → ${h.location || ''}`) } }); } catch (e) { console.error('[scan] issue insert failed TECH-004', String(e.message || e)); } }
    const rows = await query('SELECT * FROM pages WHERE id = ?', [pageId]);
    let rootHost = ''; try { rootHost = new URL(site.root_url).hostname; } catch {}
    const sameHost = (() => { try { return new URL(res.finalUrl).hostname === rootHost; } catch { return false; } })();
    return { item, pageRow: rows[0], textSample: '', internalLinks: sameHost ? [res.finalUrl] : [], resourceCount: 1 };
  }
  const isHtml = /text\/html|application\/xhtml/i.test(ct) || (/text\/plain/i.test(ct) && /^\s*(?:<!doctype html|<html\b)/i.test(res.body.subarray(0,256).toString()));
  if (!isHtml) return { item, pageRow: null, skipped: true };

  const html = res.body.toString('utf8');
  const $ = cheerio.load(html);
  const url = new URL(res.finalUrl || item.url);
  const text = $('body').text().replace(/\s+/g, ' ').trim();
  const words = wordCount(text);
  const title = ($('title').first().text() || '').trim() || null;
  const metaDescription = ($('meta[name="description"]').attr('content') || '').trim() || null;
  const metaRobots = ($('meta[name="robots"]').attr('content') || '').trim() || null;
  const h1 = ($('h1').first().text() || '').trim() || null;
  const canonicalRaw = $('link[rel="canonical"]').attr('href') || null;
  const canonical = canonicalRaw ? new URL(canonicalRaw, item.url).toString() : null;
  const lang = $('html').attr('lang') || null;
  const hasViewport = !!$('meta[name="viewport"]').attr('content');
  const jsonLd = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    try { jsonLd.push(JSON.parse(raw)); } catch { jsonLd.push({ __parseError: true, __raw: raw }); }
  });

  // links + resources
  const internalLinks = [], linkRows = [];
  $('a[href]').each((_, el) => {
    const hrefRaw = $(el).attr('href') || '';
    let abs; try { abs = new URL(hrefRaw, item.url); } catch { return; }
    if (!/^https?:$/.test(abs.protocol)) return;
    const n = normalizeUrl(abs.toString());
    const rel = ($(el).attr('rel') || '').toLowerCase();
    const anchor = ($(el).text() || '').trim().slice(0, 500);
    const rootHost = new URL(site.root_url).hostname;
    const siteCfg = parseSiteConfig(site);
    const isInternal = abs.hostname === rootHost || (siteCfg.includeSubdomains && abs.hostname.endsWith('.' + rootHost.replace(/^www\./, '')));
    if (isInternal) internalLinks.push(n.normalized);
    linkRows.push({ to: n.normalized, hash: n.hash, anchor, rel, isNofollow: rel.includes('nofollow') ? 1 : 0 });
  });

  const resources = [];
  const thirdPartyOrigins = new Set();
  const addResource = (u, type, renderBlocking = false) => {
    let abs; try { abs = new URL(u, item.url); } catch { return; }
    if (!/^https?:$/.test(abs.protocol)) return;
    const tp = abs.origin !== new URL(site.root_url).origin;
    if (tp) thirdPartyOrigins.add(abs.hostname);
    resources.push({ url: abs.toString(), type, isThirdParty: tp ? 1 : 0, isRenderBlocking: renderBlocking ? 1 : 0 });
  };
  $('script[src]').each((_, el) => { const tp = !((new URL($(el).attr('src'), item.url)).hostname === new URL(site.root_url).hostname); const rb = !$(el).attr('async') && !$(el).attr('defer') && tp; addResource($(el).attr('src'), 'script', rb); });
  $('link[rel="stylesheet"]').each((_, el) => addResource($(el).attr('href'), 'style', true));
  $('img[src]').each((_, el) => addResource($(el).attr('src'), 'image'));
  $('source[src],video[src],audio[src]').each((_, el) => addResource($(el).attr('src'), 'media'));
  $('iframe[src]').each((_, el) => addResource($(el).attr('src'), 'iframe'));
  $('link[rel="icon"],link[rel="shortcut icon"]').each((_, el) => addResource($(el).attr('href'), 'other'));

  const headScripts = $('head script[src]').toArray();
  const renderBlockingCount = headScripts.filter(el => !$(el).attr('async') && !$(el).attr('defer') && !($(el).attr('type') || '').includes('module')).length + $('head link[rel="stylesheet"]').length;
  const thirdPartyBlocking = headScripts.filter(el => { try { return new URL($(el).attr('src'), item.url).hostname !== new URL(site.root_url).hostname && !$(el).attr('async') && !$(el).attr('defer'); } catch { return false; } }).length;

  // image HEAD sampling (same-origin, ≤15) for weight rules
  let lcpImageHeavy = false;
  const sameOriginImgs = resources.filter(r => r.type === 'image' && !r.isThirdParty).slice(0, 15);
  let firstImgBytes = 0;
  for (const img of withinBudget ? sameOriginImgs : []) {
    try { const head = await fetchWithRedirects(img.url, { method: 'HEAD', maxHops: 3, robots, localOrigin:new URL(site.root_url).origin }); const len = Number(head.headers['content-length'] || 0); img.bytes = len || null; if (len > 500_000 && firstImgBytes === 0) firstImgBytes = len; } catch { img.bytes = null; }
  }
  if (firstImgBytes > 500_000) lcpImageHeavy = true;

  const domNodeCount = $('*').length;
  const secHeaders = {};
  for (const k of ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'server', 'x-powered-by']) if (res.headers[k]) secHeaders[k] = res.headers[k];

  // favicon probe (only seed page)
  let faviconStatus = null;
  if (withinBudget && item.depth === 0) {
    try { const iconHref = $('link[rel~="icon"]').attr('href'); const icon=new URL(iconHref || '/favicon.ico',item.url); if(icon.origin!==new URL(item.url).origin) throw Error('external icon'); const fr=await fetchWithRedirects(icon.href,{method:'HEAD',robots,localOrigin:new URL(site.root_url).origin}); faviconStatus = fr.status; } catch { faviconStatus = 0; }
  }

  // persist page
  const idx = res.status !== 200 || /\bnoindex\b|\bnone\b/i.test([metaRobots, res.headers['x-robots-tag']].join(' ')) ? 'noindex' : canonical && normalizeUrl(canonical).hash !== item.hash ? 'canonicalized' : 'indexable';
  const pageIns = await run(`INSERT INTO pages (scan_id, website_id, url, url_hash, path, depth, discovered_via, parent_url, http_status, content_type, final_url, redirect_chain, response_ms, dns_ms, tcp_ms, tls_ms, ttfb_ms, bytes, title, meta_description, h1, word_count, canonical, meta_robots, lang, has_viewport, compression, cache_control, security_headers, set_cookie, content_sha256, indexability, fetched_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [scanId, site.id, item.url, item.hash, url.pathname, item.depth, item.via, item.parentUrl, res.status, ct.slice(0, 120), res.finalUrl, JSON.stringify(res.redirectChain || []),
     res.timings.totalMs, res.timings.dnsMs, res.timings.tcpMs, res.timings.tlsMs, res.timings.ttfbMs, res.rawBytes,
     title && title.slice(0, 500), metaDescription && metaDescription.slice(0, 1000), h1 && h1.slice(0, 500), words, canonical, metaRobots, lang, hasViewport ? 1 : 0,
     res.compression, res.headers['cache-control'] || null, JSON.stringify(secHeaders), (res.setCookies || []).map(c=>c.replace(/^[^;]*/, '[cookie value redacted]')).join('\n').slice(0, 4000), sha256(text), idx, nowIso()]);
  const pageId = pageIns.lastInsertRowid;
  await run('INSERT INTO page_contents (page_id, text_content) VALUES (?,?)', [pageId, text.slice(0, 200000)]);
  for (const l of linkRows) await run('INSERT INTO links (scan_id, from_page_id, to_url, to_url_hash, anchor_text, rel, is_nofollow) VALUES (?,?,?,?,?,?,?)', [scanId, pageId, l.to, l.hash, l.anchor, l.rel || null, l.isNofollow]);
  for (const r of resources) await run('INSERT INTO page_resources (page_id, url, type, bytes, is_third_party, is_render_blocking) VALUES (?,?,?,?,?,?)', [pageId, r.url, r.type, r.bytes ?? null, r.isThirdParty, r.isRenderBlocking]);

  const ctx = {
    url: item.url, path: url.pathname, status: res.status,
    headers: res.headers, setCookies: res.setCookies || [], html, $, jsonLd,
    title, metaDescription, metaRobots, canonical, lang, hasViewport,
    text, wordCount: words, redirectChain: res.redirectChain || [],
    compression: res.compression, bytes: res.rawBytes, ttfbMs: res.timings.ttfbMs, totalMs: res.timings.totalMs,
    resourceCount: resources.length + 1, renderBlockingResources: renderBlockingCount,
    thirdPartyBlocking, thirdPartyOrigins: [...thirdPartyOrigins], thirdPartyBytesRatio: 0,
    domNodeCount, faviconStatus, lcpImageHeavy, contentType: ct, mismatchedTags: 0,
  };
  const audit = await auditPage({url:item.url,html,status:res.status,headers:res.headers,httpVersion:res.httpVersion,timings:res.timings,
    depth:item.depth,config:parseSiteConfig(site),imageBytes:resources.filter(r=>r.type==='image').map(r=>r.bytes),robotsText,withinBudget});
  await run('INSERT INTO page_audits (page_id, measurements) VALUES (?,?)',[pageId, JSON.stringify(audit.measurements)]);
  const findingsAll = [...evaluatePage(ctx).filter(f=>!audit.measuredRules.includes(f.ruleId)), ...audit.findings];
  const seenFp = new Set();
  const findings = findingsAll.filter(f => {
    const k = f.ruleId + '|' + JSON.stringify(f.detail || {}).slice(0, 300);
    if (seenFp.has(k)) return false; seenFp.add(k); return true;
  });
  for (const f of findings) {
    try { await insertIssue(scanId, site.id, pageId, f); }
    catch (e) { console.error('[scan] issue insert failed', f.ruleId, String(e.message || e)); }  // (e) one bad issue must not fail the page
  }
  emitScan(scanId, { type: 'page', url: item.url, status: res.status, ms: res.timings.totalMs, issues: findings.length });

  const pageRow = await (async () => { const rows = await query('SELECT * FROM pages WHERE id = ?', [pageId]); return rows[0]; })();
  return { item, pageRow, facts:audit.facts, textSample: text.slice(0, 20000), internalLinks, resourceCount: resources.length + 1 };
}
