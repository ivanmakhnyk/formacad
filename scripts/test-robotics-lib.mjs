// Validates every module in libraries/robotics/catalog.json across .visual, .cutout, and .collision modes,
// plus assembly, mounting and export checks for the rover and GHex.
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

function sample(source) {
  return build({ host: diskHost, file: toSlash(path.join(LIB_DIR, '__test__.forma')), source, inspect: true }).report;
}

const keepout = sample(`import "./actuators/servos/sg90.forma" as s
Box(size: 1mm)
s.SG90(mode: .keepout)`);
check('horn clearance stays out of exports', keepout.volume_mm3 === 1
  && keepout.layers.some(l => !l.export && l.triangles > 0));

for (const [axis, dir] of [[0, '[1,0,0]'], [1, '[0,1,0]'], [2, '[0,0,1]']]) {
  const prelude = `import "./_core/types.forma" as t
import "./_core/helpers.forma" as h
let holes = [t.MountHole(dir: ${dir})]`;
  const cutter = sample(prelude + '\nh.HolePatternCutout(holes: holes, depth: 12mm)');
  const post = sample(prelude + '\nh.StandoffPattern(holes: holes, height: 12mm)');
  check(`mounting pattern follows ${dir}`, cutter.size_mm?.[axis] === 12
    && post.bbox_mm?.min[axis] === 0 && post.bbox_mm?.max[axis] === 12);
}

for (const spec of ['mecanum60Left', 'mecanum60Right', 'mecanum80Left']) {
  const wheel = sample(`import "./locomotion/wheels/mecanum_wheel.forma" as m
m.MecanumWheel(spec: m.${spec})`);
  check(`${spec} rollers reach the hub and stay inside the nominal diameter`,
    wheel.watertight && wheel.inspect.bodies.length === 1
      && Math.max(...wheel.size_mm) <= (spec === 'mecanum80Left' ? 80 : 60));
}

// Validate full robot assembly examples
for (const exName of ['rover_4wd.forma', 'ghex_v1.forma']) {
  const exFile = toSlash(path.join(LIB_DIR, 'examples', exName));
  const exRes = build({ host: diskHost, file: exFile, quality: 'draft' });
  if (!exRes.report.ok) {
    check(`examples/${exName}`, false, exRes.report.error?.message || 'build error');
  } else {
    const logLines = (exRes.report.log || []).map((e) => e.text);
    const links = exRes.layers.filter(l => l.export).map(l => l.name);
    const records = logLines.filter(l => /^SIM_(LINK|JOINT) /.test(l))
      .map(l => JSON.parse(l.slice(l.indexOf(' ') + 1)));
    const joints = records.filter(r => r.child);
    check(`examples/${exName} build`, exRes.report.triangles > 0 && exRes.report.watertight === true);
    check(`examples/${exName} numeric joint positions and matching export layers`,
      records.some(r => r.name === 'link_chassis')
      && records.every(r => r.pos_mm.length === 3 && r.pos_mm.every(Number.isFinite))
      && joints.length === (exName === 'ghex_v1.forma' ? 6 : 4)
      && joints.every(j => links.includes(j.parent) && links.includes(j.child)));
  }
}

const swing = build({
  host: diskHost, file: toSlash(path.join(LIB_DIR, 'examples/ghex_v1.forma')),
  defines: { gaitMode: '.sync', gaitAngle: '315deg' },
});
check('GHex clears the ground during synchronous swing', swing.report.bbox_mm?.min[2] === 0);

console.log(`Robotics library check: ${passed} passed, ${failed} failed (${catalog.parts.length} parts).`);
if (failed > 0) process.exit(1);
