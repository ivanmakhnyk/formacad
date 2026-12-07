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
    });

    if (!res.report.ok) {
      check(`${part.id} (.${mode})`, false, res.report.error?.message || 'build error');
    } else {
      const totalTris = (res.layers || []).reduce((s, l) => s + l.triangles, 0);
      check(`${part.id} (.${mode})`, totalTris > 0, totalTris === 0 ? '0 triangles produced' : '');
    }
  }
}

// Validate full robot assembly examples
for (const exName of ['rover_4wd.forma', 'ghex_v1.forma']) {
  const exFile = toSlash(path.join(LIB_DIR, 'examples', exName));
  const exRes = build({ host: diskHost, file: exFile, quality: 'draft' });
  if (!exRes.report.ok) {
    check(`examples/${exName}`, false, exRes.report.error?.message || 'build error');
  } else {
    const logLines = (exRes.report.log || []).map((e) => e.text);
    const hasSimLink = logLines.some((l) => l.startsWith('SIM_LINK '));
    const hasSimJoint = logLines.some((l) => l.startsWith('SIM_JOINT '));
    check(`examples/${exName} build`, exRes.report.triangles > 0 && exRes.report.watertight === true,
      `triangles=${exRes.report.triangles} watertight=${exRes.report.watertight}`);
    check(`examples/${exName} SIM_LINK/SIM_JOINT logs`, hasSimLink && hasSimJoint,
      `hasSimLink=${hasSimLink} hasSimJoint=${hasSimJoint}`);
  }
}

console.log(`Robotics library check: ${passed} passed, ${failed} failed (${catalog.parts.length} parts).`);
if (failed > 0) process.exit(1);
