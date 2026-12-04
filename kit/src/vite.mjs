import { proxyMiddleware } from './capture/proxy.mjs';

const endpoint = '/__dolly/proxy';

/** Add the capture proxy, and optionally the toolbar, to the Vite dev server. */
export function dolly({ inject = false, proxy = {}, shortcut } = {}) {
  return {
    name: 'dolly',
    apply: 'serve',
    configureServer(server) {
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
