// Report builders: printable HTML report + Optimization Pack ZIP (store-mode, CRC32).
import { esc } from './util.mjs';

// ---------- CRC32 + store-mode ZIP ----------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const dosTime = (d = new Date()) => ({ time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31), date: (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31) });

export function zipStore(entries) {
  const parts = [], central = [];
  let offset = 0;
  const { time, date } = dosTime();
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const crc = crc32(buf);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(buf.length, 18); local.writeUInt32LE(buf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, buf);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10); cd.writeUInt16LE(time, 12); cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(buf.length, 20); cd.writeUInt32LE(buf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(0, 38); cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, nameBuf]));
    offset += 30 + nameBuf.length + buf.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, cdBuf, end]);
}

// ---------- Optimization Pack ----------
export function buildOptimizationPack({ site, scan, issues, recsByIssue, pages, measurements=[] }) {
  const grade = scan.grade || '—';
  const sevCount = countSev(issues);
  const uniqueRules = new Map();
  for (const it of issues) if (!uniqueRules.has(it.rule_id)) uniqueRules.set(it.rule_id, []);
  for (const it of issues) uniqueRules.get(it.rule_id).push(it);

  const entries = [];
  entries.push({ name: 'README.md', data: packReadme({ site, scan, sevCount, grade, uniqueRules }) });
  entries.push({name:'measurements.json',data:JSON.stringify(measurements,null,2)});
  entries.push({ name: 'issues.json', data: JSON.stringify(issues.map(serializeIssue), null, 2) });

  let i = 0;
  for (const [ruleId, list] of [...uniqueRules.entries()].sort((a, b) => sevRank(a[0], b[0], issues))) {
    i++;
    const rec = recsByIssue.get(list[0].id);
    const sev = list[0].severity.toUpperCase();
    const slug = ruleId.toLowerCase();
    const md = [
      `# ${ruleId} — ${list[0].title}`,
      ``,
      `- **Severity:** ${sev}`,
      `- **Affected pages:** ${list.length}`,
      `- **Recommended fix:** ${rec?.fix_title || 'See docs'}`,
      `- **Effort:** ${rec?.effort || 'M'} · **Impact:** ${rec?.impact || 'medium'}`,
      ``,
      `## Why it matters`,
      `This finding affects ${list.length} page(s). Resolving it improves crawl efficiency,`,
      `rankings potential, user experience and/or security depending on the category.`,
      ``,
      `## Applicable pages`,
      ...list.slice(0, 50).map(x => `- ${x.page_url || 'site-wide'}${x.severity === 'critical' ? ' ⚠️' : ''}`),
      ``,
      rec?.snippets_json ? snippetsToMd(typeof rec.snippets_json === 'string' ? JSON.parse(rec.snippets_json) : rec.snippets_json) : (rec?.snippet ? '## Suggested fix\n```\n' + rec.snippet + '\n```' : ''),
      ``,
    ].join('\n');
    entries.push({ name: `fixes/${String(i).padStart(2, '0')}-${slug}.md`, data: md });
  }

  const okPages = (pages || []).filter(p => p.http_status === 200 && p.indexability === 'indexable').map(p => p.url);
  entries.push({ name: 'sitemap-suggested.xml', data: buildSitemap(okPages, site.root_url) });
  entries.push({ name: '_headers', data: [
    '/*',
    '  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: SAMEORIGIN',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    "  Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'self'",
  ].join('\n') });
  entries.push({ name: 'nginx-security.conf', data: NGINX_SNIPPET });
  entries.push({ name: '.htaccess', data: HTACCESS_SNIPPET });
  entries.push({ name: 'robots-suggested.txt', data: `User-agent: *\nAllow: /\nSitemap: ${originOf(site.root_url)}/sitemap.xml\n` });
  return zipStore(entries);
}

const NGINX_SNIPPET = `# WebOpti security + performance headers (nginx)
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
brotli on;
brotli_types text/plain text/css application/javascript application/json image/svg+xml;
location ~* \\.(js|css|png|jpe?g|webp|avif|woff2?)$ {
  add_header Cache-Control "public, max-age=31536000, immutable";
}
`;
const HTACCESS_SNIPPET = `# WebOpti security + performance defaults (.htaccess)
<IfModule mod_headers.c>
  Header set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" env=HTTPS
  Header set X-Content-Type-Options "nosniff"
  Header set X-Frame-Options "SAMEORIGIN"
  Header set Referrer-Policy "strict-origin-when-cross-origin"
</IfModule>
<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/css application/javascript application/json image/svg+xml
</IfModule>
`;

const countSev = (issues) => issues.reduce((a, i) => { a[i.severity] = (a[i.severity] || 0) + 1; return a; }, { critical: 0, warning: 0, notice: 0 });
const sevRank = (a, b, issues) => { const order = { critical: 0, warning: 1, notice: 2 }; const sa = order[issues.find(i => i.rule_id === a)?.severity] ?? 1; const sb = order[issues.find(i => i.rule_id === b)?.severity] ?? 1; return sa - sb; };
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

function serializeIssue(it) { const { detail, ...rest } = it; let d = null; try { d = typeof detail === 'string' ? JSON.parse(detail) : detail; } catch {} return { ...rest, detail: d }; }

