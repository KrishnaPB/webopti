import robotsParser from 'robots-parser';
import { SaxesParser } from 'saxes';
import { gunzipSync } from 'node:zlib';
import { absolute } from './common.mjs';
import { observe, permitted } from './network.mjs';

// Parse XML strictly, without resolving entities or loading external documents. Count
// entries even after the crawl's URL budget; the 50k limit is per sitemap, not per site.
export function parseMap(xml, url, origin) {
  const stack = [],
    parser = new SaxesParser({ xmlns: true }),
    entries = [],
    children = [];
  let kind = '',
    text = '',
    loc = '',
    date = '',
    dated = 0,
    first = null,
    uniform = true,
    future = null,
    count = 0,
    truncated = false;
  parser.on('doctype', () => {
    throw Error('DOCTYPE is not allowed in a sitemap');
  });
  parser.on('opentag', (t) => {
    stack.push(t.local);
    text = '';
    if (stack.length === 1) {
      kind = t.local;
      if (!['urlset', 'sitemapindex'].includes(kind)) throw Error('Not a sitemap');
    }
  });
  const add = (t) => {
    if (stack.at(-1) === 'loc' || stack.at(-1) === 'lastmod') text = (text + t).slice(0, 4096);
  };
  parser.on('text', add);
  parser.on('cdata', add);
  parser.on('closetag', () => {
    const name = stack.pop();
    if (stack.length === 2) {
      if (name === 'loc') loc = text.trim();
      if (name === 'lastmod') date = text.trim();
    }
    if (
      stack.length === 1 &&
      ((kind === 'urlset' && name === 'url') || (kind === 'sitemapindex' && name === 'sitemap'))
    ) {
      const u = absolute(loc, url);
      if (u && new URL(u).origin === origin) {
        const list = kind === 'urlset' ? entries : children;
        const cap = kind === 'urlset' ? 20000 : 32;
        if (list.length < cap) list.push(u);
        else truncated = true;
      }
      count++;
      if (date) {
        dated++;
        first ??= date;
        uniform &&= date === first;
        if (Date.parse(date) > Date.now() + 86400e3) future = date;
      }
      loc = '';
      date = '';
    }
    text = '';
  });
  parser.write(xml).close();
  return {
    kind,
    entries,
    children,
    truncated,
    map: { url, count, uniform: count >= 2 && dated === count && uniform, future },
  };
}
export async function discover(root, request = observe, { homeOnly = false } = {}) {
  const origin = new URL(root).origin;
  async function read(url, limit, policy) {
    for (let i = 0; i < 4; i++) {
      if (!url || new URL(url).origin !== origin || !permitted(policy, url)) return null;
      try {
        const r = await request(url, { localOrigin: origin, limit });
        if (r.status >= 300 && r.status < 400 && r.headers?.location) {
          url = absolute(r.headers.location, url);
          continue;
        }
        return r;
      } catch {
        return null;
      }
    }
    return null;
  }
  const robotsUrl = origin + '/robots.txt';
  const r = await read(robotsUrl, 512 * 1024);
  const robotsStatus = r?.status ?? 0;
  // 404/410 is an absent policy. Do not crawl through a rate limit, transient failure, or access denial.
  if (robotsStatus !== 404 && robotsStatus !== 410 && !(robotsStatus >= 200 && robotsStatus < 300))
    throw Error(`robots.txt unavailable (status ${robotsStatus}); crawl deferred`);
  const robotsText = robotsStatus === 200 ? r.body.toString('utf8') : '';
  const robots = robotsParser(robotsUrl, robotsText);
  const queue = [
    ...robots.getSitemaps().map((url) => ({ url, required: true })),
    { url: origin + '/sitemap.xml' },
  ];
  const sub = new URL(root).pathname.replace(/\/$/, '');
  if (sub) queue.push({ url: origin + sub + '/sitemap.xml' });
  const seen = new Set(),
    urls = new Set(),
    maps = [];
  let complete = !homeOnly;
  for (let i = 0; !homeOnly && i < queue.length; i++) {
    const { url, required } = queue[i],
      sm = absolute(url, root);
    if (!sm || seen.has(sm)) continue;
    if (seen.size >= 16) {
      complete = false;
      break;
    }
    seen.add(sm);
    const f = await read(sm, 8 * 1024 * 1024, robots);
    if (f?.status !== 200) {
      if (required || !f || f.status >= 500) complete = false;
      continue;
    }
    let buf = f.body;
    try {
      if (buf[0] === 31 && buf[1] === 139) buf = gunzipSync(buf, { maxOutputLength: 8 * 1024 * 1024 });
      const m = parseMap(buf.toString('utf8'), sm, origin);
      if (m.truncated) complete = false;
      if (m.kind === 'sitemapindex') {
        queue.push(...m.children.map((url) => ({ url, required: true })));
        continue;
      }
      maps.push(m.map);
      for (const u of m.entries) {
        if (urls.size < 20000) urls.add(u);
        else complete = false;
      }
    } catch {
      if (required) complete = false;
    }
  }
  return {
    robotsText,
    robotsStatus,
    urls: [...urls],
    maps,
    complete,
    crawlDelay: robots.getCrawlDelay('WebOptiBot') ?? 0,
  };
}
