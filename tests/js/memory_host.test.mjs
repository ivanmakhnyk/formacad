// The core must work without a disk (browser, VSCode): files live in memory.
//   node tests/js/memory_host.test.mjs
import { build, MemoryHost, stlBytes } from '../../build/core/src/index.js';

const host = new MemoryHost({
  '/project/lib/parts.forma': 'func half(x: Length) -> Length { x / 2 }\ncomponent Peg(h: Length = 5mm) { Cylinder(d: 4mm, h: h) }',
  '/project/main.forma': [
    'import "lib/parts.forma" as parts',
    'param size = 20mm',
    'Union {',
    '    Box(size: size)',
    '    parts.Peg(h: parts.half(x: size)).at(z: size)',
    '}',
  ].join('\n'),
});

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? '  ok ' : '  FAIL'} ${name}${cond ? '' : ' ' + detail}`);
  if (!cond) failures++;
};

const r = build({ host, file: '/project/main.forma' });
check('builds from memory', r.report.ok, JSON.stringify(r.report.error));
check('size', JSON.stringify(r.report.size_mm) === JSON.stringify([20, 20, 30]), JSON.stringify(r.report.size_mm));
check('closed mesh', r.report.watertight === true);
const stl = stlBytes(r.polys);
check('STL bytes', stl.length === 84 + 50 * r.report.triangles);

const o = build({ host, file: '/project/main.forma', defines: { size: '10mm' } });
check('param override', JSON.stringify(o.report.size_mm) === JSON.stringify([10, 10, 15]), JSON.stringify(o.report.size_mm));

const e = build({ host, file: '/project/main.forma', source: 'Spher(r: 1mm)' });
check('error with position', !e.report.ok && e.report.error.line === 1 && e.report.error.column === 1
  && e.report.error.message.includes("did you mean 'Sphere'"), JSON.stringify(e.report.error));

const u = build({ host, file: null, source: 'Sphere(r: 5mm)' });
check('unsaved code (no file)', u.report.ok);

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exitCode = failures ? 1 : 0;
