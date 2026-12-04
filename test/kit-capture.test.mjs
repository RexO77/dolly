import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { permitsAddress, proxyMiddleware } from '../kit/src/capture/proxy.mjs';
import { candidates, chooseSource, inlineUrls, mediaAtScale } from '../kit/src/capture/sources.js';

test('choose image candidates for target CSS width and pixel density', () => {
  assert.deepEqual(candidates('data:image/png;base64,abc 1x, big.png 4x, broken.png 6x 2x'), [
    { url: 'data:image/png;base64,abc', density: 1 },
    { url: 'big.png', density: 4 },
  ]);
  assert.equal(chooseSource('two.png 2x, four.png 4x', 'base.png', 100, 1), 'base.png');
  assert.equal(chooseSource('two.png 2x, four.png 4x', 'base.png', 100, 3), 'four.png');
  assert.equal(chooseSource('narrow.png 200w, wide.png 800w', 'base.png', 120, 4), 'wide.png');
  assert.equal(chooseSource('narrow.png 200w, wide.png 800w', 'base.png', 120, 8), 'wide.png');
  assert.equal(chooseSource('', 'base.png', 100, 4), 'base.png');
  assert.equal(mediaAtScale('(min-width: 40em) and (min-resolution: 192dpi)', 4), '(min-width: 40em) and (width >= 0px)');
  assert.equal(mediaAtScale('(2dppx <= resolution < 4dppx)', 4), '(width < 0px)');
});

test('inline CSS URLs while preserving gradients, embedded bytes and local fragments', async () => {
  const input = 'linear-gradient(red, blue), url("a (b).png"), url(#mask), url("data:image/png;base64,abc"), url(missing)';
  const result = await inlineUrls(input, async url => url === 'a (b).png' ? 'data:image/png;base64,xyz' : undefined);
  assert.equal(result, 'linear-gradient(red, blue), url("data:image/png;base64,xyz"), url(#mask), url("data:image/png;base64,abc"), url("data:,")');
});

test('restrict proxy destinations to global IPv4 and IPv6, with explicit loopback access', () => {
  for (const address of ['10.1.2.3', '100.64.12.12', '169.254.169.254', '172.16.0.3', '192.168.0.2', '::ffff:127.0.0.1', 'fd00::42', 'fe80::1', '2002:a00:1::1']) {
    assert.equal(permitsAddress(address), false, address);
  }
  assert.equal(permitsAddress('8.8.8.8'), true);
  assert.equal(permitsAddress('2606:4700::1111'), true);
  assert.equal(permitsAddress('127.0.0.1', true), true);
  assert.equal(permitsAddress('::1', true), true);
  assert.equal(permitsAddress('8.8.8.8', true), false);
});

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('proxy handles mounted requests, limits responses, and revalidates redirects', async t => {
  const upstream = await listen(t, (req, res) => {
    assert.equal(req.headers.cookie, undefined);
    if (req.url === '/redirect') return res.writeHead(302, { location: 'http://192.168.0.1/image' }).end();
    if (req.url === '/chunked') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.write('12345678');
      return res.end('9');
    }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg/>');
  });
  const handler = proxyMiddleware({ maxBytes: 8 });
  const proxy = await listen(t, (req, res) => handler(req, res, () => res.writeHead(404).end()));
  const url = path => `${proxy}/?url=${encodeURIComponent(upstream + path)}`;
  const image = await fetch(url('/image'), { headers: { cookie: 'private=true' } });
  assert.equal(image.status, 200);
  assert.equal(await image.text(), '<svg/>');
  assert.match(image.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await fetch(url('/chunked'))).status, 413);
  assert.equal((await fetch(url('/redirect'))).status, 403);
  assert.equal((await fetch(url('/image'), { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${proxy}/?url=file:///tmp/image.svg`)).status, 400);
});
