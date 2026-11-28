// Post-crawl site-wide checks (link graph + cross-page uniqueness).
import { normalizeUrl } from '../util.mjs';
const shaNorm = (s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function jaccardWordSets(a, b) {
  const toks = (s) => new Set(shaNorm(s).split(' ').filter(w => w.length > 3));
  const ta = toks(a), tb = toks(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/** @returns findings: [{ ruleId, severity, title, pageId, detail }] */
export function evaluateSite(pages, links, pageTexts) {
  const findings = [];
  const F = (ruleId, severity, title, pageId, detail = {}) => findings.push({ ruleId, severity, title, pageId, detail });
  const byHash = new Map(pages.map(p => [p.url_hash, p]));
  const byId = new Map(pages.map(p => [p.id, p]));

  // broken internal links + internal redirects (targets we actually crawled)
  for (const l of links) {
    const target = byHash.get(l.to_url_hash);
    if (!target) continue;
    if (target.http_status >= 400) F('TECH-029', 'critical', `Broken internal link → HTTP ${target.http_status}`, l.from_page_id, { from: byId.get(l.from_page_id)?.url, to: target.url, anchor: l.anchor_text });
    if (target.redirect_chain) { try { const c = JSON.parse(target.redirect_chain); if (c.length) F('TECH-028', 'warning', 'Internal link points to a redirecting URL', l.from_page_id, { from: byId.get(l.from_page_id)?.url, to: target.url }); } catch {} }
  }

  // orphans + crawl depth
  const inbound = new Set(links.map(l => l.to_url_hash));
  for (const p of pages) {
    if (p.depth > 0 && !inbound.has(p.url_hash)) F('TECH-026', 'warning', 'Orphan page — no internal links point to it', p.id, { url: p.url });
    if (p.depth > 3) F('TECH-027', 'notice', `Crawl depth ${p.depth} (>3)`, p.id, { depth: p.depth });
  }

  // duplicate titles / meta descriptions (indexable pages)
  const indexable = pages.filter(p => p.indexability === 'indexable');
  const groupBy = (rows, key) => { const m = new Map(); for (const r of rows) { const k = shaNorm(r[key]); if (!k) continue; (m.get(k) || m.set(k, []).get(k)).push(r); } return m; };
  for (const [, rows] of groupBy(indexable, 'title')) if (rows.length > 1) for (const r of rows) F('ONPAGE-004', 'warning', 'Duplicate title across pages', r.id, { pages: rows.map(x => x.url).slice(0, 10) });
  for (const [, rows] of groupBy(indexable, 'meta_description')) if (rows.length > 1) for (const r of rows) F('ONPAGE-009', 'warning', 'Duplicate meta description across pages', r.id, { pages: rows.map(x => x.url).slice(0, 10) });

  // exact duplicates (content hash) + near duplicates (word Jaccard, capped for cost)
  const bySha = new Map();
  for (const p of pages) { if (!p.content_sha256) continue; (bySha.get(p.content_sha256) || bySha.set(p.content_sha256, []).get(p.content_sha256)).push(p); }
  for (const [, rows] of bySha) if (rows.length > 1) for (const r of rows) F('TECH-032', 'warning', 'Exact duplicate content', r.id, { pages: rows.map(x => x.url).slice(0, 10) });
  const texts = (pageTexts || []).slice(0, 120);
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      if (texts[i].sha === texts[j].sha) continue;
      const sim = jaccardWordSets(texts[i].text, texts[j].text);
      if (sim > 0.9) {
        F('TECH-033', 'notice', `Near-duplicate content (Jaccard ${sim.toFixed(2)})`, texts[i].pageId, { similarTo: texts[j].url });
        F('CONTENT-007', 'notice', 'Content substantially duplicated elsewhere on site', texts[i].pageId, { similarTo: texts[j].url, similarity: +sim.toFixed(2) });
      }
    }
  }

  // canonical → status validation
  for (const p of pages) {
    if (!p.canonical) continue;
    let targetHash = null;
    try { targetHash = normalizeUrl(new URL(p.canonical, p.url).toString()).hash; } catch { continue; }
    const target = byHash.get(targetHash);
    if (!target) continue;
    if (target.http_status >= 400) F('TECH-008', 'critical', 'Canonical points to a non-200 URL', p.id, { canonical: p.canonical, targetStatus: target.http_status });
    else if (target.redirect_chain) { try { const c = JSON.parse(target.redirect_chain); if (c.length) F('TECH-009', 'warning', 'Canonical points to a redirecting URL', p.id, { canonical: p.canonical }); } catch {} }
  }

  return findings;
}

// re-declared for noindex-linked detection (kept at file end to keep the main pass tidy)
export function evaluateNoindexLinked(pages, links) {
  const findings = [];
  const byHash = new Map(pages.map(p => [p.url_hash, p]));
  const byId = new Map(pages.map(p => [p.id, p]));
  for (const l of links) {
    const target = byHash.get(l.to_url_hash);
    if (target && target.meta_robots && /noindex/i.test(String(target.meta_robots)) && target.depth > 0) {
      findings.push({ ruleId: 'TECH-013', severity: 'critical', title: 'noindex page receives internal links', pageId: l.from_page_id, detail: { from: byId.get(l.from_page_id)?.url, to: target.url } });
    }
  }
  return findings;
}