function snippetsToMd(snippets) {
  const parts = ['## Multi-stack fixes', ''];
  for (const [stack, code] of Object.entries(snippets || {})) {
    if (typeof code !== 'string') continue;
    parts.push(`### ${stack}`, '```' + (stack === 'shell' ? 'bash' : stack === 'nginx' || stack === 'apache' ? 'nginx' : stack), code.replace(/```/g, "'''"), '```', '');
  }
  return parts.join('\n');
}

function buildSitemap(urls, rootUrl) {
  const origin = originOf(rootUrl);

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `  <url><loc>${esc(u)}</loc></url>`).join('\n') + `\n</urlset>\n`;
}

function packReadme({ site, scan, sevCount, grade, uniqueRules }) {
  const top = [...uniqueRules.entries()].slice(0, 10);
  return `# WebOpti — Optimization Pack
## ${site.name} (${site.root_url})
Scan #${scan.id} · Grade **${grade}** · Composite score **${scan.score_composite ?? '—'}** / 100

| Severity | Count |
|---|---|
| 🔴 Critical | ${sevCount.critical} |
| 🟠 Warning | ${sevCount.warning} |
| 🔵 Notice | ${sevCount.notice} |

Pages audited: ${scan.pages_count ?? '—'}

## How to use this pack
1. Work through \`fixes/\` in numbered order (critical → notice, highest penalty first).
2. Apply the web-server snippets (\`_headers\`, \`nginx-security.conf\`, \`.htaccess\`).
3. Ship the suggested \`sitemap-suggested.xml\` and \`robots-suggested.txt\`.
4. Re-run the scan — WebOpti verifies fixes automatically and closes resolved issues.

## AI-era honesty note
All findings are measured from the crawl of your site. Lighthouse-grade lab metrics
run when the PSI API key is configured (or the Node Lighthouse sidecar is deployed);
otherwise WebOpti reports its deterministic heuristic performance score.
`;
}

// ---------- Printable HTML report ----------
export function buildReportHtml({ site, scan, issues, pages, summary, recsByIssue }) {
  const sevCount = countSev(issues);
  const rows = issues.slice(0, 500).map(it => `<tr class="sev-${it.severity}"><td>${esc(it.rule_id)}</td><td>${esc(it.severity)}</td><td>${esc(it.category)}</td><td>${esc(it.title)}</td><td>${esc(it.page_url || 'site-wide')}</td></tr>`).join('');
  const pageRows = pages.slice(0, 200).map(p => `<tr><td>${esc(p.url)}</td><td>${p.http_status ?? ''}</td><td>${p.score_composite ?? ''}</td><td>${p.ttfb_ms ?? ''}</td><td>${Math.round((p.bytes || 0) / 1024)} KB</td><td>${p.word_count ?? ''}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>WebOpti Report — ${esc(site.name)}</title>
<style>:root{color-scheme:light}body{font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f5f5f4;color:#1c1917}
.wrap{max-width:1080px;margin:0 auto;padding:2rem}h1{font-size:1.6rem}h2{font-size:1.1rem;margin-top:2rem;border-bottom:2px solid #e7e5e4;padding-bottom:.4rem}
.card{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:1.25rem;margin:1rem 0}
.grade{font-size:3.5rem;font-weight:800;line-height:1}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.75rem}
.stat b{display:block;font-size:1.5rem}
table{border-collapse:collapse;width:100%;font-size:.8rem}th,td{border-bottom:1px solid #e7e5e4;padding:.4rem .5rem;text-align:left}
.sev-critical td:first-child{color:#dc2626;font-weight:700}.sev-warning td:first-child{color:#d97706;font-weight:700}.sev-notice td:first-child{color:#0284c7}
@media print{.noprint{display:none}}</style><script defer src="/assets/js/report.js"></script></head>
<body><div class="wrap">
<p class="noprint"><button data-print-report>🖨️ Print / Save as PDF</button></p>
<h1>WebOpti Site Report — ${esc(site.name)}</h1>
<p>${esc(site.root_url)} · Scan #${scan.id} · ${new Date(scan.finished_at || Date.now()).toUTCString()}</p>
<div class="card grid">
  <div class="stat"><div class="grade">${esc(scan.grade || '—')}</div>Composite grade</div>
  <div class="stat"><b>${scan.score_composite ?? '—'}</b>Composite / 100</div>
  <div class="stat"><b>${scan.pages_count ?? pages.length}</b>Pages audited</div>
  <div class="stat"><b style="color:#dc2626">${sevCount.critical}</b>Critical</div>
  <div class="stat"><b style="color:#d97706">${sevCount.warning}</b>Warnings</div>
  <div class="stat"><b style="color:#0284c7">${sevCount.notice}</b>Notices</div>
</div>
<h2>Category scores</h2><div class="card grid">${['performance','technical','onpage','security','accessibility','best_practices','content','mobile'].map(c => `<div class="stat"><b>${scan['score_' + c] ?? '—'}</b>${c.replace('_',' ')}</div>`).join('')}</div>
<h2>Findings (${issues.length})</h2>
<div class="card"><table><thead><tr><th>Rule</th><th>Sev</th><th>Category</th><th>Issue</th><th>Page</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No issues — clean bill of health 🎉</td></tr>'}</tbody></table></div>
<h2>Pages</h2>
<div class="card"><table><thead><tr><th>URL</th><th>Status</th><th>Score</th><th>TTFB ms</th><th>Weight</th><th>Words</th></tr></thead><tbody>${pageRows}</tbody></table></div>
<p style="color:#78716c">Generated by WebOpti · findings measured from this scan · lab performance is heuristic unless PSI/Lighthouse sidecar is configured.</p>
</div></body></html>`;
}
