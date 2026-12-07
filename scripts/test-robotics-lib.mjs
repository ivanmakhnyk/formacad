// Validates every module in libraries/robotics/catalog.json across .visual, .cutout, and .collision modes,
// plus builds and checks libraries/robotics/examples/rover_4wd.forma.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build/core/src/index.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LIB_DIR = path.join(ROOT, 'libraries', 'robotics');
const CATALOG_PATH = path.join(LIB_DIR, 'catalog.json');

const toSlash = (p) => p.replace(/\\/g, '/');

const diskHost = {
  readBytes: (p) => new Uint8Array(fs.readFileSync(p)),
  isFile: (p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  },
  cwd: () => toSlash(ROOT),
};

const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
let passed = 0;
let failed = 0;

function check(label, ok, detail = '') {
  if (ok) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL  ${label}${detail ? ': ' + detail : ''}`);
  }
}

for (const part of catalog.parts) {
  const absFile = path.join(LIB_DIR, part.file);
  if (!fs.existsSync(absFile)) {
    check(`${part.id} exists`, false, `missing ${part.file}`);
    continue;
  }

  for (const mode of ['visual', 'cutout', 'collision']) {
    const src = [
      `import "./${part.file}" as M`,
      `M.${part.component}(mode: .${mode})`,
    ].join('\n');

    const res = build({
      host: diskHost,
      file: toSlash(path.join(LIB_DIR, '__test__.forma')),
      source: src,
      quality: 'draft',
      layer: mode === 'visual' ? 'reference' : null,
    });

    if (!res.report.ok) {
      check(`${part.id} (.${mode})`, false, res.report.error?.message || 'build error');
    } else {
      const totalTris = (res.layers || []).reduce((s, l) => s + l.triangles, 0);
      check(`${part.id} (.${mode})`, totalTris > 0, totalTris === 0 ? '0 triangles produced' : '');
    }
  }
}

// Validate the full 4WD rover assembly example
const roverFile = toSlash(path.join(LIB_DIR, 'examples', 'rover_4wd.forma'));
const roverRes = build({ host: diskHost, file: roverFile, quality: 'draft' });
if (!roverRes.report.ok) {
  check('examples/rover_4wd.forma', false, roverRes.report.error?.message || 'build error');
} else {
  const logLines = (roverRes.report.log || []).map((e) => e.text);
  const hasSimLink = logLines.some((l) => l.startsWith('SIM_LINK '));
  const hasSimJoint = logLines.some((l) => l.startsWith('SIM_JOINT '));
  check('examples/rover_4wd.forma build', roverRes.report.triangles > 0 && roverRes.report.watertight === true,
    `triangles=${roverRes.report.triangles} watertight=${roverRes.report.watertight}`);
  check('examples/rover_4wd.forma SIM_LINK/SIM_JOINT logs', hasSimLink && hasSimJoint,
    `hasSimLink=${hasSimLink} hasSimJoint=${hasSimJoint}`);
}

console.log(`Robotics library check: ${passed} passed, ${failed} failed (${catalog.parts.length} parts).`);
if (failed > 0) process.exit(1);
