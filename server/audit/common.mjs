import { CATALOG } from '../analyse/catalog.mjs';
const rules = new Map(CATALOG.map(([id, , title, severity]) => [id, { title, severity }]));
export const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
export function absolute(value, base) {
  if (!value) return null;
  try {
    const u = new URL(value, base);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.href.length > 2048)
      return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}
export function finding(ruleId, source, evidence, pageId = null) {
  const rule = rules.get(ruleId);
  if (!rule) throw Error(`Unknown rule ${ruleId}`);
  return { ruleId, ...rule, pageId, detail: { source, ...evidence } };
}
export function owned(url) {
  // Operator-controlled exact origins, deliberately not configurable through the HTTP API.
  return (process.env.WEBOPTI_AUDIT_ORIGINS || '')
    .split(',')
    .map((x) => x.trim())
    .includes(new URL(url).origin);
}
export const sampled = (...values) => [...new Set(values.flat().filter(Boolean))].slice(0, 5);

// Never download secrets. Only report a link that was already present in the HTML.
export function sensitivePath(path) {
  try {
    return /(?:^|\/)(?:\.git(?:\/|$)|\.env(?:\.|\/|$)|backup\.zip$)/i.test(decodeURIComponent(path));
  } catch {
    return true;
  }
}

export function fullCrawl(raw) {
  const u = new URL(raw);
  return (
    owned(raw) ||
    (['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname) &&
      (process.env.WEBOPTI_ALLOW_PRIVATE === '1' ||
        (u.origin === (process.env.WEBOPTI_ORIGIN || `http://127.0.0.1:${process.env.PORT || 8080}`) &&
          u.pathname === '/demo-site/')))
  );
}
