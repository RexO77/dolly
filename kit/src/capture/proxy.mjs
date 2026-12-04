import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['192.88.99.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(network, bits, 'ipv4');

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [network, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked.addSubnet(network, bits, 'ipv6');
}
const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

export function permitsAddress(address, localhost = false) {
  const family = isIP(address);
  if (!family) return false;
  const type = family === 6 ? 'ipv6' : 'ipv4';
  if (localhost) return loopback.check(address, type);
  return !blocked.check(address, type) && (family === 4 || globalV6.check(address, type));
}

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

async function upstream(value, signal, redirects = 0) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw failure(400, 'Provide a valid asset URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw failure(400, 'Use an HTTP or HTTPS asset URL without credentials.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const localhost = host === 'localhost' || loopback.check(host, isIP(host) === 6 ? 'ipv6' : 'ipv4');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !permitsAddress(address, localhost))) {
    throw failure(403, 'This network address is unavailable through the proxy.');
  }
  // Use only the vetted addresses, including when Node retries another family.
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const response = await new Promise((resolve, reject) => {
    const out = request(url, {
      signal,
      lookup: (_name, options, callback) => {
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    }, resolve);
    out.on('error', reject);
    out.end();
  });
  if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
    response.destroy();
    if (redirects >= 3) throw failure(502, 'The asset redirected too many times.');
    return upstream(new URL(response.headers.location, url).href, signal, redirects + 1);
  }
  return response;
}

export function proxyMiddleware({ enabled = true, maxBytes = 12 * 1024 * 1024, timeout = 8000 } = {}) {
  return async (req, res, next) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return next();
    }
    // Connect strips the prefix when the middleware is mounted at the proxy route.
    if (url.pathname !== '/__dolly/proxy' && !(url.pathname === '/' && url.searchParams.has('url'))) return next();
    if (!enabled || process.env.NODE_ENV === 'production') return res.writeHead(404).end();
    if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
    if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return res.writeHead(403).end();
    const disconnect = new AbortController();
    res.once('close', () => disconnect.abort());
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(timeout)]);
    try {
      const response = await upstream(url.searchParams.get('url'), signal);
      const type = response.headers['content-type'] ?? 'application/octet-stream';
      try {
        if (response.statusCode !== 200) throw failure(502, 'The asset server did not return the asset.');
        if (!/^(image\/|font\/|text\/css\b|application\/(?:octet-stream|font-|x-font-|woff))/i.test(type)) {
          throw failure(415, 'The proxy accepts images, fonts and CSS.');
        }
        if (Number(response.headers['content-length']) > maxBytes) throw failure(413, 'The asset exceeds the proxy size limit.');
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > maxBytes) throw failure(413, 'The asset exceeds the proxy size limit.');
          chunks.push(chunk);
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': size,
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
        }).end(Buffer.concat(chunks, size));
      } finally {
        response.destroy();
      }
    } catch (error) {
      if (!res.destroyed) res.writeHead(error.status ?? 502).end(error.status ? error.message : 'The asset could not be fetched.');
    }
  };
}
