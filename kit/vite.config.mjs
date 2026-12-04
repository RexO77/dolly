import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('.'),
  build: {
    target: 'es2022',
    lib: { entry: { kit: here('./src/core/index.js'), react: here('./src/react/Dolly.jsx') }, formats: ['es'] },
    rolldownOptions: { external: ['react'] },
  },
});
