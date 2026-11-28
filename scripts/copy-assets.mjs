// Copies runtime assets (std/*.forma and fonts/*.ttf) into build/core/ so the npm package is self-contained.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function copyFiles(fromRel, toRel, ext) {
  const from = path.join(ROOT, fromRel);
  const to = path.join(ROOT, toRel);
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (name.endsWith(ext)) {
      fs.copyFileSync(path.join(from, name), path.join(to, name));
    }
  }
}

copyFiles('packages/core/std', 'build/core/std', '.forma');
copyFiles('packages/core/fonts', 'build/core/fonts', '.ttf');
