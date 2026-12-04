/**
 * Wrenly, a small fictional project tracker that Dolly films for its own
 * site. Static files, no dependencies: `node serve.mjs`, then open
 * http://localhost:5190. PORT moves it. Add ?dolly to try the built toolbar.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const KIT = fileURLToPath(new URL('.', import.meta.resolve('@nischalskanda/dolly/kit')));
const PORT = Number(process.env.PORT ?? 5190);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const kit = path.startsWith('/__dolly/kit/');
  const root = kit ? KIT : ROOT;
  const relative = kit ? path.slice('/__dolly/kit/'.length) : path;
  const file = normalize(join(root, relative === '/' ? 'index.html' : relative));
  if (!file.startsWith(root) || file.endsWith('.mjs')) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
}).listen(PORT, () => console.log(`Wrenly at http://localhost:${PORT}`));
