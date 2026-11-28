// WebOpti CLI:  node server/cli.mjs scan <url> [--max-pages N]
import { initSchema, run, query } from './db.mjs';
import { seedRules } from './rules-seed.mjs';
import { normalizeUrl } from './util.mjs';
import { startScan, subscribeScan } from './scan.mjs';

const args = process.argv.slice(2);
const cmd = args[0];
if (cmd !== 'scan' || !args[1]) {
  console.error('Usage: node server/cli.mjs scan <url> [--max-pages N]');
  process.exit(1);
}
const raw = args[1];
const maxPages = Number(args.includes('--max-pages') ? args[args.indexOf('--max-pages') + 1] : 500);

await initSchema();
await seedRules();
const n = normalizeUrl(raw);
let rows = await query('SELECT id FROM websites WHERE url_hash = ?', [n.hash]);
let siteId;
if (rows.length) siteId = rows[0].id;
else siteId = (await run('INSERT INTO websites (name, root_url, url_hash, crawl_config, status) VALUES (?,?,?,?,?)', [new URL(n.normalized).hostname, n.normalized, n.hash, JSON.stringify({ maxPages, maxDepth: 10, concurrency: 4 }), 'active'])).lastInsertRowid;

const { scanId } = await startScan(siteId, { trigger: 'cli', maxPages });
console.log(`▶ scan #${scanId} started for ${n.normalized}\n`);
await new Promise((resolve) => {
  const unsub = subscribeScan(scanId, (evt) => {
    if (evt.type === 'progress') process.stdout.write(`\r  crawled ${evt.committed} pages · failed ${evt.failed} · frontier ${evt.frontier}   `);
    else if (evt.type === 'page') { /* per-page noise suppressed */ }
    else if (evt.type === 'discovery') console.log(`  discovery: ${evt.sitemapUrls} sitemap URLs, robots HTTP ${evt.robotsStatus}`);
    else if (evt.type === 'completed') { console.log(`\n✔ done in ${(evt.durationMs / 1000).toFixed(1)}s — ${evt.pages} pages, score ${evt.composite} (${evt.grade})`); unsub(); resolve(); }
    else if (evt.type === 'failed') { console.error(`\n✖ failed: ${evt.message}`); unsub(); resolve(); }
  });
});

const pages = await query('SELECT url, http_status, score_composite FROM pages WHERE scan_id = ? ORDER BY score_composite ASC', [scanId]);
const issues = await query("SELECT rule_id, severity, title, (SELECT url FROM pages WHERE pages.id = issues.page_id) AS page FROM issues WHERE scan_id = ? ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END LIMIT 25", [scanId]);
console.log('\nPages:');
for (const p of pages) console.log(`  ${String(p.score_composite ?? '—').padStart(3)}  ${p.http_status}  ${p.url}`);
console.log('\nTop findings:');
for (const i of issues) console.log(`  [${i.severity.padEnd(8)}] ${i.rule_id.padEnd(12)} ${i.title}${i.page ? '  → ' + i.page : ''}`);
process.exit(0);
