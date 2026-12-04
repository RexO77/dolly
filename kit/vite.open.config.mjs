import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/* The toolbar for `dolly open`: one classic script with its worker inlined, so it runs on any site. */
export default defineConfig({
  root: here('.'),
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: here('./src/open.js'), formats: ['iife'], name: 'DollyOpen', fileName: () => 'open.js' },
  },
});
