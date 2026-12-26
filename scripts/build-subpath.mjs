import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const env = {
  ...process.env,
  VITE_BASE_PATH: '/ashen-oath/',
};

function runNodeBin(binRelativePath, args = []) {
  const binPath = path.join(rootDir, binRelativePath);
  const res = spawnSync(process.execPath, [binPath, ...args], {
    cwd: rootDir,
    env,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

console.log('[build-subpath] Building ASHEN OATH with VITE_BASE_PATH=/ashen-oath/');
runNodeBin('node_modules/typescript/bin/tsc', ['--noEmit']);
runNodeBin('node_modules/vite/bin/vite.js', ['build']);
console.log('[build-subpath] Subpath build complete.');
