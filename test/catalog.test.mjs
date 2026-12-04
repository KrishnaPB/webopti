// Rule catalog integrity + report/pack synthesis checks (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, CATEGORY_WEIGHTS, SEV_PENALTY, gradeFor } from '../server/analyse/catalog.mjs';
import { rankFixes } from '../server/audit/ranking.mjs';
import { fixFor, FIX_TEMPLATES } from '../server/analyse/fixes.mjs';
import { zipStore, buildOptimizationPack } from '../server/report.mjs';

const SEVERITIES = new Set(['critical', 'warning', 'notice']);
const EFFORTS = new Set(['S', 'M', 'L', 'XL']);
const CATEGORIES = new Set(Object.keys(CATEGORY_WEIGHTS));

test('catalog has no duplicate rule ids and every rule is well-formed', () => {
  const ids = new Set();
  for (const r of CATALOG) {
    const [id, category, name, severity, weight, effort, fixType, implemented] = r;
    assert.ok(id && typeof id === 'string', 'id required');
    assert.ok(!ids.has(id), `duplicate rule id ${id}`);
    ids.add(id);
    assert.ok(CATEGORIES.has(category), `${id}: unknown category ${category}`);
    assert.ok(typeof name === 'string' && name.length > 3, `${id}: name too short`);
    assert.ok(SEVERITIES.has(severity), `${id}: bad severity ${severity}`);
    assert.ok(typeof weight === 'number' && weight >= 0 && weight <= 3, `${id}: bad weight ${weight}`); // 0 = report-only signal
    assert.ok(EFFORTS.has(effort), `${id}: bad effort ${effort}`);
    assert.ok(typeof fixType === 'string' && fixType.length > 0, `${id}: fix_type required`);
    assert.ok(implemented === 0 || implemented === 1, `${id}: implemented must be 0/1`);
  }
  assert.equal(CATALOG.length,211); assert(CATALOG.every(r=>r[7]===1));
});

test('every fix_type referenced by the catalog yields a usable recommendation', () => {
  for (const r of CATALOG) {
    assert(Object.hasOwn(FIX_TEMPLATES,r[6]), `Missing curated action: ${r[0]}`);
    const rec = fixFor(r[0]);
    assert.ok(rec && typeof rec.title === 'string' && rec.title.length > 10, `${r[0]}: unusable recommendation`);
    assert.ok(rec.effort && rec.impact, `${r[0]}: recommendation missing effort/impact`);
  }
  // spot-check the flagship fixes exist with real snippets
  assert.ok(fixFor('SEC-003').snippets.nginx?.includes('Strict-Transport-Security'), 'HSTS nginx snippet');
  assert.ok(Object.keys(FIX_TEMPLATES).length > 20, 'expected a rich fix-template library');
});

test('severity penalties and grade thresholds are sane', () => {
  assert.deepEqual(Object.keys(SEV_PENALTY).sort(), ['critical', 'notice', 'warning']);
  assert.ok(SEV_PENALTY.critical > SEV_PENALTY.warning && SEV_PENALTY.warning > SEV_PENALTY.notice);
  assert.equal(gradeFor(95), 'A'); assert.equal(gradeFor(90), 'A'); assert.equal(gradeFor(89), 'B');
  assert.equal(gradeFor(80), 'B'); assert.equal(gradeFor(75), 'C'); assert.equal(gradeFor(62), 'D'); assert.equal(gradeFor(10), 'F');
});

test('zipStore produces a real, non-empty archive', () => {
  const zip = zipStore([{ name: 'README.md', data: '# Optimization Pack\n' }, { name: 'fixes/SEC-003.md', data: 'add HSTS' }]);
  assert.ok(Buffer.isBuffer(zip));
  assert.equal(zip.readUInt32LE(0), 0x04034b50, 'local file header signature');
  assert.ok(zip.length > 200);
  const tail = zip.subarray(zip.length - 22);
  assert.equal(tail.readUInt32LE(0), 0x06054b50, 'end of central directory signature');
});

test('buildOptimizationPack renders a real ZIP with README + fix files', () => {
  const recs = new Map();
  recs.set(1, { fix_title: 'Add HSTS', fix_type: 'security_headers', effort: 'S', impact: 'high', snippet: 'add_header Strict-Transport-Security "max-age=31536000";', snippets_json: '{"nginx":"add_header Strict-Transport-Security \\"max-age=31536000\\" always;"}' });
  const pack = buildOptimizationPack({
    site: { name: 'Fixture Co', root_url: 'https://example.test/' },
    scan: { id: 7, grade: 'B', score_composite: 88, pages_count: 3 },
    issues: [
      { id: 1, rule_id: 'SEC-003', severity: 'warning', title: 'HSTS missing', page_url: 'https://example.test/', category: 'security' },
      { id: 1, rule_id: 'SEC-003', severity: 'warning', title: 'HSTS missing', page_url: 'https://example.test/a', category: 'security' },
    ],
    recsByIssue: recs,
    pages: [{ url: 'https://example.test/', score_composite: 88, http_status: 200, indexability: 'indexable' }],
  });
  assert.ok(Buffer.isBuffer(pack));
  assert.equal(pack.readUInt32LE(0), 0x04034b50, 'starts with local file header');
  assert.ok(pack.includes(Buffer.from('README.md')), 'README entry present');
  assert.ok(pack.includes(Buffer.from('SEC-003')), 'rule id present in pack');
  assert.ok(pack.length > 500, 'pack should not be trivially small');
});

test('fix priority adds per-finding severities, independent of input order', () => {
  const rows=['warning','critical'].map(severity=>({rule_id:'PERF-001', category:'performance', severity}));
  const [top]=rankFixes(rows);
  assert.equal(top.penalty,42); assert.equal(top.severity,'critical');
  assert.deepEqual(rankFixes(rows.reverse()),[top]);
});
