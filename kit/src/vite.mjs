import { join } from 'node:path';
import { readPicks, updatePicks } from '../../engine/picks-file.mjs';
import { maxPickImage, picksEndpoint } from '../../engine/picks.mjs';
import { proxyMiddleware } from './capture/proxy.mjs';

const endpoint = '/__dolly/proxy';

function picksMiddleware(file) {
  return async (req, res, next) => {
    if (req.url !== '/') return next();
    const send = (status, data) => res.writeHead(status, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Dolly-Picks': '1',
    }).end(JSON.stringify(data));
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    if ((site && site !== 'same-origin') || (origin && URL.parse(origin)?.host !== req.headers.host)) return res.writeHead(403).end();
    if (req.method !== 'GET' && req.method !== 'POST') return res.writeHead(405, { Allow: 'GET, POST' }).end();
    try {
      if (req.method === 'GET') return send(200, readPicks(file));
      if (req.headers['content-type'] !== 'application/json') return send(415, { error: 'Send pick changes as JSON.' });
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxPickImage + 32768) return send(413, { error: 'This pick is too large to keep.' });
        chunks.push(chunk);
      }
      return send(200, await updatePicks(file, JSON.parse(Buffer.concat(chunks))));
    } catch (error) {
      const message = error.code ? 'Could not access dolly.picks.json.' : error.message;
      return send(400, { error: message });
    }
  };
}

/** Add the capture proxy, and optionally the toolbar, to the Vite dev server. */
export function dolly({ inject = false, proxy = {}, shortcut } = {}) {
  return {
    name: 'dolly',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(picksEndpoint, picksMiddleware(join(server.config.root, 'dolly.picks.json')));
      if (proxy !== false) server.middlewares.use(endpoint, proxyMiddleware(proxy));
    },
    transformIndexHtml: {
      order: 'pre',
      handler() {
        if (!inject) return;
        const opts = JSON.stringify({ shortcut, proxy: proxy === false ? false : endpoint + '?url=' }).replaceAll('<', '\\u003c');
        return {
          tags: [{
            tag: 'script', attrs: { type: 'module' }, injectTo: 'body',
            children: `import { mount } from '@nischalskanda/dolly/kit'; mount(${opts});`,
          }],
        };
      },
    },
    config() {
      if (inject) return { optimizeDeps: { include: ['@nischalskanda/dolly/kit'] } };
    },
  };
}

export default dolly;
