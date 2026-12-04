// Measure the trusted, locally served demo on demand. Never run live target scripts on the scan worker.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import lighthouse from 'lighthouse';
import { mkdir, writeFile } from 'node:fs/promises';
import { reportPath } from '../server/audit/lighthouse-file.mjs';
const root = new URL(process.env.APP_URL || 'http://127.0.0.1:8080');
assert(
  ['127.0.0.1', 'localhost'].includes(root.hostname) &&
    root.protocol === 'http:' &&
    !root.username &&
    !root.password,
  'Only the trusted loopback fixture is supported',
);
const url = new URL('/demo-site/', root).href;
const dir = process.env.WEBOPTI_LHR_DIR;
assert(dir, 'Set WEBOPTI_LHR_DIR to a directory outside the public web root');
const args = ['--disable-dev-shm-usage', '--disable-background-networking'];
if (process.env.WEBOPTI_FIXTURE_BROWSER === '1') args.push('--no-sandbox');
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN, headless: true, args });
try {
  const { lhr } = await lighthouse(url, {
    port: Number(new URL(browser.wsEndpoint()).port),
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['performance', 'accessibility', 'best-practices'],
    maxWaitForLoad: 30000,
  });
  if (lhr.runtimeError || !Number.isFinite(lhr.audits['largest-contentful-paint']?.numericValue))
    throw Error(lhr.runtimeError?.message || 'No lab LCP');
  await mkdir(dir, { recursive: true });
  await writeFile(reportPath(dir, url), JSON.stringify(lhr), { mode: 0o600 });
  console.log(`Saved mobile Lighthouse ${lhr.lighthouseVersion} lab report for the bundled fixture.`);
} finally {
  await browser.close();
}
