import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import https from 'https';

const root = process.cwd();
const outDir = path.join(root, 'win7-dist');
const publicOut = path.join(outDir, 'public');
const distDir = path.join(root, 'dist');
const wasmSrc = path.join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const nodeExe = path.join(outDir, 'node.exe');

function downloadFile(url, destination) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(destination);
    https.get(url, (response) => {
      if (response.statusCode !== 200) {
        output.close();
        fs.rmSync(destination, { force: true });
        reject(new Error(`Could not download Windows 7 Node runtime (HTTP ${response.statusCode}).`));
        return;
      }
      response.pipe(output);
      output.on('finish', () => output.close(resolve));
    }).on('error', (error) => {
      output.close();
      fs.rmSync(destination, { force: true });
      reject(error);
    });
    output.on('error', (error) => {
      fs.rmSync(destination, { force: true });
      reject(error);
    });
  });
}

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
// Node 13.14 has a known Windows libuv timer assertion. Node 12.22.12 is
// the final official Node.js release line that supports Windows 7 and includes
// the timer fixes needed by this desktop service.
await downloadFile('https://nodejs.org/dist/v12.22.12/win-x64/node.exe', nodeExe);
fs.cpSync(distDir, publicOut, { recursive: true, force: true });

requireFile(path.join(outDir, 'server.cjs'), 'bundled Node.js server');
requireFile(nodeExe, 'standalone Windows 7 Node.js runtime');
requireFile(path.join(outDir, 'sql-wasm.wasm'), 'copied sql.js WebAssembly runtime');
requireFile(path.join(publicOut, 'index.html'), 'copied frontend');

console.log('Windows 7 standalone bundle verified:');
console.log('  win7-dist/server.cjs');
console.log('  win7-dist/node.exe (Node 12.22.12 for Windows 7)');
console.log('  win7-dist/sql-wasm.wasm');
console.log('  win7-dist/public/index.html');
