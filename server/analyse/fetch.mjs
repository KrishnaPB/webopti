// Low-level HTTP(S) fetcher: manual redirect following, timings, capped body, manual decompress.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const MAX_BODY = 5 * 1024 * 1024;
const TIMEOUT_MS = Number(process.env.SCAN_FETCH_TIMEOUT_MS || 30000);

function requestOnce(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint();
    let firstByteAt = null, dnsMs = null, tcpMs = null, tlsMs = null, connectStart = null;
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.request(url, {
      method,
      headers: {
        'User-Agent': process.env.SCAN_USER_AGENT || 'WebOptiBot/1.0 (+https://github.com/KrishnaPB/webopti)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Encoding': 'br, gzip, deflate',
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      firstByteAt = process.hrtime.bigint();
      const chunks = [];
      let size = 0, aborted = false;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { aborted = true; req.destroy(new Error('body too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        if (aborted) return;
        const ended = process.hrtime.bigint();
        const raw = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || 'identity').toLowerCase();
        let body = raw;
        try {
          if (enc.includes('br')) body = zlib.brotliDecompressSync(raw);
          else if (enc.includes('gzip')) body = zlib.gunzipSync(raw);
          else if (enc.includes('deflate')) body = zlib.inflateSync(raw);
        } catch { /* keep raw */ }
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          setCookies: res.headers['set-cookie'] || [],
          rawBytes: raw.length,
          body,
          compression: enc.includes('br') ? 'br' : enc.includes('gzip') ? 'gzip' : enc === 'identity' || !res.headers['content-encoding'] ? 'none' : 'unknown',
          timings: {
            dnsMs, tcpMs, tlsMs,
            ttfbMs: Number((firstByteAt - started) / 1000000n),
            totalMs: Number((ended - started) / 1000000n),
          },
        });
      });
      res.on('error', reject);
    });
    req.on('socket', (socket) => {
      connectStart = process.hrtime.bigint();
      socket.on('lookup', () => { dnsMs = Number((process.hrtime.bigint() - connectStart) / 1000000n); });
      socket.on('connect', () => { tcpMs = Number((process.hrtime.bigint() - connectStart) / 1000000n); });
      socket.on('secureConnect', () => { tlsMs = Number((process.hrtime.bigint() - connectStart) / 1000000n); });
    });
    req.on('timeout', () => req.destroy(new Error(`timeout after ${TIMEOUT_MS} ms`)));
    req.on('error', reject);
    req.end();
  });
}

/** Follow redirects manually, recording the chain. Never follows non-http(s). */
export async function fetchWithRedirects(rawUrl, { maxHops = 10, method = 'GET' } = {}) {
  let url = rawUrl;
  const chain = [];
  for (let hop = 0; hop <= maxHops; hop++) {
    const res = await requestOnce(url, method);
    const location = res.headers.location;
    const isRedirect = res.status >= 300 && res.status < 400 && location;
    chain.push({ url, status: res.status, location: location || null, ms: res.timings.ttfbMs, server: res.headers.server || null });
    if (!isRedirect) return { ...res, finalUrl: url, redirectChain: chain.slice(0, -1).slice(-10) };
    // next hop
    let next;
    try { next = new URL(location, url); } catch { return { ...res, finalUrl: url, redirectChain: chain }; }
    if (!/^https?:$/.test(next.protocol)) return { ...res, finalUrl: url, redirectChain: chain, error: 'non-http redirect target refused' };
    url = next.toString();
  }
  return { status: 0, headers: {}, setCookies: [], rawBytes: 0, body: Buffer.from(''), compression: 'unknown', timings: {}, finalUrl: url, redirectChain: chain, error: 'too many redirects' };
}
