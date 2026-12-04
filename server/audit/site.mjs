import { clean, finding } from './common.mjs';
import { normalizeUrl } from '../util.mjs';
import { siteNetwork } from './network.mjs';
const key = (u) => normalizeUrl(u).normalized;
export async function auditSite({ root, pages, discovery, blocked = [], network, now = Date.now() }) {
  const out = [],
    byUrl = new Map(pages.map((p) => [key(p.url), p])),
    listed = new Set(discovery.urls.map(key));
  const add = (id, detail, page = null, src = 'crawl graph') =>
    out.push(finding(id, src, detail, page?.id ?? null));
  if (!discovery.maps.length && discovery.complete)
    add('TECH-018', { observed: 'no parseable sitemap' }, null, 'sitemap discovery');
  for (const path of blocked.slice(0, 50))
    add('TECH-015', { url: path, action: 'not fetched' }, null, 'robots.txt');
  for (const map of discovery.maps) {
    if (map.count > 50000) add('TECH-039', { sitemap: map.url, entries: map.count });
    if (map.future || map.uniform)
      add('TECH-047', { sitemap: map.url, future: map.future, uniform: map.uniform });
  }
  const prefixes = new Map(),
    keywords = new Map();
  for (const p of pages) {
    const f = p.facts || {},
      url = key(p.url),
      inMap = listed.has(url);
    const status = Number(p.http_status);
    if (p.final_url && new URL(p.final_url).hostname !== new URL(p.url).hostname)
      add('TECH-006', { target: p.final_url }, p);
    if (inMap && f.canonical && key(f.canonical) !== url) add('TECH-012', { canonical: f.canonical }, p);
    if (
      !inMap &&
      discovery.maps.length &&
      discovery.complete &&
      f.indexable &&
      (!f.canonical || key(f.canonical) === url)
    )
      add('TECH-016', { url: p.url }, p);
    if (inMap && (status !== 200 || p.indexability === 'noindex' || f.indexable === false))
      add('TECH-017', { status, indexability: p.indexability }, p);
    const alts = f.hreflang || [];
    if (alts.length && !alts.some((a) => a.lang === 'x-default'))
      add('TECH-023', { locales: alts.map((a) => a.lang) }, p);
    for (const a of alts) {
      const other = byUrl.get(key(a.url));
      if (!other) continue; // unsampled target is not a broken link
      if (
        Number(other.http_status) !== 200 ||
        other.indexability === 'noindex' ||
        other.facts?.indexable === false
      ) {
        add('TECH-024', { target: a.url, status: other.http_status }, p);
        continue;
      }
      if (other.id !== p.id && other.facts && !other.facts.hreflang?.some((b) => key(b.url) === url))
        add('TECH-022', { target: a.url }, p);
      if (
        a.lang !== 'x-default' &&
        other.facts?.lang &&
        a.lang.split('-')[0] !== clean(other.facts.lang).split('-')[0]
      )
        add('TECH-025', { declared: a.lang, actual: other.facts.lang, target: a.url }, p);
    }
    if (!f.indexable) continue;
    for (const [map, k] of [
      [prefixes, clean(f.desc).length >= 120 ? clean(f.desc).slice(0, 120) : ''],
      [keywords, clean(f.focus)],
    ]) {
      if (!k) continue;
      const group = map.get(k) || [];
      group.push(p);
      map.set(k, group);
    }
  }
  for (const [map, id, label] of [
    [prefixes, 'ONPAGE-010', 'prefix'],
    [keywords, 'CONTENT-015', 'focus'],
  ])
    for (const [k, group] of map)
      if (group.length > 1) {
        for (const p of group) add(id, { [label]: k, matchingPages: group.length }, p);
      }
  const net = network ?? (await siteNetwork(root, discovery.robotsText));
  if (net.alternateStatus === 200 && Number(byUrl.get(key(root))?.http_status) === 200)
    add('TECH-041', { alternateStatus: 200 }, null, 'origin HEAD');
  if (net.unknownStatus === 200)
    add('TECH-045', { unknownPathStatus: 200 }, null, 'one generated missing-page HEAD');
  if (net.spf === false || net.dmarc === false)
    add('SEC-026', { spf: net.spf, dmarc: net.dmarc }, null, 'DNS TXT');
  const t = net.tls;
  if (t) {
    const days = Math.floor((Date.parse(t.validTo) - now) / 86400e3);
    if (days < 30 || /SELF_SIGNED/.test(t.authorizationError ?? ''))
      add('TECH-043', { daysToExpiry: days, trust: t.authorizationError }, null, 'TLS handshake');
    if (/^TLSv1(?:\.0|\.1)?$/.test(t.protocol)) {
      for (const id of ['TECH-044', 'SEC-018']) add(id, { protocol: t.protocol }, null, 'TLS handshake');
    }
    if (t.hostMismatch) add('SEC-019', { hostname: new URL(root).hostname }, null, 'certificate identity');
    if (days < 14) add('SEC-020', { daysToExpiry: days }, null, 'certificate expiry');
    if (t.stapled === false) add('SEC-027', { ocspStapled: false }, null, 'TLS handshake (requested OCSP)');
    if (t.alpn === 'http/1.1')
      add(
        'PERF-025',
        { negotiated: t.alpn, offered: ['h2', 'http/1.1'] },
        null,
        'TLS ALPN; HTTP/3 not tested',
      );
  }
  return { findings: out, network: net };
}

// When certificate validation itself prevents /robots.txt from loading, record
// handshake evidence on the failed scan. Never retry page HTTP with verification off.
export async function failedTransport(root) {
  const { owned } = await import('./common.mjs');
  if (!owned(root) || new URL(root).protocol !== 'https:')
    return { findings: [], network: { status: 'not measured' } };
  const { handshake } = await import('./network.mjs');
  const tls = await handshake(root, new URL(root).origin).catch(() => null);
  return auditSite({
    root,
    pages: [],
    discovery: { urls: [], maps: [], complete: false },
    network: { status: tls ? 'handshake only' : 'handshake unavailable', tls },
  });
}
