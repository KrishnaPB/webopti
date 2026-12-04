import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { localLab, reportPath } from '../server/audit/lighthouse-file.mjs';
import { failedTransport } from '../server/audit/site.mjs';
import { observe } from '../server/audit/network.mjs';
import { providers } from '../server/audit/providers.mjs';

test('local Lighthouse input must match the URL, device and freshness window', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'webopti-lhr-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const url = 'https://example.test/one';
  const path = reportPath(dir, url);
  assert.equal(path, join(dir, createHash('sha256').update(url).digest('hex') + '.json'));
  const matching = {
    requestedUrl: url,
    fetchTime: new Date().toISOString(),
    configSettings: { formFactor: 'mobile' },
    audits: {},
  };
  await writeFile(path, JSON.stringify(matching));
  assert.deepEqual(await localLab(url, dir), matching);
  for (const patch of [
    { requestedUrl: url + '/other' },
    { fetchTime: '2019-01-01' },
    { configSettings: { formFactor: 'desktop' } },
    { runtimeError: { code: 'NO_FCP' } },
  ]) {
    await writeFile(path, JSON.stringify({ ...matching, ...patch }));
    assert.equal(await localLab(url, dir), null);
  }
});
test('bad TLS identity/expiry is reported on the failed scan without issuing any insecure HTTP requests', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'webopti-tls-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=fixture.example',
      '-days',
      '2',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  let requests = 0;
  const srv = https.createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    requests++;
    res.end();
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const root = `https://127.0.0.1:${srv.address().port}/`;
  const overrides = { WEBOPTI_ALLOW_PRIVATE: '1', WEBOPTI_AUDIT_ORIGINS: new URL(root).origin };
  for (const [k, v] of Object.entries(overrides)) {
    const prev = process.env[k];
    process.env[k] = v;
    t.after(() => (prev == null ? delete process.env[k] : (process.env[k] = prev)));
  }
  await assert.rejects(observe(root, { localOrigin: new URL(root).origin }));
  const { findings, network } = await failedTransport(root);
  assert.equal(network.status, 'handshake only');
  for (const id of ['TECH-043', 'SEC-019', 'SEC-020', 'SEC-027'])
    assert(
      findings.some((f) => f.ruleId === id),
      id,
    );
  assert.equal(requests, 0);
});
test('external providers are not called for private URLs or when outside the per-scan sample', async () => {
  let calls = 0;
  const never = () => {
    calls++;
    throw Error('unexpected external request');
  };
  const a = await providers('http://127.0.0.1/', true, never);
  const b = await providers('https://example.test/', false, never);
  assert.equal(a.field, null);
  assert.equal(b.lab, null);
  assert.equal(calls, 0);
});

test('PSI and CrUX use independent mobile contracts; provider absence never fabricates a metric', async (t) => {
  const raw = 'https://example.test/page';
  for (const [k, v] of Object.entries({
    WEBOPTI_AUDIT_ORIGINS: 'https://example.test',
    PSI_API_KEY: 'fixture-psi',
    CRUX_API_KEY: 'fixture-crux',
  })) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => (old === undefined ? delete process.env[k] : (process.env[k] = old)));
  }
  let count = 0;
  const send = async (endpoint, opts) => {
    const u = new URL(endpoint);
    count++;
    if (u.hostname === 'www.googleapis.com') {
      assert.equal(u.searchParams.get('strategy'), 'mobile');
      assert.equal(u.searchParams.get('url'), raw);
      assert.equal(opts.headers['X-Goog-Api-Key'], 'fixture-psi');
      assert(!u.searchParams.has('key'));
      return Response.json({
        lighthouseResult: {
          audits: {
            'largest-contentful-paint': { numericValue: 1600 },
            'long-tasks': { details: { items: [{ duration: 310 }] } },
            'unused-javascript': {
              details: { type: 'opportunity', overallSavingsMs: 100, overallSavingsBytes: 42300, items: [] },
            },
          },
        },
      });
    }
    assert.equal(u.hostname, 'chromeuxreport.googleapis.com');
    assert.equal(opts.method, 'POST');
    assert.deepEqual(JSON.parse(opts.body), { url: raw, formFactor: 'PHONE' });
    return Response.json({
      record: {
        key: { url: raw, formFactor: 'PHONE' },
        metrics: { interaction_to_next_paint: { percentiles: { p75: 215 } } },
      },
    });
  };
  const r = await providers(raw, true, send, async () => {});
  assert.equal(count, 2);
  assert.equal(r.labStatus, 'measured');
  assert.equal(r.fieldStatus, 'measured');
  assert.equal(r.lab.lcpMs, 1600);
  assert.equal(r.lab.tbtMs, null);
  assert.equal(r.lab.longestTaskMs, 310);
  assert.equal(r.lab.opportunities[0].estimatedSavingsMs, 100);
  assert.equal(r.field.inpMs, 215);
  assert.equal(r.field.lcpMs, null);
  const unavailable = await providers(
    raw,
    true,
    async () => new Response(null, { status: 404 }),
    async () => {},
  );
  assert.deepEqual(unavailable, { lab: null, field: null, labStatus: 'no data', fieldStatus: 'no data' });
});
