// Run after migrating and seeding a throwaway local MySQL database and serving the demo.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
const origin = new URL(process.env.APP_URL || 'http://127.0.0.1:8080');
assert(['localhost','127.0.0.1'].includes(origin.hostname), 'This smoke test writes to a local fixture only.');
const url = p => new URL(p, origin);
const api = async p => { const r = await fetch(url('/api/v1/' + p)); assert.equal(r.status, 200, p); return r.json(); };
assert.equal((await api('health')).dialect, 'mysql');
const demo = (await api('sites')).sites.find(s => s.root_url.includes('/demo-site/'));
const id = demo.latest_scan.id;
const { scan } = await api(`scans/${id}`);
assert.equal(scan.status, 'completed'); assert.equal(Number(scan.pages_failed), 0);  assert(scan.score_composite >= 0 && scan.score_composite <= 100);
const pages = (await api(`scans/${id}/pages`)).pages;
const home = pages.find(p=>Number(p.depth)===0);
assert.equal(home.measurements.browser,'measured');
assert.equal(home.measurements.lab?.source,'Lighthouse (local report)'); assert(home.measurements.lab.lcpMs>0);
assert.equal(home.measurements.field,null, 'CrUX must not invent field data for a loopback site');
assert(pages.length >= 5, 'Demo fixture pages/status/title: '+JSON.stringify(pages.map(p=>[p.path,p.http_status,p.title,p.word_count])));
const issues = (await api(`scans/${id}/issues`)).issues;
assert.equal(pages.length, scan.pages_count);
assert(issues.some(i => i.rule_id === 'TECH-002' && pages.find(p => p.id === i.page_id)?.http_status === 404));
assert(issues.some(i => i.rule_id === 'TECH-032' && /dup[12]\.html$/.test(i.page_url)), 'byte-identical demo pages must trigger exact duplicate detection');
assert((await api(`scans/${id}/issues/${issues[0].id}`)).issue.recommendation?.fix_title);
const tmp = await mkdtemp(join(tmpdir(), 'webopti-smoke-'));
const browser = await puppeteer.launch({executablePath: process.env.CHROME_BIN, headless:true, args:['--no-sandbox','--disable-dev-shm-usage']}); // trusted fixture only
try {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin.href); await page.waitForFunction(() => document.querySelector('#crumbSub').textContent.includes('completed'));
  assert.equal(await page.$eval('#gaugeNum', e => Number(e.textContent)), Number(scan.score_composite));
  const created = page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/scans'));
  await page.click('#rescanDemo'); const post = await created; assert.equal(post.status(),202);
  const {scanId,ran} = await post.json(); assert.equal(ran,'queued');
  await page.waitForFunction(()=>document.querySelector('#scanPillText').textContent.startsWith('Crawling'));
  const run = spawn('php', ['artisan','queue:work','--once','--tries=1'], {cwd:'laravel',stdio:'inherit'});
  await new Promise((ok,fail)=>{run.on('error',fail);run.on('exit',code=>code===0?ok():fail(Error(`worker: ${code}`)));});
  await page.waitForFunction(id=>document.querySelector('#crumbSub').textContent.includes(`scan #${id} · completed`), {timeout:90000}, scanId);
  await page.click('button[data-view="reports"]');
  const links = await page.$$eval('#view-reports a.report-card', as=>as.map(a=>a.href)); assert.equal(links.length,4);
  for (const href of links) {
    assert(href.includes(`/${scanId}/`)); const r=await fetch(href); assert.equal(r.status,200,href);
    if(href.endsWith('.zip')) {
      const zip=join(tmp,'pack.zip'); await writeFile(zip,Buffer.from(await r.arrayBuffer()));
      await promisify(execFile)('unzip',['-tq',zip]);
      const {stdout}=await promisify(execFile)('unzip',['-Z1',zip]); for(const f of ['README.md','fixes/','issues.json','sitemap-suggested.xml'])assert(stdout.includes(f),f);
    } else if (href.endsWith('.csv')) assert.match(await r.text(),/rule_id,severity/);
    else if (href.endsWith('.json')) assert((await r.json()).issues.length > 0);
    else assert.match(await r.text(),/WebOpti — Website Optimization Report/);
  }
  assert.deepEqual(errors,[]); console.log(`Verified MySQL demo: ${pages.length} pages, ${issues.length} findings; browser rescan #${scanId}, SSE, reports and ZIP.`);
} finally { await browser.close(); await rm(tmp,{recursive:true,force:true}); }
