import * as cheerio from 'cheerio';
import { absolute, clean, finding, owned, sampled, sensitivePath } from './common.mjs';
import { resources } from './resources.mjs';
import { providers } from './providers.mjs';
const dictionaries = new Map();
const locales = {
  en: () => import('dictionary-en'),
  de: () => import('dictionary-de'),
  fr: () => import('dictionary-fr'),
  es: () => import('dictionary-es'),
  pt: () => import('dictionary-pt'),
  it: () => import('dictionary-it'),
};
async function misspellings(text, lang) {
  const locale = clean(lang).split('-')[0];
  if (!Object.hasOwn(locales, locale) || process.env.WEBOPTI_SPELLCHECK !== '1') return null;
  if (!dictionaries.has(locale))
    dictionaries.set(
      locale,
      Promise.all([import('nspell'), locales[locale]()]).then(([n, d]) => n.default(d.default)),
    );
  const spell = await dictionaries.get(locale);
  const words = [...new Set(text.normalize('NFC').match(/\p{L}{4,28}/gu) ?? [])]
    .filter((w) => w === w.toLocaleLowerCase(locale))
    .slice(0, 400);
  return words
    .filter((w) => !spell.correct(w))
    .slice(0, 3)
    .map((w) => ({ word: w, suggestion: w.length < 19 ? (spell.suggest(w)[0] ?? null) : null }));
}
const typeIs = (n, re) => [n?.['@type']].flat().some((t) => re.test(t));
function schemaNodes($) {
  const nodes = [];
  function walk(n) {
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (!n || typeof n !== 'object') return;
    if (n['@type']) nodes.push(n);
    if (n['@graph']) walk(n['@graph']);
  }
  for (const e of $('script[type="application/ld+json"]').toArray())
    try {
      walk(JSON.parse($(e).text()));
    } catch {
      /* parse failures belong to ONPAGE-031 */
    }
  return nodes;
}
export async function auditPage(input, deps = {}) {
  const {
    url,
    html,
    status,
    headers: h = {},
    robotsText = '',
    depth = 0,
    withinBudget = false,
    config = {},
  } = input;
  const parseErrors = new Set();
  const $ = cheerio.load(html, {
      onParseError: (e) => {
        if (e.code !== 'missing-doctype') parseErrors.add(e.code);
      },
    }),
    u = new URL(url),
    indexable =
      status === 200 &&
      !/noindex|\bnone\b/i.test(
        ($('meta[name=robots]').attr('content') || '') + ' ' + (h['x-robots-tag'] || ''),
      );
  const desc = $('meta[name=description]').attr('content') || '',
    lang = $('html').attr('lang') || '';
  const canonical = absolute($('link[rel~=canonical]').attr('href'), url);
  const focus = clean(
    config.focusKeywords?.[u.pathname] ||
      $('meta[name="focus-keyword"]').attr('content') ||
      config.focusKeyword,
  ).slice(0, 160);
  const hreflang = $('link[hreflang][href]')
    .toArray()
    .slice(0, 100)
    .map((e) => ({ lang: clean($(e).attr('hreflang')), url: absolute($(e).attr('href'), url) }))
    .filter((x) => x.url);
  const findings = [],
    push = (id, evidence, source = 'HTML') => findings.push(finding(id, source, evidence));
  if (parseErrors.size) push('BP-009', { parseErrors: sampled(...parseErrors) }, 'HTML5 parser');
  const links = $('a[href]')
    .toArray()
    .map((e) => ({
      url: absolute($(e).attr('href'), url),
      text: clean($(e).text() || $(e).attr('aria-label') || $(e).find('img').attr('alt')),
    }))
    .filter((l) => l.url);
  const sensitive = links.filter(
    (l) => new URL(l.url).origin === u.origin && sensitivePath(new URL(l.url).pathname),
  );
  if (sensitive.length)
    push(
      'SEC-024',
      { linkedPaths: sampled(sensitive.map((l) => new URL(l.url).pathname)), confirmedExposure: false },
      'HTML reference only; sensitive target not fetched',
    );
  const variants = new Map(),
    hosts = new Set([u.hostname]);
  let genericExternal = 0;
  for (const l of links) {
    const t = new URL(l.url);
    if (t.hostname.replace(/^www\./, '') === u.hostname.replace(/^www\./, '')) hosts.add(t.hostname);
    if (t.origin !== u.origin) {
      if (!l.text || /^(here|click here|read more|link)$/.test(l.text)) genericExternal++;
      continue;
    }
    const key =
      t.pathname
        .toLowerCase()
        .replace(/\/index\.html?$/, '/')
        .replace(/\/$/, '') + t.search;
    const set = variants.get(key) || new Set();
    set.add(t.pathname + t.search);
    variants.set(key, set);
  }
  const duplicate = [...variants.values()].find((v) => v.size > 1);
  if (duplicate) push('TECH-034', { variants: sampled(...duplicate) });
  if (hosts.size > 1) push('TECH-035', { linkedHosts: [...hosts] });
  if (indexable && u.search && !canonical) push('TECH-038', { parameterCount: u.searchParams.size });
  if (depth > 6 && /calendar|filter|(?:[?&]page=.*[&]sort=)/i.test(u.pathname + u.search))
    push('TECH-040', { depth, pattern: 'deep faceted URL' }, 'crawl heuristic');
  const httpCanon = (h.link || '').split(/,(?=\s*<)/).find((s) => /\brel\s*=\s*["']?canonical\b/i.test(s));
  const headerTarget = absolute(httpCanon?.match(/<([^>]+)>/)?.[1], url);
  if (headerTarget && canonical && headerTarget !== canonical)
    push('TECH-046', { html: canonical, header: headerTarget }, 'HTML + Link header');
  if (
    $(
      'span h1,span h2,span h3,strong h1,strong h2,h1[role=presentation],h2[role=presentation],h3[role=presentation]',
    ).length
  )
    push('ONPAGE-016', { pattern: 'presentational or inline heading' });
  if (/^\/(?:\d+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/(?:\d+))*\/?$/i.test(u.pathname))
    push('ONPAGE-019', { path: u.pathname });
  if (focus && ![$('title').text(), $('h1').first().text(), desc].some((s) => clean(s).includes(focus)))
    push('ONPAGE-034', { focus });
  const nodes = schemaNodes($);
  const invalid = [];
  for (const n of nodes) {
    for (const key of ['datePublished', 'dateModified'])
      if (
        key in n &&
        (typeof n[key] !== 'string' ||
          !/^\d{4}-\d\d-\d\d/.test(n[key]) ||
          !Number.isFinite(Date.parse(n[key])))
      )
        invalid.push(key);
    if (typeIs(n, /Article/i) && n.headline != null && typeof n.headline !== 'string')
      invalid.push('headline');
    if (typeIs(n, /Product/i) && n.offers != null && typeof n.offers !== 'object') invalid.push('offers');
  }
  if (invalid.length)
    push('ONPAGE-033', { invalidProperties: sampled(invalid) }, 'local JSON-LD type/date validation');
  if (status === 200 && !h.etag && !h['last-modified'] && !/no-store/i.test(h['cache-control'] || ''))
    push('PERF-014', { missing: ['ETag', 'Last-Modified'] }, 'HTTP headers');
  if (input.httpVersion === '1.1' && !h['content-length'] && !h['transfer-encoding'] && status === 200)
    push('PERF-035', { httpVersion: input.httpVersion }, 'HTTP framing');
  if (
    u.protocol === 'http:' &&
    ($('input[type=password]').length || /\bBasic\b/i.test(h['www-authenticate'] || ''))
  )
    push('SEC-022', {
      transport: 'http',
      kind: $('input[type=password]').length ? 'password input' : 'Basic challenge',
    });
  if (
    u.pathname.endsWith('/') &&
    /^index of\s+\//i.test($('title').text()) &&
    /^index of\s+\//i.test($('h1').text())
  )
    push('SEC-023', { pattern: 'autoindex title and heading' });
  if (
    $('[aria-invalid=true]')
      .toArray()
      .some((e) => !$(e).attr('aria-describedby') && !$(e).attr('aria-errormessage')) &&
    !$('[role=alert],[aria-live]').length
  )
    push('A11Y-015', { pattern: 'invalid control without error announcement' });
  const unreserved = $('img')
    .toArray()
    .filter(
      (e) => !($(e).attr('width') && $(e).attr('height')) && !/aspect-ratio/i.test($(e).attr('style') || ''),
    ).length;
  if (unreserved) push('BP-006', { images: unreserved }, 'HTML size reservation heuristic');
  if (/^(ar|fa|he|ur)(-|$)/i.test(lang) && !$('html').attr('dir')) push('BP-008', { lang });
  if (
    u.protocol === 'https:' &&
    !/\bupgrade-insecure-requests\b/i.test(
      [h['content-security-policy'], $('meta[http-equiv="Content-Security-Policy" i]').attr('content')].join(
        ';',
      ),
    )
  )
    push('BP-014', { directive: 'upgrade-insecure-requests' }, 'CSP');
  const maxPara = $('p')
    .toArray()
    .reduce((m, e) => Math.max(m, ($(e).text().match(/\S+/g) || []).length), 0);
  if (maxPara > 150) push('CONTENT-005', { words: maxPara });
  const article = nodes.find((n) => typeIs(n, /Article|BlogPosting/i));
  if (article || $('article').length) {
    const published =
      article?.datePublished ||
      $('meta[property="article:published_time"]').attr('content') ||
      $('article time[datetime]').first().attr('datetime');
    const modified =
      article?.dateModified ||
      $('meta[property="article:modified_time"]').attr('content') ||
      $('[itemprop=dateModified]').length;
    const cutoff = new Date(input.now ?? Date.now());
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 24);
    if (!modified && Date.parse(published) < cutoff) push('CONTENT-009', { published });
    if (!article?.author && !$('[rel~=author],[itemprop=author],.byline,meta[name=author]').length)
      push('CONTENT-014', { kind: 'article' });
  }
  if (genericExternal) push('CONTENT-012', { links: genericExternal });
  const text = $('body').clone();
  text.find('script,style,code,pre').remove();
  const misspelled = await misspellings(text.text(), lang);
  if (misspelled?.length)
    push('CONTENT-013', { review: misspelled }, `${lang} Hunspell dictionary; candidates for review`);
  const obs = await (deps.resources || resources)($, url, robotsText, withinBudget);
  const css = [
    ...$('style')
      .toArray()
      .map((e) => $(e).text()),
    ...obs.css.map((x) => x.text),
  ];
  const fonts = css.flatMap((t) => [...t.matchAll(/@font-face\s*\{([^}]+)\}/gi)].map((m) => m[1]));
  if (fonts.some((x) => !/font-display\s*:\s*(swap|optional|fallback)/i.test(x)))
    push('PERF-018', { faces: fonts.length }, 'observed CSS');
  const families = new Set(
    fonts.map((s) => s.match(/font-family\s*:\s*([^;}]+)/i)?.[1]?.trim()).filter(Boolean),
  );
  if (families.size > 3 || obs.fonts.some((f) => f.bytes > 100000))
    push(
      'PERF-019',
      { families: families.size, maxObservedBytes: Math.max(0, ...obs.fonts.map((f) => f.bytes || 0)) },
      'observed CSS / font headers',
    );
  const notMin = [...obs.css, ...obs.scripts].filter(
    (s) =>
      s.text.length > 2048 && (s.text.match(/(?:\n\s*| {2,})/g) || []).join('').length / s.text.length > 0.15,
  );
  if (notMin.length)
    push(
      'PERF-023',
      { assets: sampled(notMin.map((s) => new URL(s.url).pathname)) },
      'sampled CSS/JS whitespace heuristic',
    );
  if (
    obs.assets.length &&
    obs.assets.every(
      (a) =>
        !['age', 'via', 'cf-cache-status', 'x-cache', 'x-served-by', 'cdn-cache-control'].some(
          (k) => k in a.headers,
        ),
    )
  )
    push('PERF-026', { sampledAssets: obs.assets.length }, 'no edge header observed; not proof of no CDN');
  const cacheSamples = obs.assets.map((a) => ({ type: a.type, policy: a.headers['cache-control'] || '' }));
  const noStore = cacheSamples.filter((a) => /(?:^|,)\s*no-store\b/i.test(a.policy));
  const shortCache = cacheSamples.filter((a) => {
    if (/\b(?:private|no-store)\b/i.test(a.policy)) return false;
    const age = Number(a.policy.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i)?.[1] || 0);
    return age < 30 * 86400;
  });
  if (noStore.length) push('PERF-029', { assets: noStore.slice(0, 5) }, 'sampled CSS/JS cache headers');
  if (shortCache.length) push('PERF-013', { assets: shortCache.slice(0, 5) }, 'sampled CSS/JS cache headers');
  if (obs.nestedImport)
    push('PERF-027', { pattern: 'imported stylesheet contains another import' }, 'sampled CSS');
  if (
    !css.slice(0, $('style').length).join('').trim() &&
    obs.css.some((s) => s.text.length > 16000) &&
    $('head link[rel~=stylesheet]:not([media]),head link[rel~=stylesheet][media=all]').length
  )
    push('PERF-028', { pattern: 'large blocking CSS, no inline style' }, 'HTML + sampled CSS');
  const inlineJs = $('script:not([src])').text();
  if (
    config.pwa === true &&
    obs.scripts.length === $('script[src]').length &&
    !/serviceWorker\s*\.\s*register/.test([inlineJs, ...obs.scripts.map((s) => s.text)].join('\n'))
  )
    push('PERF-037', { scope: 'no registration in observed page scripts' }, 'static registration heuristic');
  if (obs.external.some((e) => e.status === 404 || e.status === 410 || e.status >= 500))
    push(
      'TECH-030',
      { targets: obs.external.filter((e) => e.status === 404 || e.status === 410 || e.status >= 500) },
      'external HEAD sample',
    );
  if (obs.og === 404 || obs.og === 410 || obs.og >= 500)
    push('ONPAGE-029', { status: obs.og }, 'og:image HEAD');
  if (obs.maps.length)
    push('BP-007', { referencedMaps: sampled(obs.maps) }, 'declared source map; HEAD only');
  const browser = deps.layout
    ? await deps.layout()
    : withinBudget && owned(url) && process.env.CHROME_BIN
      ? await (
          await import('./browser.mjs')
        ).layout(
          html,
          obs.css.map((s) => s.text),
          url,
        )
      : { status: 'not requested' };
  const measuredRules = [];
  if (browser.status === 'measured') {
    const add = (id, key, when) => {
      if (when) push(id, { [key]: browser[key], viewport: 375 }, 'Chromium mobile snapshot');
    };
    const mapping = {
      'image-alt': 'A11Y-001',
      'color-contrast': 'A11Y-002',
      label: 'A11Y-003',
      'select-name': 'A11Y-003',
      'html-has-lang': 'A11Y-005',
      'aria-roles': 'A11Y-007',
      'aria-valid-attr': 'A11Y-007',
      'aria-valid-attr-value': 'A11Y-007',
      'aria-required-attr': 'A11Y-007',
      'duplicate-id-aria': 'A11Y-008',
      'link-name': 'A11Y-010',
      'video-caption': 'A11Y-014',
      'aria-hidden-focus': 'A11Y-018',
      'frame-title': 'BP-013',
    };
    const grouped = new Map();
    for (const v of browser.violations) {
      const id = mapping[v.id];
      if (!id) continue;
      if (!grouped.has(id)) grouped.set(id, []);
      grouped.get(id).push(v);
    }
    for (const [id, violations] of grouped) {
      measuredRules.push(id);
      push(id, { violations }, 'axe-core (mobile snapshot)');
    }
    add(
      'A11Y-012',
      'reducedAnimations',
      browser.animations > 0 && browser.reducedAnimations >= browser.animations,
    );
    add('A11Y-013', 'undersized', browser.undersized);
    add('MOBILE-002', 'smallCrowded', browser.smallCrowded);
    add('MOBILE-003', 'bodyFontPx', browser.bodyFontPx < 12);
    add('MOBILE-004', 'scrollWidth', browser.scrollWidth > (browser.layoutWidth ?? 375));
    add('MOBILE-005', 'wide', browser.wide);
    add('MOBILE-006', 'overlays', browser.overlays);
    add('MOBILE-007', 'hover', browser.hover);
    add('MOBILE-010', 'smallInputs', browser.smallInputs);
  }
  const { lab, field, labStatus, fieldStatus } = await (deps.providers || providers)(url, withinBudget);
  // These IDs have static risk checks too. A measured finding gets its own
  // metric, source and severity, not the fallback's heuristic title.
  const labTiming = {
    lcpMs: ['LCP', 4000, 'warning', 'critical'],
    cls: ['CLS', 0.25, 'warning', 'critical'],
    tbtMs: ['TBT', 600, 'warning', 'critical'],
    fcpMs: ['FCP', 3000, 'warning', 'critical'],
    speedIndexMs: ['Speed Index', 5800, 'notice', 'warning'],
  };
  if (lab) {
    for (const [id, key, threshold, below] of [
      ['PERF-001', 'lcpMs', 2500],
      ['PERF-002', 'cls', 0.1],
      ['PERF-003', 'tbtMs', 200],
      ['PERF-004', 'fcpMs', 1800],
      ['PERF-005', 'speedIndexMs', 3400],
      ['PERF-010', 'unusedCssBytes', 100000],
      ['PERF-011', 'unusedJsBytes', 150000],
      ['PERF-021', 'thirdPartyRatio', 0.3],
      ['PERF-033', 'longestTaskMs', 200],
      ['A11Y-019', 'accessibility', 80, true],
      ['BP-015', 'best-practices', 80, true],
      ['PERF-038', 'performance', 50, true],
      ['MOBILE-009', 'performance', 50, true],
      ['BP-003', 'consoleErrors', 0],
    ]) {
      if (!Number.isFinite(lab[key])) continue;
      measuredRules.push(id);
      if (below ? lab[key] < threshold : lab[key] > threshold) {
        push(id, { [key]: lab[key], threshold, device: lab.device }, lab.source);
        if (labTiming[key]) {
          const [metric, cut, moderate, poor] = labTiming[key];
          const unit = key === 'cls' ? '' : ' ms';
          const actual = Number(lab[key].toFixed(key === 'cls' ? 3 : 1));
          const f = findings.at(-1);
          f.title = `Mobile Lighthouse lab: ${metric} ${actual}${unit} exceeds ${threshold}${unit}`;
          f.severity = lab[key] > cut ? poor : moderate;
        }
      }
    }
  }
  if (field && (field.lcpMs > 2500 || field.inpMs > 200 || field.cls > 0.1))
    push('MOBILE-011', field, field.source);
  if (input.timings?.dnsMs > 300 || input.timings?.tcpMs > 500 || input.timings?.tlsMs > 500)
    push(
      'PERF-036',
      { dnsMs: input.timings.dnsMs, tcpMs: input.timings.tcpMs, tlsMs: input.timings.tlsMs },
      'fetch timing',
    );
  const sizes = input.imageBytes || [];
  if (sizes.some((n, i) => n > (i === 0 ? 200000 : 100000)))
    push('ONPAGE-025', { maxBytes: Math.max(...sizes) }, 'same-origin image HEAD');
  if (sizes[0] > 500000) push('PERF-034', { bytes: sizes[0] }, 'first image (hero candidate), HEAD');
  const unmeasured = {};
  if (browser.status !== 'measured') unmeasured.layout = browser.status;
  if (!lab) unmeasured.lab = labStatus;
  if (!field) unmeasured.field = fieldStatus;
  if (!obs.external.length) unmeasured.externalLinks = 'No allowed external HEAD response in sample';
  if (!obs.assets.length) unmeasured.externalCssJs = 'No sampled first-party asset response';
  return {
    findings,
    measuredRules,
    facts: { hreflang, indexable, focus, desc, lang, canonical },
    measurements: {
      at: new Date().toISOString(),
      unmeasured,
      resources: obs.status,
      browser: browser.status,
      axe: browser.axe ?? null,
      spellcheck: misspelled === null ? 'not requested or unsupported language' : 'sampled',
      labStatus,
      fieldStatus,
      lab,
      field,
    },
  };
}
