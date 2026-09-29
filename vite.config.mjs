import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = resolve(process.cwd(), 'public');

export default defineConfig({
  root,
  publicDir: false,
  server: { fs: { allow: [resolve(process.cwd())] } },
  build: {
    outDir: resolve(process.cwd(), 'dist'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(root, 'index.html') },
  },
});
