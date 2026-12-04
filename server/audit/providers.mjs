// Normalize provider JSON at the boundary. Absent / null is never a score of zero.
import { owned } from './common.mjs';
import { localLab } from './lighthouse-file.mjs';
import { addressFor } from './network.mjs';
const number = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
export function fromLighthouse(lhr, source = 'Lighthouse (PageSpeed Insights)') {
  if (!lhr || lhr.runtimeError || !lhr.audits) return null;
  const metric = (id) => number(lhr.audits[id]?.numericValue);
  const score = (id) => {
    const v = number(lhr.categories?.[id]?.score);
    return v === null ? null : Math.round(v * 100);
  };
  const requests = lhr.audits['network-requests']?.details?.items;
  let thirdPartyRatio = null;
  if (Array.isArray(requests) && lhr.finalDisplayedUrl) {
    let total = 0,
      external = 0;
    const host = new URL(lhr.finalDisplayedUrl).hostname;
    for (const r of requests) {
      try {
        if (!/^https?:/.test(r.url) || !Number.isFinite(r.transferSize)) continue;
        total += r.transferSize;
        if (new URL(r.url).hostname !== host) external += r.transferSize;
      } catch {}
    }
    if (total) thirdPartyRatio = external / total;
  }
  const wasted = lhr.audits['unused-css-rules']?.details?.items;
  const tasks = lhr.audits['long-tasks']?.details?.items;
  const opportunities = Object.entries(lhr.audits)
    .filter(
      ([, a]) =>
        a?.details?.type === 'opportunity' &&
        (number(a.details.overallSavingsMs) > 0 || number(a.details.overallSavingsBytes) > 0),
    )
    .map(([id, a]) => ({
      id,
      estimatedSavingsMs: number(a.details.overallSavingsMs),
      estimatedSavingsBytes: number(a.details.overallSavingsBytes),
    }))
    .sort((a, b) => (b.estimatedSavingsMs ?? 0) - (a.estimatedSavingsMs ?? 0))
    .slice(0, 15);
  const report = {
    source,
    device: lhr.configSettings?.formFactor || 'mobile',
    capturedAt: lhr.fetchTime ?? null,
    lighthouseVersion: lhr.lighthouseVersion || null,
    ttfbMs: metric('server-response-time'),
    longestTaskMs: Array.isArray(tasks)
      ? tasks.reduce((m, t) => Math.max(m, number(t.duration) ?? 0), 0)
      : null,
    opportunities,
    lcpMs: metric('largest-contentful-paint'),
    cls: metric('cumulative-layout-shift'),
    fcpMs: metric('first-contentful-paint'),
    tbtMs: metric('total-blocking-time'),
    speedIndexMs: metric('speed-index'),
    performance: score('performance'),
    accessibility: score('accessibility'),
    'best-practices': score('best-practices'),
    unusedCssBytes: Array.isArray(wasted)
      ? wasted.reduce((s, r) => s + (number(r.wastedBytes) ?? 0), 0)
      : null,
    unusedJsBytes: Array.isArray(lhr.audits['unused-javascript']?.details?.items)
      ? lhr.audits['unused-javascript'].details.items.reduce((s, r) => s + (number(r.wastedBytes) ?? 0), 0)
      : null,
    thirdPartyRatio,
    consoleErrors: lhr.audits['errors-in-console']?.details?.items?.length ?? null,
  };
  return Object.entries(report).some(
    ([key, value]) => !['source', 'device', 'capturedAt'].includes(key) && Number.isFinite(value),
  )
    ? report
    : null;
}
export function fromCrux(record) {
  if (!record?.metrics || record.key?.formFactor !== 'PHONE' || !record.key?.url) return null;
  const p = (id) => {
    const v = record.metrics[id]?.percentiles?.p75;
    return v == null || v === '' ? null : number(Number(v));
  };
  const data = {
    source: 'CrUX URL-level p75',
    device: 'PHONE',
    period: record.collectionPeriod ?? null,
    lcpMs: p('largest_contentful_paint'),
    cls: p('cumulative_layout_shift'),
    inpMs: p('interaction_to_next_paint'),
  };
  return [data.lcpMs, data.cls, data.inpMs].every((x) => x === null) ? null : data;
}
export async function providers(raw, withinBudget, send = fetch, checkAddress = addressFor) {
  const u = new URL(raw);
  const result = { lab: null, field: null, labStatus: 'not configured', fieldStatus: 'not configured' };
  if (!owned(raw) || !withinBudget)
    return { ...result, labStatus: 'not requested', fieldStatus: 'not requested' };
  const local = await localLab(raw, process.env.WEBOPTI_LHR_DIR);
  if (local) {
    result.lab = fromLighthouse(local, 'Lighthouse (local report)');
    result.labStatus = result.lab ? 'measured (local)' : 'no data';
  }
  if (u.protocol !== 'https:' || u.search) return { ...result, fieldStatus: 'not requested' };
  if ((result.lab || !process.env.PSI_API_KEY) && !process.env.CRUX_API_KEY) return result;
  try {
    await checkAddress(raw);
  } catch {
    return { ...result, labStatus: result.lab ? result.labStatus : 'not public', fieldStatus: 'not public' };
  }
  async function get(endpoint, opts, parse) {
    try {
      const r = await send(endpoint, { ...opts, redirect: 'error', signal: AbortSignal.timeout(55000) });
      if (!r.ok) return [null, r.status === 404 ? 'no data' : `provider HTTP ${r.status}`];
      const data = parse(await r.json());
      return [data, data ? 'measured' : 'no data'];
    } catch {
      return [null, 'provider unavailable'];
    }
  }
  await Promise.all([
    (async () => {
      if (result.lab || !process.env.PSI_API_KEY) return;
      const q = new URLSearchParams({ url: raw, strategy: 'mobile' });
      for (const c of ['performance', 'accessibility', 'best-practices']) q.append('category', c);
      [result.lab, result.labStatus] = await get(
        `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`,
        { headers: { 'X-Goog-Api-Key': process.env.PSI_API_KEY } },
        (r) => fromLighthouse(r.lighthouseResult),
      );
    })(),
    (async () => {
      if (!process.env.CRUX_API_KEY) return;
      [result.field, result.fieldStatus] = await get(
        'https://chromeuxreport.googleapis.com/v1/records:queryRecord',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.CRUX_API_KEY },
          body: JSON.stringify({ url: raw, formFactor: 'PHONE' }),
        },
        (r) => (r.record?.key?.url === raw ? fromCrux(r.record) : null),
      );
    })(),
  ]);
  return result;
}
