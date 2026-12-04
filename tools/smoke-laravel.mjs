// Run after migrating and seeding a throwaway local MySQL database and serving the demo.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
const origin = new URL(process.env.APP_URL || 'http://127.0.0.1:8080');
assert(
  ['localhost', '127.0.0.1'].includes(origin.hostname),
  'This smoke test writes to a local fixture only.',
);
const url = (p) => new URL(p, origin);
const api = async (p) => {
  const r = await fetch(url('/api/v1/' + p));
  assert.equal(r.status, 200, p);
  return r.json();
};
assert.equal((await api('health')).dialect, 'mysql');
const coverage = await api('rules');
assert.deepEqual([coverage.total, coverage.implemented], [211, 211]);
const demo = (await api('sites')).sites.find((s) => s.root_url.includes('/demo-site/'));
const id = demo.latest_scan.id;
const { scan } = await api(`scans/${id}`);
assert.equal(scan.status, 'completed');
assert.equal(Number(scan.pages_failed), 0);
assert(scan.score_composite >= 0 && scan.score_composite <= 100);
const pages = (await api(`scans/${id}/pages`)).pages;
const home = pages.find((p) => Number(p.depth) === 0);
assert.equal(home.measurements.browser, 'measured');
assert(home.measurements.axe?.version);
assert(home.measurements.axe.violations.some((v) => v.id === 'image-alt' && v.count > 0));
assert.equal(home.measurements.lab?.source, 'Lighthouse (local report)');
assert(home.measurements.lab.lcpMs > 0);
assert.equal(home.measurements.field, null, 'CrUX must not invent field data for a loopback site');
assert(
  pages.length >= 5,
  'Demo fixture pages/status/title: ' +
    JSON.stringify(pages.map((p) => [p.path, p.http_status, p.title, p.word_count])),
);
const issues = (await api(`scans/${id}/issues`)).issues;
assert.equal(pages.length, scan.pages_count);
assert(
  issues.some((i) => i.rule_id === 'TECH-002' && pages.find((p) => p.id === i.page_id)?.http_status === 404),
);
assert(
  issues.some((i) => i.rule_id === 'TECH-032' && /dup[12]\.html$/.test(i.page_url)),
  'byte-identical demo pages must trigger exact duplicate detection',
);
assert((await api(`scans/${id}/issues/${issues[0].id}`)).issue.recommendation?.fix_title);
const tmp = await mkdtemp(join(tmpdir(), 'webopti-smoke-'));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
}); // trusted fixture only
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin.href);
  await page.waitForFunction((id) => document.body.dataset.scanId === String(id), {}, id);
  assert.equal(await page.$eval('#gaugeNum', (e) => Number(e.textContent)), Number(scan.score_composite));
  // Exercise the page drawer and a real finding, including the write path used by its modal.
  await page.click('button[data-view="pages"]');
  await page.click('#pagesTable tr.clickable');
  await page.waitForSelector('#pageDrawer.open');
  assert.match(await page.$eval('#drawerMetrics', (el) => el.textContent), /Lighthouse/);
  await page.waitForSelector('#drawerIssues button');
  await page.waitForFunction(() => document.querySelector('#pageDrawer').getBoundingClientRect().right <= window.innerWidth + 1);
  await page.locator('#drawerIssues button').click();
  await page.waitForSelector('#issueModal.open');
  assert(await page.$eval('#modalFixTitle', (el) => el.textContent.length > 4));
  assert(await page.$eval('#modalEvidence', (el) => el.textContent.length > 1));
  const [changed] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'PATCH'),
    page.locator('#issueModal [data-status-action="fixed"]').click(),
  ]);
  assert.equal(changed.status(), 200);
  const detail = await fetch(changed.url()).then((r) => r.json());
  assert.equal(detail.issue.status, 'fixed');
  // Applying an already-reached status is a successful, idempotent operation.
  assert.equal(
    (
      await fetch(changed.url(), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ status: 'fixed' }),
      })
    ).status,
    200,
  );
  await page.waitForSelector('#issueModal', {hidden:true});
  await page.locator('#drawerClose').click();
  await page.click('button[data-view="dashboard"]');
  console.log('Dashboard hydrated; requesting a queued rescan.');
  const [post] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/scans')),
    page.click('#rescanDemo'),
  ]);
  assert.equal(post.status(), 202);
  const { scanId, ran } = await post.json();
  assert.equal(ran, 'queued');
  await page.waitForFunction(() =>
    document.querySelector('#scanPillText').textContent.startsWith('Crawling'),
  );
  console.log('SSE progress observed; processing the queued job.');
  const run = spawn('php', ['artisan', 'queue:work', '--once', '--tries=1'], {
    cwd: 'laravel',
    stdio: 'inherit',
  });
  await new Promise((ok, fail) => {
    run.on('error', fail);
    run.on('exit', (code) => (code === 0 ? ok() : fail(Error(`worker: ${code}`))));
  });
  await page.waitForFunction((id) => document.body.dataset.scanId === String(id), { timeout: 90000 }, scanId);
  await page.click('button[data-view="reports"]');
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allowAndName',
    downloadPath: tmp,
    eventsEnabled: true,
  });
  async function download(href) {
    const completed = new Promise((ok, fail) => {
      const cleanup = () => {
        clearTimeout(timer);
        cdp.off('Browser.downloadProgress', progress);
      };
      const timer = setTimeout(() => {
        cleanup();
        fail(Error('Download timed out'));
      }, 20000);
      const progress = (e) => {
        if (e.state === 'completed') {
          cleanup();
          ok(join(tmp, e.guid));
        } else if (e.state === 'canceled') {
          cleanup();
          fail(Error('Download canceled'));
        }
      };
      cdp.on('Browser.downloadProgress', progress);
    });
    const [path] = await Promise.all([
      completed,
      page.click(`a.report-card[href$="${new URL(href).pathname}"]`),
    ]);
    return path;
  }
  const links = await page.$$eval('#view-reports a.report-card', (as) => as.map((a) => a.href));
  assert.equal(links.length, 4);
  for (const href of links) {
    assert(href.includes(`/${scanId}/`));
    if (href.endsWith('.zip')) {
      const zip = await download(href);
      await promisify(execFile)('unzip', ['-tq', zip]);
      const { stdout } = await promisify(execFile)('unzip', ['-Z1', zip]);
      for (const f of ['README.md', 'fixes/', 'issues.json', 'measurements.json', 'sitemap-suggested.xml'])
        assert(stdout.includes(f), f);
    } else if (href.endsWith('.csv'))
      assert.match(await readFile(await download(href), 'utf8'), /rule_id,severity/);
    else if (href.endsWith('.json')) {
      const report = JSON.parse(await readFile(await download(href), 'utf8'));
      assert(report.issues.length > 0);
      assert(report.pages.some((p) => p.measurements?.lab?.lcpMs > 0));
    } else {
      const tab = await browser.newPage();
      assert.equal((await tab.goto(href)).status(), 200);
      assert.match(await tab.$eval('h1', (el) => el.textContent), /Website Optimization Report/);
      await tab.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    `::notice title=Demo verification::Verified MySQL demo: ${pages.length} pages, ${issues.length} findings; verified issue fix/PATCH, queued rescan #${scanId}, SSE and all four reports.`,
  );
} finally {
  await browser.close();
  await rm(tmp, { recursive: true, force: true });
}
