// Unit tests — URL normalization, hashing, word count, HTML escaping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl, sha256, wordCount, esc } from '../server/util.mjs';

test('normalizeUrl strips fragments and lowercases host', () => {
  const { normalized } = normalizeUrl('HTTP://EXAMPLE.com/Path/Page.html#section');
  assert.equal(normalized, 'http://example.com/Path/Page.html');
});

test('normalizeUrl collapses directory index files by default', () => {
  for (const p of ['/', '/index', '/index.html', '/index.htm', '/docs/index.php', '/a/b/index.aspx']) {
    const { normalized } = normalizeUrl('https://example.com' + p);
    const expectPath = p === '/' ? '/' : p.replace(/\/(index)(\.(html?|php|aspx?|jsp))?$/i, '/');
    assert.equal(new URL(normalized).pathname, expectPath, p);
  }
});

test('normalizeUrl keeps non-index paths intact', () => {
  assert.equal(
    new URL(normalizeUrl('https://example.com/services.html').normalized).pathname,
    '/services.html',
  );
});

test('normalizeUrl drops tracking params, sorts the rest', () => {
  const { normalized } = normalizeUrl('https://example.com/?b=2&utm_source=x&a=1&gclid=zzz');
  assert.equal(normalized, 'https://example.com/?a=1&b=2');
});

test('normalizeUrl drops default ports only', () => {
  assert.equal(normalizeUrl('http://example.com:80/a').normalized, 'http://example.com/a');
  assert.equal(normalizeUrl('https://example.com:443/a').normalized, 'https://example.com/a');
  assert.equal(normalizeUrl('https://example.com:8443/a').normalized, 'https://example.com:8443/a');
});

test('normalizeUrl produces stable, distinct hashes', () => {
  const a = normalizeUrl('https://example.com/x');
  const b = normalizeUrl('https://example.com/x');
  const c = normalizeUrl('https://example.com/y');
  assert.equal(a.hash, b.hash);
  assert.notEqual(a.hash, c.hash);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
});

test('sha256 matches known vector', () => {
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('wordCount handles empty and normal text', () => {
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount('  hello   world  '), 2);
  assert.equal(wordCount('one\ntwo\nthree'), 3);
});

test('esc escapes HTML-significant characters', () => {
  assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

test('encoded delimiters and repeated query keys are not lost', () => {
  assert.equal(
    normalizeUrl('https://example.test/?b=two%26three&a=1&a=2').normalized,
    'https://example.test/?a=1&a=2&b=two%26three',
  );
});
