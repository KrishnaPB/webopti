// Bounded read-only observations. Pin to a checked DNS answer and never follow redirects
// with credentials. An opted-in local demo does not grant access to the rest of the LAN.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import ipaddr from 'ipaddr.js';
import { getDomain } from 'tldts';
import robotsParser from 'robots-parser';
import { absolute, owned, sensitivePath } from './common.mjs';
export const UA = 'WebOptiBot';
let fixtureOrigin;
export function registerBundledDemo(origin) {
  fixtureOrigin = new URL(origin).origin;
}
export function publicIP(address) {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}
export async function addressFor(raw, localOrigin = null) {
  const u = new URL(raw);
  if (!absolute(u.href) || sensitivePath(u.pathname)) throw Error('Invalid HTTP(S) URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const local =
    (process.env.WEBOPTI_ALLOW_PRIVATE === '1' ||
      (localOrigin === fixtureOrigin &&
        /^\/(demo-site(?:\/|$)|robots\.txt$|sitemap\.xml$|favicon\.ico$)/.test(u.pathname))) &&
    u.origin === localOrigin &&
    ['localhost', '127.0.0.1', '::1'].includes(host);
  const answers = net.isIP(host)
    ? [{ address: host, family: net.isIP(host) }]
    : await dns.lookup(host, { all: true });
  if (
    !answers.length ||
    answers.some((a) => !publicIP(a.address) && !(local && ipaddr.process(a.address).range() === 'loopback'))
  )
    throw Error('Non-public address');
  return answers[0];
}
export async function observe(raw, { method = 'GET', localOrigin, limit = 256 * 1024, timeout = 3500 } = {}) {
  const u = new URL(raw);
  const a = await addressFor(u.href, localOrigin);
  return new Promise((resolve, reject) => {
    const client = u.protocol === 'https:' ? https : http;
    const req = client.request(
      u,
      {
        method,
        agent: false,
        autoSelectFamily: false,
        family: a.family,
        lookup: (_, o, cb) => cb(null, a.address, a.family),
        headers: { 'user-agent': UA + '/1.0', 'accept-encoding': 'identity' },
      },
      (r) => {
        const chunks = [];
        let size = 0;
        r.on('data', (b) => {
          size += b.length;
          if (size > limit) req.destroy(Error('Sample exceeds byte budget'));
          else chunks.push(b);
        });
        r.on('error', reject);
        r.on('end', () =>
          resolve({
            url: u.href,
            status: r.statusCode,
            headers: r.headers,
            httpVersion: r.httpVersion,
            body: Buffer.concat(chunks),
            bytes: size,
          }),
        );
      },
    );
    const timer = setTimeout(() => req.destroy(Error('Observation timed out')), timeout);
    req.once('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end();
  });
}
export const permitted = (robots, url) => !robots || robots.isAllowed(url, UA) !== false;
export async function handshake(raw, localOrigin = null) {
  const u = new URL(raw);
  const a = await addressFor(raw, localOrigin);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    // Metadata only; never send application data on an untrusted TLS connection.
    const socket = tls.connect({
      host: a.address,
      port: Number(u.port) || 443,
      servername: net.isIP(host) ? undefined : host,
      requestOCSP: true,
      minVersion: 'TLSv1',
      ALPNProtocols: ['h2', 'http/1.1'],
      rejectUnauthorized: false,
    });
    let stapled = false;
    socket.on('OCSPResponse', (r) => {
      stapled = !!r?.length;
    });
    const timer = setTimeout(() => socket.destroy(Error('Handshake timed out')), 3500);
    socket.on('error', reject);
    socket.once('close', () => clearTimeout(timer));
    socket.once('secureConnect', () => {
      try {
        const cert = socket.getPeerCertificate();
        resolve({
          protocol: socket.getProtocol(),
          alpn: socket.alpnProtocol || null,
          validTo: cert.valid_to,
          hostMismatch: !!tls.checkServerIdentity(host, cert),
          authorizationError: socket.authorizationError || null,
          stapled,
        });
      } catch (e) {
        reject(e);
      } finally {
        socket.destroy();
      }
    });
  });
}
async function txt(name, prefix) {
  const resolver = new dns.Resolver({ timeout: 1800, tries: 1 });
  try {
    return (await resolver.resolveTxt(name)).some((parts) => prefix.test(parts.join('')));
  } catch (e) {
    return ['ENODATA', 'ENOTFOUND'].includes(e.code) ? false : null;
  }
}
export async function siteNetwork(root, robotsText = '') {
  if (!owned(root)) return { status: 'not measured: origin not opted in' };
  const u = new URL(root);
  const policy = robotsParser(new URL('/robots.txt', root).href, robotsText);
  const out = { status: 'sampled' };
  if (u.protocol === 'https:') out.tls = await handshake(root, u.origin).catch(() => null);
  const domain = getDomain(u.hostname);
  if (domain && process.env.WEBOPTI_DNS === '1')
    [out.spf, out.dmarc] = await Promise.all([
      txt(domain, /^v=spf1(?:\s|$)/i),
      txt('_dmarc.' + domain, /^v=DMARC1(?:;|$)/i),
    ]);
  const missing = new URL(`/webopti-not-found-${randomUUID()}`, root).href;
  if (permitted(policy, missing))
    out.unknownStatus = (
      await observe(missing, { method: 'HEAD', localOrigin: u.origin }).catch(() => null)
    )?.status;
  if (domain && (u.hostname === domain || u.hostname === 'www.' + domain)) {
    const other = new URL(u);
    other.hostname = u.hostname === domain ? 'www.' + domain : domain;
    // Both origins must be operator-approved, not guessed third-party targets.
    if (owned(other.href))
      out.alternateStatus = (await observe(other.href, { method: 'HEAD' }).catch(() => null))?.status;
  }
  return out;
}
