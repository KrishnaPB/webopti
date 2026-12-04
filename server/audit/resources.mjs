import robotsParser from 'robots-parser';
import { absolute, owned } from './common.mjs';
import { observe, permitted } from './network.mjs';
// Read only assets/links actually declared by the page. No guessed files or paths.
export async function resources($, url, robotsText, withinBudget, request = observe) {
  const out = {
    status: 'not sampled',
    assets: [],
    css: [],
    scripts: [],
    external: [],
    og: null,
    fonts: [],
    maps: [],
    nestedImport: false,
  };
  if (!owned(url) || !withinBudget) return out;
  const origin = new URL(url).origin,
    policy = robotsParser(origin + '/robots.txt', robotsText);
  const externalPolicies = new Map();
  const cache = new Map();
  let remaining = 18;
  let errors = 0;
  async function read(raw, method = 'GET', allowExternal = false) {
    const u = absolute(raw, url);
    if (!u) return null;
    const external = new URL(u).origin !== origin;
    if (external && (!allowExternal || process.env.WEBOPTI_EXTERNAL_LINKS !== '1')) return null;
    if (external) {
      const o = new URL(u).origin;
      if (!externalPolicies.has(o)) {
        if (remaining-- <= 0) return null;
        const r = await request(o + '/robots.txt', { limit: 262144, timeout: 2500 }).catch(() => null);
        const allowed = r && (r.status === 404 || r.status === 410 || r.status === 200);
        externalPolicies.set(
          o,
          allowed ? robotsParser(o + '/robots.txt', r.status === 200 ? r.body.toString('utf8') : '') : null,
        );
      }
      const other = externalPolicies.get(o);
      if (!other || !permitted(other, u)) return null;
    } else if (!permitted(policy, u)) return null;
    const key = method + ':' + u;
    if (cache.has(key)) return cache.get(key);
    if (remaining-- <= 0) return null;
    const r = await request(u, { method, localOrigin: origin, timeout: 2500 }).catch(() => null);
    if (!r) errors++;
    cache.set(key, r);
    return r;
  }
  const sheets = $('link[rel~=stylesheet][href]').toArray().slice(0, 4);
  for (const el of sheets) {
    const r = await read($(el).attr('href'));
    if (r?.status !== 200 || !/css/i.test(r.headers['content-type'] ?? '')) continue;
    const text = r.body.toString();
    out.css.push({ url: r.url, text });
    out.assets.push({ headers: r.headers, type: 'css', bytes: r.bytes });
  }
  for (const el of $('script[src]').toArray().slice(0, 3)) {
    const r = await read($(el).attr('src'));
    if (r?.status !== 200 || !/javascript|ecmascript/i.test(r.headers['content-type'] ?? '')) continue;
    out.scripts.push({ url: r.url, text: r.body.toString() });
    out.assets.push({ headers: r.headers, type: 'js', bytes: r.bytes });
  }
  for (const s of [...out.css, { url, text: $('style').text() }]) {
    const target = s.text.match(/@import\s+(?:url\(\s*)?["']?([^\s;)"']+)/i)?.[1];
    if (target) {
      const r = await read(absolute(target, s.url));
      if (r?.status === 200 && /@import\s/i.test(r.body.toString())) out.nestedImport = true;
    }
    for (const m of [
      ...s.text.matchAll(/url\(\s*["']?([^)'"\s]+\.(?:woff2?|ttf|otf)(?:\?[^)'"\s]*)?)/gi),
    ].slice(0, 3)) {
      const r = await read(absolute(m[1], s.url), 'HEAD');
      if (r?.status === 200) out.fonts.push({ bytes: Number(r.headers['content-length']) || null });
    }
  }
  for (const s of [...out.css, ...out.scripts]) {
    const map = s.text.match(/[#@]\s*sourceMappingURL=([^\s*]+)/)?.[1];
    if (map) {
      const r = await read(absolute(map, s.url), 'HEAD');
      if (r?.status === 200 && !/html/i.test(r.headers['content-type'] ?? ''))
        out.maps.push(new URL(r.url).pathname);
    }
  }
  const img = $('meta[property="og:image"]').attr('content');
  if (img) {
    const r = await read(img, 'HEAD', true);
    if (r) out.og = r.status;
  }
  const ext = [
    ...new Set(
      $('a[href]')
        .toArray()
        .map((el) => absolute($(el).attr('href'), url))
        .filter((u) => u && new URL(u).origin !== origin),
    ),
  ];
  for (const u of ext.slice(0, 3)) {
    const r = await read(u, 'HEAD', true);
    if (r) out.external.push({ host: new URL(u).hostname, status: r.status });
  }
  out.status = `sampled (${cache.size} requests, ${errors} unavailable)`;
  return out;
}
