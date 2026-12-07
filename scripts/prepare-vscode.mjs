// Prepares packages/vscode/ for standalone .vsix packaging by bundling build/core/ and Manifold WASM.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VSCODE_DIR = path.join(ROOT, 'packages', 'vscode');
const CORE_SRC = path.join(ROOT, 'build', 'core');
const CORE_DST = path.join(VSCODE_DIR, 'core');
const MANIFOLD_SRC = path.join(ROOT, 'node_modules', 'manifold-3d');
const VENDOR_DST = path.join(VSCODE_DIR, 'vendor', 'manifold-3d');

if (!fs.existsSync(CORE_SRC)) {
  console.error('build/core/ is missing — run `npm run build` first.');
  process.exit(1);
}
if (!fs.existsSync(MANIFOLD_SRC)) {
  console.error('node_modules/manifold-3d/ is missing — run `npm install` first.');
  process.exit(1);
}

fs.rmSync(CORE_DST, { recursive: true, force: true });
fs.cpSync(CORE_SRC, CORE_DST, { recursive: true });
// packages/vscode/package.json is CommonJS, while core/ is ESM
fs.writeFileSync(path.join(CORE_DST, 'package.json'), '{\n  "type": "module"\n}\n');

// Bundle only manifold.js + manifold.wasm into vendor/manifold-3d/ so `vsce package --no-dependencies` includes them
fs.rmSync(VENDOR_DST, { recursive: true, force: true });
fs.mkdirSync(VENDOR_DST, { recursive: true });
for (const file of ['manifold.js', 'manifold.wasm']) {
  fs.copyFileSync(path.join(MANIFOLD_SRC, file), path.join(VENDOR_DST, file));
}
fs.writeFileSync(path.join(VENDOR_DST, 'package.json'), '{\n  "type": "module"\n}\n');

// Clean up any stale node_modules in packages/vscode
fs.rmSync(path.join(VSCODE_DIR, 'node_modules'), { recursive: true, force: true });

console.log('Prepared packages/vscode/core and packages/vscode/vendor/manifold-3d.');
