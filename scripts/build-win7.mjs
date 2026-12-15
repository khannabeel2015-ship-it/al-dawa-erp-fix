import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const outDir = path.join(root, 'win7-dist');
const publicOut = path.join(outDir, 'public');
const distDir = path.join(root, 'dist');

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'server.ts')],
  outfile: path.join(outDir, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: ['node13.14'],
  external: ['vite', 'node:sqlite'],
  logLevel: 'info',
});

const wasmSrc = path.join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const wasmDest = path.join(outDir, 'sql-wasm.wasm');
if (fs.existsSync(wasmSrc)) {
  fs.copyFileSync(wasmSrc, wasmDest);
}

if (fs.existsSync(distDir)) {
  fs.rmSync(publicOut, { recursive: true, force: true });
  fs.cpSync(distDir, publicOut, { recursive: true, force: true });
}

console.log('Windows 7 standalone bundle ready in win7-dist/');
