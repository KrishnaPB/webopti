// URL normalization + hashing shared across the crawler and rules.
import { createHash } from 'node:crypto';
export function normalizeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return { hash: createHash('sha256').update(raw).digest('hex'), normalized: raw, url: raw }; }
  u.hash = '';                                   // strip fragments
  u.hostname = u.hostname.toLowerCase();
  u.protocol = u.protocol.toLowerCase();
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  // drop tracking params, sort the rest
  const drop = /^(utm_|gclid|fbclid|mc_cid|mc_eid|sessionid|sid|phpsessid|_ga)/i;
  for (const k of [...u.searchParams.keys()]) if (drop.test(k)) u.searchParams.delete(k);
  const pairs = [...u.searchParams.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  u.search = pairs.length ? '?' + pairs.map(([k, v]) => `${k}=${v}`).join('&') : '';
  // trailing slash policy: keep path as-is except root stays '/'
  if (u.pathname === '') u.pathname = '/';
  // collapse directory index files to their directory (duplicate-content guard, on by default)
  if (process.env.WEBOPTI_COLLAPSE_INDEX !== '0') {
    u.pathname = u.pathname.replace(/\/(index)(\.(html?|php|aspx?|jsp))?$/i, '/');
  }
  const normalized = u.toString();
  return { normalized, url: normalized, hash: createHash('sha256').update(normalized).digest('hex') };
}
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const wordCount = (text) => (text.match(/\S+/g) || []).length;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
