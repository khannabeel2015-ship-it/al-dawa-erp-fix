import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const outDir = path.join(root, 'win7-dist');
const publicOut = path.join(outDir, 'public');
const distDir = path.join(root, 'dist');
const wasmSrc = path.join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');

function requireFile(filePath, label) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`Windows 7 build is incomplete: missing ${label}: ${filePath}`);
  }
}

requireFile(path.join(distDir, 'index.html'), 'Vite production frontend (dist/index.html)');
requireFile(wasmSrc, 'sql.js WebAssembly runtime');

fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(publicOut, { recursive: true, force: true });

await build({
  entryPoints: [path.join(root, 'server.ts')],
  outfile: path.join(outDir, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: ['node12'],
  external: ['vite', 'node:sqlite'],
  logLevel: 'info',
});

fs.copyFileSync(wasmSrc, path.join(outDir, 'sql-wasm.wasm'));
// The packaged desktop service runs with Electron 21's embedded Node runtime
// via ELECTRON_RUN_AS_NODE, avoiding the separate Node 12 executable and its
// known Windows libuv timer assertion on affected systems.
fs.cpSync(distDir, publicOut, { recursive: true, force: true });

requireFile(path.join(outDir, 'server.cjs'), 'bundled Node.js server');
requireFile(path.join(outDir, 'sql-wasm.wasm'), 'copied sql.js WebAssembly runtime');
requireFile(path.join(publicOut, 'index.html'), 'copied frontend');

console.log('Windows 7 desktop service bundle verified (uses Electron embedded Node runtime):');
console.log('  win7-dist/server.cjs');
console.log('  win7-dist/sql-wasm.wasm');
console.log('  win7-dist/public/index.html');
