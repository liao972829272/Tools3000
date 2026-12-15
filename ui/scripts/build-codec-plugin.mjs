import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'dist-utools');
await build({
  root,
  configFile: false,
  plugins: [react()],
  publicDir: false,
  base: './',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir,
    lib: {
      entry: join(root, 'src/codec/standalone.tsx'),
      name: 'CodecPlugin', formats: ['iife'],
      fileName: () => 'codec.js', cssFileName: 'codec',
    },
  },
});
for (const file of ['index.html', 'plugin.json']) {
  await copyFile(join(root, 'utools', file), join(outDir, file));
}
await copyFile(join(root, 'public/Logo.png'), join(outDir, 'logo.png'));
await copyFile(join(root, '../LICENSE'), join(outDir, 'LICENSE'));
const notices = [];
for (const name of ['react', 'react-dom', 'scheduler', 'i18next', 'react-i18next',
  'lucide-react', 'sonner', '@noble/hashes', 'entities', 'jsonc-parser', 'jsqr', 'fflate']) {
  const path = join(root, 'node_modules', name);
  const meta = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
  const license = await readFile(join(path, 'LICENSE'), 'utf8')
    .catch(() => readFile(join(path, 'LICENSE.md'), 'utf8'));
  notices.push(name + ' ' + meta.version + '\n' + license);
}
await writeFile(join(outDir, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n'));
