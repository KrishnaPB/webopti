// Per-page rule evaluators. Pure functions of the fetched PageContext.
// Each rule id maps 1:1 to server/analyse/catalog.mjs (spec §7).
import { createHash } from 'node:crypto';

const stripTagsText = (t) => t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const SYLLABLE_OVERRIDES = null;
export function countSyllables(word) {
  word = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!word) return 0;
  if (word.length <= 3) return 1;
  word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = word.match(/[aeiouy]{1,2}/g);
  return m ? m.length : 1;
}
export function fleschKincaidGrade(text) {
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) || []).length);
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 30) return 0;
  const syllables = words.reduce((a, w) => a + countSyllables(w), 0);
  return +(0.39 * (words.length / sentences) + 11.8 * (syllables / words.length) - 15.59).toFixed(1);
}

const isLoopback = (host) => /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

/** @returns findings: [{ ruleId, severity, title, detail }] */
export function evaluatePage(ctx) {
  const findings = [];
  const F = (ruleId, severity, title, detail = {}) => findings.push({ ruleId, severity, title, detail });
  const $ = ctx.$;
  const headers = ctx.headers; // already lowercased
  const url = new URL(ctx.url);
  const text = ctx.text || '';
  const words = ctx.wordCount || 0;
  const htmlLower = ctx.html.toLowerCase();

  // ---------- status codes ----------
  if (ctx.status >= 500) F('TECH-001', 'critical', `HTTP ${ctx.status} server error`, { expected: '2xx', actual: ctx.status });
  else if (ctx.status >= 400 && ctx.status < 500 && ![401, 403].includes(ctx.status)) F('TECH-002', 'critical', `HTTP ${ctx.status} client error`, { expected: '2xx', actual: ctx.status });
  if (ctx.status === 200 && /page\s?not\s?found|not\s?found\s?404|404\s?error/i.test((ctx.title || '') + ' ' + (ctx.h1 || '') + ' ' + text.slice(0, 400)) && words < 600) {
    F('TECH-003', 'warning', 'Soft 404 — 200 status with "not found" content', { actual: ctx.status });
  }

  // ---------- redirects ----------
  const chain = ctx.redirectChain || [];
  if (chain.length > 1) F('TECH-004', 'warning', `Redirect chain of ${chain.length} hops`, { chain: chain.map(h => `${h.status} → ${h.location || ''}`) });
  const seen = new Set();
  for (const hop of chain) { if (seen.has(hop.url)) { F('TECH-005', 'critical', 'Redirect loop detected', { url: hop.url }); break; } seen.add(hop.url); }

  // ---------- indexability ----------
  const xRobots = headers['x-robots-tag'] || '';
  if (/noindex|none/i.test(xRobots)) F('TECH-014', 'critical', `X-Robots-Tag blocks indexation ("${xRobots}")`, { header: xRobots });
  const metaRobots = (ctx.metaRobots || '').toLowerCase();
  const robotsNoindex = /noindex|none/.test(metaRobots);

  // ---------- canonical ----------
  const canonical = ctx.canonical;
  const canonRaw = (ctx.html.match(/<link[^>]+rel=["']?canonical["']?[^>]*>/i) || [null])[0] || '';
  if (!canonical && !headers['link']?.match(/rel=canonical/i)) F('TECH-007', 'warning', 'Missing canonical tag', { expected: '<link rel="canonical">' });
  if (canonical) {
    if (robotsNoindex) F('TECH-010', 'critical', 'noindex page declares a canonical — contradictory signals', {});
    try { const cu = new URL(canonical, ctx.url); if (cu.host !== url.host) F('TECH-011', 'notice', 'Cross-domain canonical — verify syndication intent', { canonical }); } catch { /* invalid canonical, caught below */ }
  }
  if (/canonica[0-9]|canonicals|can0nical/i.test(ctx.html)) F('ONPAGE-038', 'notice', 'Malformed canonical attribute detected (possible typo)', { snippet: canonRaw.slice(0, 200) });

  // ---------- title ----------
  const title = ctx.title || '';
  if (!title) F('ONPAGE-001', 'critical', 'Missing <title> tag', {});
  else {
    if (title.length < 30) F('ONPAGE-002', 'warning', `Title too short (${title.length} chars)`, { actual: title.length, expected: '30–60' });
    if (title.length > 60) F('ONPAGE-003', 'warning', `Title too long (${title.length} chars)`, { actual: title.length, expected: '30–60' });
    const tokens = title.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
    const freq = {}; for (const t of tokens) freq[t] = (freq[t] || 0) + 1;
    if (Object.values(freq).some(v => v >= 4)) F('ONPAGE-005', 'notice', 'Possible keyword stuffing in title', { title });
  }

  // ---------- meta description ----------
  const desc = ctx.metaDescription || '';
  if (!desc) F('ONPAGE-006', 'warning', 'Missing meta description', {});
  else {
    if (desc.length < 70) F('ONPAGE-007', 'notice', `Meta description too short (${desc.length} chars)`, { actual: desc.length, expected: '70–160' });
    if (desc.length > 160) F('ONPAGE-008', 'notice', `Meta description too long (${desc.length} chars)`, { actual: desc.length, expected: '70–160' });
  }

  // ---------- headings ----------
  const h1s = $('h1').toArray().map(el => $(el).text().trim()).filter(Boolean);
  const h1all = $('h1').length;
  if (h1all === 0) F('ONPAGE-011', 'critical', 'Missing H1 heading', {});
  if (h1all > 1) F('ONPAGE-012', 'warning', `${h1all} H1 headings found`, { expected: 1, actual: h1all });
  const h1 = h1s[0] || '';
  if (h1.length > 70) F('ONPAGE-013', 'notice', `H1 too long (${h1.length} chars)`, { actual: h1.length, expected: '≤70' });
  // heading order
  const levels = $('h1,h2,h3,h4,h5,h6').toArray().map(el => Number(el.tagName.slice(1)));
  let prev = 1, orderBroken = false;
  for (const l of levels) { if (l > prev + 1) { orderBroken = true; break; } prev = l; }
  if (orderBroken) F('ONPAGE-014', 'warning', 'Heading hierarchy skips levels', { sequence: levels.join('>') });
  if (orderBroken) F('A11Y-009', 'notice', 'Heading order broken (a11y)', {});
  if (levels.length && $('h1,h2,h3,h4,h5,h6').toArray().some(el => !$(el).text().trim())) F('ONPAGE-015', 'warning', 'Empty heading element present', {});

  // ---------- url hygiene ----------
  if (ctx.path.length > 75) F('ONPAGE-017', 'notice', `URL path is ${ctx.path.length} chars`, { expected: '≤75', actual: ctx.path.length });
  if (/[A-Z_]/.test(ctx.path)) F('ONPAGE-018', 'warning', 'URL contains uppercase or underscores', { path: ctx.path });
  if ([...url.searchParams.keys()].length > 2) F('ONPAGE-020', 'notice', `URL has ${url.searchParams.size} parameters`, {});

  // ---------- images ----------
  const imgs = $('img').toArray();
  let missingAlt = 0, filenameAlt = 0, missingDims = 0, nonModern = 0, notLazy = 0, noSrcset = 0;
  const fnameRe = /\.(jpe?g|png|gif|webp|avif)$|^(image|img|photo|picture|dsc|untitled|screenshot)[-_0-9]/i;
  imgs.forEach((el, idx) => {
    const alt = $(el).attr('alt');
    const src = ($(el).attr('src') || '').split('?')[0];
    if (alt === undefined) missingAlt++;
    else if (fnameRe.test(alt.trim())) filenameAlt++;
    if (!$(el).attr('width') || !$(el).attr('height')) missingDims++;
    if (/\.(jpe?g|png)$/i.test(src)) nonModern++;
    if (idx >= 6 && $(el).attr('loading') !== 'lazy') notLazy++;
    if (!$(el).attr('srcset')) noSrcset++;
  });
  if (missingAlt) F('ONPAGE-021', 'warning', `${missingAlt} image(s) missing alt`, { count: missingAlt });
  if (missingAlt) F('A11Y-001', 'warning', `${missingAlt} image(s) missing alt (a11y)`, { count: missingAlt });
  if (filenameAlt) F('ONPAGE-022', 'notice', `${filenameAlt} image(s) with filename-like alt`, { count: filenameAlt });
  if (missingDims) F('ONPAGE-023', 'warning', `${missingDims} image(s) missing width/height (CLS risk)`, { count: missingDims });
  if (nonModern) F('ONPAGE-024', 'notice', `${nonModern} JPG/PNG image(s) — consider WebP/AVIF`, { count: nonModern });
  if (notLazy) F('ONPAGE-026', 'notice', `${notLazy} below-fold image(s) not lazy-loaded`, { count: notLazy });
  if (notLazy) F('PERF-015', 'notice', `${notLazy} image(s) not lazy-loaded`, { count: notLazy });
  if (imgs.length && noSrcset / imgs.length > 0.8) F('PERF-022', 'notice', 'Images largely lack responsive srcset', { count: noSrcset });

  // ---------- social / schema ----------
  const og = (p) => ctx.html.match(new RegExp(`<meta[^>]+property=["']?og:${p}["']?[^>]*>`, 'i'));
  if (!og('title') || !og('description') || !og('image')) F('ONPAGE-027', 'warning', 'Open Graph tags incomplete (og:title/description/image)', {});
  if (!/<meta[^>]+name=["']?twitter:card/i.test(ctx.html)) F('ONPAGE-028', 'notice', 'Twitter card meta missing', {});
  const lds = ctx.jsonLd || [];
  if (lds.length === 0 && !/itemscope|itemtype=/i.test(ctx.html)) F('ONPAGE-030', 'notice', 'No structured data (JSON-LD/microdata) found', {});
  for (const ld of lds) {
    if (ld.__parseError) F('ONPAGE-031', 'critical', 'JSON-LD block is not valid JSON', { snippet: String(ld.__raw).slice(0, 200) });
    else {
      const types = [].concat(ld['@type'] || []);
      for (const t of types) {
        const req = { Article: ['headline'], NewsArticle: ['headline'], BlogPosting: ['headline'], Product: ['name'], FAQPage: ['mainEntity'], BreadcrumbList: ['itemListElement'], LocalBusiness: ['name', 'address'] }[t];
        if (req && req.some(k => ld[k] === undefined)) F('ONPAGE-032', 'warning', `Schema type ${t} missing required property`, { type: t, missing: req.filter(k => ld[k] === undefined) });
      }
    }
  }

  // ---------- page lang / viewport / doctype / charset ----------
  const langAttr = ctx.lang || $('html').attr('lang');
  if (!langAttr) F('ONPAGE-036', 'warning', 'Missing lang attribute on <html>', {});
  if (!langAttr) F('A11Y-005', 'warning', 'Missing html lang (a11y)', {});
  if (!ctx.hasViewport) F('ONPAGE-039', 'warning', 'Missing/invalid viewport meta', {});
  if (!ctx.hasViewport) F('MOBILE-001', 'warning', 'Viewport meta missing', {});
  if (!/^\s*<!DOCTYPE html/i.test(ctx.html)) F('BP-001', 'warning', 'Missing/invalid DOCTYPE (quirks mode risk)', {});
  if (!/<meta[^>]+charset=["']?utf-8/i.test(ctx.html)) F('BP-002', 'warning', 'UTF-8 charset not declared', {});
  if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0*)?[,>]/i.test(ctx.html)) F('MOBILE-008', 'warning', 'Zoom disabled (user-scalable=no / maximum-scale=1)', {});

  // ---------- favicon ----------
  if (ctx.faviconStatus === 404) F('ONPAGE-037', 'notice', 'Favicon returned 404', {});
  if (ctx.faviconStatus === 404) F('BP-011', 'notice', 'Favicon 404', {});

  // ---------- links ----------
  const anchors = $('a[href]').toArray();
  const generic = anchors.filter(el => /^(click|here|read|more|learn|this|link|go)(\s?(here|more|now))?$/i.test($(el).text().trim())).length;
  if (anchors.length && generic / anchors.length > 0.3) F('CONTENT-011', 'notice', `${Math.round(100 * generic / anchors.length)}% of anchors are generic ("click here")`, {});
  if (anchors.length && generic / anchors.length > 0.3) F('A11Y-010', 'notice', 'Generic link names reduce a11y/SEO clarity', {});
  if (anchors.length > 150) F('TECH-031', 'notice', `${anchors.length} links on page`, { expected: '≤150' });
  const internal = anchors.filter(el => ($(el).attr('href') || '').match(/^\//) || ($(el).attr('href') || '').includes(url.host)).length;
  if (internal === 0) F('CONTENT-010', 'warning', 'No internal links out — dead-end content', {});

  // ---------- content quality ----------
  if (words < 100) F('CONTENT-002', 'critical', `Very thin content (${words} words)`, { actual: words, expected: '≥300' });
  else if (words < 300) F('CONTENT-001', 'warning', `Thin content (${words} words)`, { actual: words, expected: '≥300' });
  if (/lorem\s?ipsum|dolor sit amet/i.test(text)) F('CONTENT-006', 'warning', 'Placeholder text (lorem ipsum) detected', {});
  const grade = fleschKincaidGrade(text);
  if (grade > 12) F('CONTENT-004', 'notice', `Reading grade level ${grade} (GOAL <= 12)`, { actual: grade });
  else if (grade > 10 && words > 200) F('CONTENT-003', 'notice', `Difficult reading grade ${grade}`, { actual: grade });
  if (title && words > 50) {
    const ttok = (title.toLowerCase().match(/[a-z0-9]{4,}/g) || []);
    const bodyLower = text.toLowerCase();
    if (ttok.length && ttok.every(t => !bodyLower.includes(t))) F('CONTENT-008', 'notice', 'Title terms absent from body — possible mismatch', {});
  }
  const freqAll = {}; for (const t of (text.toLowerCase().match(/[a-z]{4,}/g) || [])) freqAll[t] = (freqAll[t] || 0) + 1;
  const topTok = Object.entries(freqAll).sort((a, b) => b[1] - a[1])[0];
  if (topTok && words > 400 && topTok[1] / words > 0.035) F('ONPAGE-035', 'warning', `Possible keyword stuffing (“${topTok[0]}” ×${topTok[1]})`, {});

  // ---------- performance (from measured timings + HTML) ----------
  if (ctx.ttfbMs != null && ctx.ttfbMs > 800) F('PERF-006', ctx.ttfbMs > 1800 ? 'critical' : 'warning', `TTFB ${ctx.ttfbMs} ms (>800 ms)`, { actual: ctx.ttfbMs, expected: '≤800' });
  if (ctx.bytes != null && ctx.bytes > 1_500_000) F('PERF-007', 'warning', `Page weight ${(ctx.bytes / 1e6).toFixed(2)} MB (>1.5 MB)`, { actual: ctx.bytes, expected: '≤1.5e6' });
  const reqCount = ctx.resourceCount || 0;
  if (reqCount > 80) F('PERF-008', 'warning', `${reqCount} subrequests (>80)`, { actual: reqCount, expected: '≤80' });
  const blocking = ctx.renderBlockingResources || 0;
  if (blocking > 2) F('PERF-009', 'warning', `${blocking} render-blocking resources in <head>`, { actual: blocking, expected: '≤2' });
  if (ctx.thirdPartyBlocking > 0) F('PERF-020', 'warning', `${ctx.thirdPartyBlocking} render-blocking third-party script(s)`, { actual: ctx.thirdPartyBlocking });
  if (ctx.thirdPartyBytesRatio > 0.3) F('PERF-021', 'warning', `Third-party bytes are ${Math.round(ctx.thirdPartyBytesRatio * 100)}% of page`, { actual: ctx.thirdPartyBytesRatio });
  if (ctx.ttfbMs != null && ctx.bytes != null) {
    if (ctx.ttfbMs > 800 || ctx.bytes > 1_500_000 || blocking > 2 || reqCount > 80) {
      F('PERF-001', 'warning', 'Render-start budget exceeded (LCP/FCP risk — heuristic)', { ttfbMs: ctx.ttfbMs, bytes: ctx.bytes });
    }
    const totalMs = ctx.totalMs || 0;
    if (totalMs > 2500 || ctx.bytes > 1_500_000) F('PERF-004', 'warning', 'First Contentful Paint at risk (heuristic)', { totalMs });
  }
  if (missingDims > 0) F('PERF-002', 'warning', 'CLS risk: images without dimensions', { count: missingDims });
  const inlineJs = $('script:not([src])').toArray().map(el => $(el).html() || '').join('\n');
  if (inlineJs.length > 2000) F('PERF-033', 'warning', 'Heavy inline scripts (long-task risk)', { bytes: inlineJs.length });
  if (/<img[^>]+(?:fetchpriority|fetchpriority)=["']?high/i.test(ctx.html) === false && imgs.length > 0 && ctx.lcpImageHeavy) F('PERF-016', 'warning', 'LCP/hero image not prioritized', {});
  const origins3p = new Set((ctx.thirdPartyOrigins || []));
  const preconnected = new Set([...ctx.html.matchAll(/<link[^>]+rel=["']?(?:preconnect|dns-prefetch)["']?[^>]+href=["']?(https?:\/\/[^"'>\s]+)/gi)].map(m => { try { return new URL(m[1]).host; } catch { return null; } }).filter(Boolean));
  const missingPreconnect = [...origins3p].filter(o => !preconnected.has(o) && !isLoopback(o));
  if (missingPreconnect.length) F('PERF-017', 'notice', `Missing preconnect for ${missingPreconnect.slice(0, 3).join(', ')}${missingPreconnect.length > 3 ? '…' : ''}`, { origins: missingPreconnect.slice(0, 5) });
  if (ctx.compression === 'none') F('PERF-012', 'warning', 'Response not compressed (gzip/br)', {});
  if (ctx.html && /\n\s{4,}\S/.test(ctx.html) && ctx.html.length > 30_000) F('PERF-024', 'notice', 'HTML appears unminified', {});
  const domNodes = $.root()[0] ? ctx.domNodeCount : 0;
  if (domNodes > 1500) F('PERF-032', 'notice', `DOM has ~${domNodes} nodes`, { actual: domNodes, expected: '≤1500' });
  if (/jquery(-|\.)?1\.|jquery(-|\.)?2\./i.test(ctx.html)) F('BP-005', 'critical', 'Outdated jQuery detected (<3.5) — known CVEs', {});
  const jq1 = /jquery[-.]1/i.test(ctx.html), jq3 = /jquery[-.]3/i.test(ctx.html);
  if (jq1 && jq3) F('PERF-031', 'warning', 'Multiple jQuery versions loaded', {});

  // ---------- scripts ----------
  const scripts = $('script[src]').toArray();
  const docWrite = /document\.write\s*\(/.test(inlineJs) || /document\.write/i.test(ctx.html);
  if (docWrite) F('BP-004', 'notice', 'Deprecated document.write() in use', {});

  // ---------- security ----------
  const h = headers;
  if (!isLoopback(url.hostname)) {
    if (url.protocol === 'http:' && ctx.status === 200) F('SEC-001', 'critical', 'Site reachable over plain HTTP (canonical not HTTPS?)', {});
  }
  if (/<[^>]+(src|href|action|poster)=["']?http:\/\//i.test(ctx.html)) F('SEC-002', 'critical', 'Mixed content: http:// subresources on HTTPS page', { protocol: url.protocol });
  if (/<[^>]+(src|href|action|poster)=["']?http:\/\//i.test(ctx.html)) F('TECH-036', 'warning', 'http subresource references', {});
  if (/<[^>]+(src|href|poster)=["']?http:\/\//i.test(ctx.html)) F('TECH-037', 'critical', 'Non-HTTPS asset (mixed content)', {});
  if (!h['strict-transport-security']) F('SEC-003', 'warning', 'Strict-Transport-Security header missing', { expected: 'max-age=31536000; includeSubDomains' });
  else {
    const m = h['strict-transport-security'].match(/max-age=(\d+)/i);
    if (!m || Number(m[1]) < 31536000 || !/includesubdomains/i.test(h['strict-transport-security'])) F('SEC-004', 'notice', 'HSTS weak (needs ≥1 year + includeSubDomains)', { actual: h['strict-transport-security'] });
  }
  const csp = h['content-security-policy'] || '';
  if (!csp) F('SEC-005', 'warning', 'Content-Security-Policy header missing', {});
  else {
    if (/unsafe-inline/i.test(csp)) F('SEC-006', 'warning', 'CSP allows unsafe-inline', { directive: 'script-src/style-src' });
    if (/unsafe-eval/i.test(csp)) F('SEC-007', 'warning', 'CSP allows unsafe-eval', {});
    if (/(^|\s)\*(\s|$|;)/.test(csp)) F('SEC-008', 'warning', 'CSP contains wildcard source', {});
    if (!/frame-ancestors/i.test(csp) && !h['x-frame-options']) F('SEC-009', 'warning', 'No clickjacking protection (frame-ancestors or X-Frame-Options)', {});
  }
  if (!h['x-frame-options']) F('SEC-010', 'notice', 'X-Frame-Options missing', {});
  if (!h['x-content-type-options'] || !/nosniff/i.test(h['x-content-type-options'])) F('SEC-011', 'warning', 'X-Content-Type-Options: nosniff missing', {});
  if (!h['referrer-policy']) F('SEC-012', 'notice', 'Referrer-Policy header missing', {});
  if (!h['permissions-policy']) F('SEC-013', 'notice', 'Permissions-Policy header missing', {});
  const cookies = (ctx.setCookies || []);
  if (cookies.length) {
    if (cookies.some(c => !/;\s*secure(\s*;|$)/i.test(c))) F('SEC-014', 'warning', 'Cookie without Secure flag', { count: cookies.filter(c => !/;\s*secure/i.test(c)).length });
    if (cookies.some(c => !/;\s*httponly(\s*;|$)/i.test(c))) F('SEC-015', 'warning', 'Cookie without HttpOnly flag', { count: cookies.filter(c => !/;\s*httponly/i.test(c)).length });
    if (cookies.some(c => !/;\s*samesite=/i.test(c))) F('SEC-016', 'notice', 'Cookie without SameSite attribute', { count: cookies.filter(c => !/;\s*samesite=/i.test(c)).length });
  }
  if (/x-powered-by/i.test(Object.keys(h).join()) || /server/i.test(Object.keys(h).join())) {
    const srv = h['server'] || '';
    if (/[\d.]{3,}/.test(srv) || h['x-powered-by']) F('SEC-017', 'notice', 'Server/X-Powered-By discloses version', { server: srv, xpoweredby: h['x-powered-by'] || undefined });
    if (/[\d.]{3,}/.test(srv) || h['x-powered-by']) F('PERF-030', 'notice', 'Server header discloses version', { server: srv });
  }
  if (/<form[^>]+action=["']?http:\/\//i.test(ctx.html)) F('SEC-021', 'warning', 'Form posts to an http:// action', {});
  const cdnScripts = scripts.filter(el => ($(el).attr('src') || '').startsWith('http') && !$(el).attr('src').includes(url.host));
  if (cdnScripts.some(el => !$(el).attr('integrity'))) F('SEC-025', 'notice', 'CDN script tag without SRI integrity', { count: cdnScripts.filter(el => !$(el).attr('integrity')).length });

  // ---------- a11y ----------
  const labelFor = new Set($('label[for]').toArray().map(el=>$(el).attr('for')));
  let unlabeled = 0;
  $('input,select,textarea').toArray().forEach(el => {
    const id = $(el).attr('id');
    const hasLabel = (id && labelFor.has(id)) || $(el).closest('label').length > 0 || $(el).attr('aria-label') || $(el).attr('aria-labelledby');
    if (!hasLabel) unlabeled++;
  });
  if (unlabeled) F('A11Y-003', 'critical', `${unlabeled} form control(s) without label`, { count: unlabeled });
  const tabbable = $('[tabindex]').toArray().filter(el => Number($(el).attr('tabindex')) > 0).length;
  if (tabbable) F('A11Y-004', 'critical', `${tabbable} element(s) with tabindex > 0`, { count: tabbable });
  const dupIds = (() => { const seen = new Set(); let dup = 0; $('[id]').toArray().forEach(el => { const id = $(el).attr('id'); if (seen.has(id)) dup++; else seen.add(id); }); return dup; })();
  if (dupIds) F('A11Y-008', 'warning', `${dupIds} duplicate element ID(s)`, { count: dupIds });
  if (/outline\s*:\s*none|outline\s*:\s*0/i.test(ctx.html)) F('A11Y-006', 'warning', 'CSS removes focus outline (outline: none)', {});
  const roles = $('[role]').toArray().map(el => $(el).attr('role'));
  if (roles.filter(r => /^(locaiton|button\s)/i.test(r)).length) F('A11Y-007', 'warning', 'Invalid ARIA role value(s)', {});
  if (!$('main,[role=main]').length) F('A11Y-011', 'notice', 'No <main> landmark', {});
  if (!/<a[^>]+href=["']#(content|main)/i.test(ctx.html)) F('A11Y-017', 'notice', 'Skip-navigation link not found', {});
  $('video').toArray().forEach(el => { if ($(el).find('track[kind=captions],track[kind=subtitles]').length === 0) F('A11Y-014', 'warning', 'Video without captions track', {}); });
  $('video[muted],audio[autoplay]');
  $('video[autoplay],audio[autoplay]').toArray().forEach(el => { if ($(el).attr('muted') === undefined && $(el).attr('autoplay') !== undefined) F('A11Y-016', 'notice', 'Autoplay media not muted', {}); });

  // ---------- best practices ----------
  if (!/<!doctype html/i.test(ctx.html)) F('BP-002', 'warning', 'Charset/quirks check: DOCTYPE missing', {});
  const inlineHandlers = (ctx.html.match(/\son(click|error|load|submit|mouseover)=/gi) || []).length;
  if (inlineHandlers > 5) F('BP-003', 'notice', `${inlineHandlers} inline event handlers (maintainability)`, { count: inlineHandlers });
  const blankNoopener = $('a[target=_blank]').toArray().filter(el => !(($(el).attr('rel') || '').includes('noopener'))).length;
  if (blankNoopener) F('BP-004', 'notice', `${blankNoopener} target=_blank without rel=noopener`, { count: blankNoopener });
  $('iframe').toArray().forEach(el => { if (!$(el).attr('title')) F('BP-013', 'warning', 'iframe without title attribute', {}); });
  if (/<meta[^>]+http-equiv=["']?refresh/i.test(ctx.html)) F('BP-012', 'warning', 'meta refresh used (SEO/a11y anti-pattern)', {});
  if (ctx.contentType && !/text\/html|application\/xhtml/i.test(ctx.contentType)) F('BP-010', 'critical', `HTML page served as ${ctx.contentType}`, {});
  const htmlErrors = (ctx.html.match(/<(div|span|p)[^>]*>/g) && ctx.mismatchedTags) ? ctx.mismatchedTags : 0;
  if (htmlErrors > 0) F('BP-009', 'warning', `${htmlErrors} mismatched tag(s) detected by parser`, { count: htmlErrors });

  // ---------- caching headers ----------
  const cc = headers['cache-control'] || '';
  if (cc && /no-store|no-cache/i.test(cc)) F('PERF-029', 'warning', 'Cache-Control disables caching for HTML/assets', { actual: cc });
  if (!cc && ctx.status === 200) F('PERF-013', 'warning', 'No Cache-Control header', {});

  // ---------- https enforcement sanity for http urls ----------
  if (url.protocol === 'http:' && ctx.status === 200 && !isLoopback(url.hostname)) {
    F('TECH-042', 'critical', 'Site serves content over HTTP without redirect to HTTPS', {});
    F('SEC-001', 'critical', 'HTTP endpoint serves 200 (HTTPS not enforced)', {});
  }

  return findings;
}
