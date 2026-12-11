// The core must work without a disk (browser, VSCode): files live in memory.
//   node tests/js/memory_host.test.mjs
import { convertScad, normalizeModelLink, includeCandidates, scanIncludes, fetchFailureReason } from '../../build/core/src/index.js';
import { Interp, Parser, lex, openEdges } from '../../build/core/src/index.js';
import { build, dxfText, evalAnimateProgress, glbBytes, gltfText, isManifoldReady, MemoryHost, pdfText, sampleAnimatedFrame, sampleAnimatedParams, stlBytes, svgText, threeMfBytes } from '../../build/core/src/index.js';
import { renderPreviewPng } from '../../build/cli/src/preview.js';
import { csgIntersect, volume } from '../../build/core/src/geometry.js';
import { STD_DOCS } from '../../scripts/std-docs.mjs';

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

check('manifold engine active', isManifoldReady() === true);

const mc = build({
  host, file: null,
  source: 'Difference { Box(size: 20mm).color(.red); Sphere(r: 8mm).at(z: 20mm).color(.blue) }',
});
const colorSet = new Set((mc.polys ?? []).map((p) => p.c));
check('manifold preserves colors across Difference',
  mc.report.ok && mc.report.watertight && colorSet.has('#d64541') && colorSet.has('#3a78c9'),
  JSON.stringify([...colorSet]));

const mh = build({
  host, file: null,
  source: 'Hull { Sphere(r: 5mm); Sphere(r: 5mm).at(x: 20mm) }',
});
check('manifold 3D hull', mh.report.ok && mh.report.watertight && mh.report.size_mm[0] > 29.8 && mh.report.size_mm[2] === 10,
  JSON.stringify(mh.report));

// 2D offset
const offRound = build({
  host, file: null,
  source: 'Rect(size: 20mm).offset(r: 3mm).extrude(height: 5mm)',
});
check('2D offset(r:) rounded grow', offRound.report.ok && offRound.report.watertight
  && Math.abs(offRound.report.size_mm[0] - 26) < 0.05 && Math.abs(offRound.report.size_mm[2] - 5) < 0.01,
  JSON.stringify(offRound.report));

const offMiter = build({
  host, file: null,
  source: 'Rect(size: 20mm).offset(delta: -2mm, join: .miter).extrude(height: 4mm)',
});
check('2D offset(delta:, join: .miter) shrink', offMiter.report.ok && offMiter.report.watertight
  && JSON.stringify(offMiter.report.size_mm) === JSON.stringify([16, 16, 4]),
  JSON.stringify(offMiter.report));

const offErr = build({ host, file: null, source: 'Box(size: 10mm).offset(r: 1mm)' });
check('offset rejects 3D shape', !offErr.report.ok && offErr.report.error.message.includes('2D shapes'),
  JSON.stringify(offErr.report.error));

// 3D -> 2D slice & project
const sl = build({
  host, file: null,
  source: 'Cone(r1: 10mm, r2: 0mm, h: 20mm).slice(z: 10mm).extrude(height: 2mm)',
});
check('3D slice(z:) cross-section', sl.report.ok && sl.report.watertight
  && Math.abs(sl.report.size_mm[0] - 10) < 0.1 && sl.report.size_mm[2] === 2,
  JSON.stringify(sl.report));

const pr = build({
  host, file: null,
  source: 'Union { Box(size: 10mm); Box(size: 10mm).at(x: 15mm, z: 20mm) }.project().extrude(height: 3mm)',
});
check('3D project() silhouette', pr.report.ok && pr.report.watertight
  && JSON.stringify(pr.report.size_mm) === JSON.stringify([25, 10, 3]),
  JSON.stringify(pr.report));

const prErr = build({ host, file: null, source: 'Circle(r: 5mm).project()' });
check('project rejects 2D shape', !prErr.report.ok && prErr.report.error.message.includes('3D shapes'),
  JSON.stringify(prErr.report.error));

// Minkowski (3D & 2D)
const mk3 = build({
  host, file: null,
  source: 'Minkowski { Box(size: 10mm); Sphere(r: 2mm) }',
});
check('Minkowski 3D rounded box', mk3.report.ok && mk3.report.watertight
  && Math.abs(mk3.report.size_mm[0] - 14) < 0.1 && Math.abs(mk3.report.size_mm[2] - 14) < 0.1,
  JSON.stringify(mk3.report));

const mk2 = build({
  host, file: null,
  source: 'Minkowski { Rect(size: 10mm); Circle(r: 2mm) }.extrude(height: 3mm)',
});
check('Minkowski 2D rounded rect', mk2.report.ok && mk2.report.watertight
  && Math.abs(mk2.report.size_mm[0] - 14) < 0.1 && mk2.report.size_mm[2] === 3,
  JSON.stringify(mk2.report));

// Polyhedron (tetrahedron + auto-flip inverted winding + bounds error)
const ph = build({
  host, file: null,
  source: 'Polyhedron(points: [[0mm, 0mm, 0mm], [10mm, 0mm, 0mm], [0mm, 10mm, 0mm], [0mm, 0mm, 10mm]], faces: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]])',
});
check('Polyhedron tetrahedron', ph.report.ok && ph.report.watertight
  && JSON.stringify(ph.report.size_mm) === JSON.stringify([10, 10, 10])
  && Math.abs(ph.report.volume_mm3 - 166.7) < 0.2,
  JSON.stringify(ph.report));

const phFlip = build({
  host, file: null,
  source: 'Polyhedron(points: [[0mm, 0mm, 0mm], [10mm, 0mm, 0mm], [0mm, 10mm, 0mm], [0mm, 0mm, 10mm]], faces: [[0, 1, 2], [0, 3, 1], [1, 3, 2], [2, 3, 0]])',
});
check('Polyhedron auto-flips inward winding', phFlip.report.ok && phFlip.report.watertight && phFlip.report.volume_mm3 > 166,
  JSON.stringify(phFlip.report));

const phErr = build({
  host, file: null,
  source: 'Polyhedron(points: [[0,0,0],[1,0,0],[0,1,0],[0,0,1]], faces: [[0,1,9],[0,1,3],[1,2,3],[2,0,3]])',
});
check('Polyhedron out-of-range face index error', !phErr.report.ok && phErr.report.error.message.includes('out of range'),
  JSON.stringify(phErr.report.error));

// 3MF export round-trip with colors
const m3 = build({
  host, file: null,
  source: 'Union { Box(size: 10mm).color(.red); Box(size: 6mm).at(z: 10mm).color(.blue) }',
});
const mfBytes = threeMfBytes(m3.polys, 'TwoColor');
const mfHost = new MemoryHost({ '/p/part.3mf': mfBytes, '/p/main.forma': 'Import("part.3mf")' }, '/p/');
const m3Back = build({ host: mfHost, file: '/p/main.forma' });
const m3Colors = new Set((m3Back.polys ?? []).map((p) => p.c?.slice(0, 7).toLowerCase()));
check('3MF export round-trip preserves geometry & colors',
  m3Back.report.ok && m3Back.report.watertight
  && JSON.stringify(m3Back.report.size_mm) === JSON.stringify([10, 10, 16])
  && m3Colors.has('#d64541') && m3Colors.has('#3a78c9'),
  JSON.stringify({ report: m3Back.report, colors: [...m3Colors] }));

// 2D SVG & DXF export (with hole) + SVG round-trip
const plate2d = build({
  host, file: null, allow2d: true,
  source: 'Difference { Rect(size: 30mm); Circle(r: 5mm) }',
});
check('allow2d builds flat 2D shape', plate2d.report.ok && plate2d.is2d === true, JSON.stringify(plate2d.report));

const svgOut = svgText(plate2d.polys, true);
const svgHost = new MemoryHost({ '/p/plate.svg': svgOut, '/p/main.forma': 'Import("plate.svg").extrude(height: 4mm)' }, '/p/');
const svgBack = build({ host: svgHost, file: '/p/main.forma' });
check('SVG export round-trip preserves size & hole',
  svgBack.report.ok && svgBack.report.watertight
  && Math.abs(svgBack.report.size_mm[0] - 30) < 0.05 && Math.abs(svgBack.report.size_mm[1] - 30) < 0.05
  && svgBack.report.size_mm[2] === 4 && Math.abs(svgBack.report.volume_mm3 - 3290) < 25,
  JSON.stringify(svgBack.report));

const dxfOut = dxfText(plate2d.polys, true);
const polyCount = (dxfOut.match(/\nPOLYLINE\n/g) ?? []).length;
check('DXF export R12 with outer + hole polylines',
  dxfOut.includes('AC1009') && dxfOut.includes('$INSUNITS') && polyCount === 2 && dxfOut.trimEnd().endsWith('EOF'),
  `polylines=${polyCount}`);

const svg3d = svgText(m3.polys, false);
check('SVG export auto-projects 3D shape', svg3d.includes('width="10mm"') && svg3d.includes('height="10mm"'),
  svg3d.slice(0, 180));

// 2D & 3D .fillet() and .chamfer() with edges:
const f2d = build({ host, file: null, source: 'Rect(size: 20mm).fillet(r: 3mm).extrude(height: 5mm)' });
check('2D fillet(r:)', f2d.report.ok && f2d.report.watertight
  && Math.abs(f2d.report.size_mm[0] - 20) < 0.05 && f2d.report.volume_mm3 > 1950 && f2d.report.volume_mm3 < 1975,
  JSON.stringify(f2d.report));

const c2d = build({ host, file: null, source: 'Rect(size: 20mm).chamfer(size: 2mm).extrude(height: 5mm)' });
check('2D chamfer(size:)', c2d.report.ok && c2d.report.watertight
  && JSON.stringify(c2d.report.size_mm) === JSON.stringify([20, 20, 5]) && Math.abs(c2d.report.volume_mm3 - 1960) < 1,
  JSON.stringify(c2d.report));

const fBoxAll = build({ host, file: null, source: 'Box(width: 40mm, depth: 30mm, height: 20mm).fillet(r: 3mm)' });
check('3D Box fillet(.all)', fBoxAll.report.ok && fBoxAll.report.watertight
  && JSON.stringify(fBoxAll.report.size_mm) === JSON.stringify([40, 30, 20]) && fBoxAll.report.volume_mm3 < 24000,
  JSON.stringify(fBoxAll.report));

const cBoxAll = build({ host, file: null, source: 'Box(width: 40mm, depth: 30mm, height: 20mm).chamfer(size: 2mm)' });
check('3D Box chamfer(.all)', cBoxAll.report.ok && cBoxAll.report.watertight
  && JSON.stringify(cBoxAll.report.size_mm) === JSON.stringify([40, 30, 20]) && cBoxAll.report.volume_mm3 < 24000,
  JSON.stringify(cBoxAll.report));

const boxChain = build({
  host, file: null,
  source: 'Box(width: 40mm, depth: 30mm, height: 20mm).fillet(r: 4mm, edges: .vertical).chamfer(1.5mm, edges: .top)',
});
check('3D Box chained .fillet(.vertical).chamfer(.top)', boxChain.report.ok && boxChain.report.watertight
  && JSON.stringify(boxChain.report.size_mm) === JSON.stringify([40, 30, 20]),
  JSON.stringify(boxChain.report));

const boxSides = build({
  host, file: null,
  source: 'Box(size: 20mm).chamfer(size: 2mm, edges: [.front, .left])',
});
check('3D Box selective edges [.front, .left]', boxSides.report.ok && boxSides.report.watertight
  && JSON.stringify(boxSides.report.size_mm) === JSON.stringify([20, 20, 20]) && boxSides.report.volume_mm3 < 8000,
  JSON.stringify(boxSides.report));

const boxAxis = build({
  host, file: null,
  source: 'Box(size: 20mm).fillet(r: 2mm, edges: .x)',
});
check('3D Box axis selector .x', boxAxis.report.ok && boxAxis.report.watertight
  && JSON.stringify(boxAxis.report.size_mm) === JSON.stringify([20, 20, 20]) && boxAxis.report.volume_mm3 < 8000,
  JSON.stringify(boxAxis.report));

const cylChain = build({
  host, file: null,
  source: 'Cylinder(d: 20mm, h: 15mm).chamfer(1.5mm, edges: .top).fillet(r: 2mm, edges: .bottom)',
});
check('3D Cylinder chained .chamfer(.top).fillet(.bottom)', cylChain.report.ok && cylChain.report.watertight
  && Math.abs(cylChain.report.size_mm[0] - 20) < 0.05 && cylChain.report.size_mm[2] === 15,
  JSON.stringify(cylChain.report));

const rotBefore = build({ host, file: null, source: 'Cylinder(d: 20mm, h: 15mm).rotate(x: 90deg).chamfer(2mm, edges: .top)' });
const rotAfter = build({ host, file: null, source: 'Cylinder(d: 20mm, h: 15mm).chamfer(2mm, edges: .top).rotate(x: 90deg)' });
check('bevel is order-independent with .rotate()',
  rotBefore.report.ok && rotAfter.report.ok
  && JSON.stringify(rotBefore.report.size_mm) === JSON.stringify(rotAfter.report.size_mm)
  && Math.abs(rotBefore.report.volume_mm3 - rotAfter.report.volume_mm3) < 0.2,
  JSON.stringify({ rotBefore: rotBefore.report, rotAfter: rotAfter.report }));

const edgeErr = build({ host, file: null, source: 'Box(size: 10mm).fillet(r: 1mm, edges: .tp)' });
check('unknown edge selector gives hint', !edgeErr.report.ok && edgeErr.report.error.message.includes("did you mean 'top'"),
  JSON.stringify(edgeErr.report.error));

const edge2dErr = build({ host, file: null, source: 'Rect(size: 10mm).fillet(r: 1mm, edges: .top)' });
check('2D fillet rejects edges:', !edge2dErr.report.ok && edge2dErr.report.error.message.includes('2D shapes'),
  JSON.stringify(edge2dErr.report.error));

// Font & Text (bundled Roboto Regular/Bold, multilingual, multiline, custom .ttf)
const tBasic = build({ host, file: null, source: 'Text("FORMA").extrude(height: 2mm)' });
check('Text default Roboto', tBasic.report.ok && tBasic.report.watertight
  && tBasic.report.size_mm[0] > 20 && tBasic.report.size_mm[2] === 2,
  JSON.stringify(tBasic.report));

const tFontReuse = build({
  host, file: null,
  source: [
    'let heading = Font(size: 14mm, weight: .bold, spacing: 1.05)',
    'let sub = Font(heading, size: 8mm)',
    'Union {',
    '  Text("FORMA", font: heading).extrude(height: 2mm)',
    '  sub.text("v2.0").at(y: -12mm).extrude(height: 1.5mm)',
    '}',
  ].join('\n'),
});
check('Font reusable + derived + .text()', tFontReuse.report.ok && tFontReuse.report.watertight
  && tFontReuse.report.size_mm[2] === 2,
  JSON.stringify(tFontReuse.report));

const tCyrillic = build({ host, file: null, source: 'Text("Привіт, Їжак!", size: 12mm).extrude(height: 2mm)' });
check('Text Ukrainian/Cyrillic + composite glyphs', tCyrillic.report.ok && tCyrillic.report.watertight
  && tCyrillic.report.size_mm[0] > 50 && tCyrillic.report.size_mm[2] === 2,
  JSON.stringify(tCyrillic.report));

const tMulti = build({ host, file: null, source: 'Text("Line 1\\nLine 2", size: 8mm, align: .left).extrude(height: 2mm)' });
check('Text multiline layout', tMulti.report.ok && tMulti.report.watertight
  && tMulti.report.size_mm[1] > 12 && tMulti.report.size_mm[2] === 2,
  JSON.stringify(tMulti.report));

const tPlaque = build({
  host, file: null,
  source: [
    'let f = Font(size: 12mm, weight: .bold)',
    'let label = Text("HI", font: f)',
    'Union { label.offset(r: 2mm).extrude(height: 3mm); label.extrude(height: 1mm).at(z: 3mm) }',
  ].join('\n'),
});
check('Text + .offset() plaque', tPlaque.report.ok && tPlaque.report.watertight && tPlaque.report.size_mm[2] === 4,
  JSON.stringify(tPlaque.report));

const fs = process.getBuiltinModule('fs');
const customFontBytes = new Uint8Array(fs.readFileSync('packages/core/fonts/Roboto-Bold.ttf'));
const fontHost = new MemoryHost({
  '/p/custom.ttf': customFontBytes,
  '/p/main.forma': 'let f = Font("custom.ttf", size: 12mm)\nText("Café Ω", font: f).extrude(height: 2mm)',
}, '/p/');
const tCustom = build({ host: fontHost, file: '/p/main.forma' });
check('Font custom .ttf file from host', tCustom.report.ok && tCustom.report.watertight
  && tCustom.report.size_mm[0] > 20 && tCustom.report.size_mm[2] === 2,
  JSON.stringify(tCustom.report));

const tEmptyErr = build({ host, file: null, source: 'Text("   ")' });
check('Text rejects empty string', !tEmptyErr.report.ok && tEmptyErr.report.error.message.includes('must not be empty'),
  JSON.stringify(tEmptyErr.report.error));

// Extruded angled polygon & Text 3D fillet/chamfer (all edge angles + holes)
const hexChamf = build({ host, file: null, source: 'Polygon(sides: 6, r: 15mm).extrude(height: 8mm).chamfer(2mm, edges: .top)' });
check('Extruded hexagon chamfer(.top) bevels all 6 angled edges',
  hexChamf.report.ok && hexChamf.report.watertight && Math.abs(hexChamf.report.volume_mm3 - 4505.8) < 5,
  JSON.stringify(hexChamf.report));

const textFillet = build({
  host, file: null,
  source: 'let f = Font(size: 12mm, weight: .bold)\nText("FO", font: f).extrude(height: 1.4mm).fillet(r: 0.4mm, edges: .top)',
});
check('Extruded Text fillet(.top) bevels curves, diagonals & holes',
  textFillet.report.ok && textFillet.report.watertight && textFillet.report.size_mm[2] === 1.4 && textFillet.report.volume_mm3 < 100,
  JSON.stringify(textFillet.report));

// .resize(x:, y:, z:, auto:)
const rsExact = build({ host, file: null, source: 'Box(width: 10mm, depth: 20mm, height: 5mm).resize(x: 40mm, z: 15mm)' });
check('3D resize(x:, z:)', rsExact.report.ok && JSON.stringify(rsExact.report.size_mm) === JSON.stringify([40, 20, 15]),
  JSON.stringify(rsExact.report));

const rsAuto = build({ host, file: null, source: 'Box(width: 10mm, depth: 20mm, height: 5mm).resize(x: 30mm, auto: true)' });
check('3D resize(x:, auto: true) proportional', rsAuto.report.ok && JSON.stringify(rsAuto.report.size_mm) === JSON.stringify([30, 60, 15]),
  JSON.stringify(rsAuto.report));

const rsAutoList = build({ host, file: null, source: 'Box(width: 10mm, depth: 20mm, height: 5mm).resize(x: 20mm, auto: [false, true, false])' });
check('3D resize auto list', rsAutoList.report.ok && JSON.stringify(rsAutoList.report.size_mm) === JSON.stringify([20, 40, 5]),
  JSON.stringify(rsAutoList.report));

const rs2d = build({ host, file: null, source: 'Rect(width: 10mm, height: 5mm).resize(x: 30mm, auto: true).extrude(height: 4mm)' });
check('2D resize(x:, auto: true)', rs2d.report.ok && JSON.stringify(rs2d.report.size_mm) === JSON.stringify([30, 15, 4]),
  JSON.stringify(rs2d.report));

const rs2dErr = build({ host, file: null, source: 'Rect(size: 10mm).resize(z: 5mm)' });
check('2D resize rejects z:', !rs2dErr.report.ok && rs2dErr.report.error.message.includes('no z'),
  JSON.stringify(rs2dErr.report.error));

// Layers (.default, .debug, .reference, .hidden, reusable Layer(...), --layer filter)
const lyDebug = build({
  host, file: null,
  source: 'Difference { Box(size: 20mm); Cylinder(d: 8mm, h: 25mm).at(z: -2mm).layer(.debug) }',
});
check('layer .debug cuts model and records overlay layer',
  lyDebug.report.ok && lyDebug.report.watertight && lyDebug.report.volume_mm3 < 7200
  && lyDebug.layers.some((l) => l.name === 'debug' && l.overlay && !l.export && l.triangles > 0),
  JSON.stringify(lyDebug.report));

const lyCustom = build({
  host, file: null,
  source: [
    'let lid = Layer("Lid", color: .blue)',
    'let pcb = Layer("PCB", color: .green, opacity: 0.35, export: false)',
    'Union {',
    '  Box(width: 40mm, depth: 30mm, height: 10mm)',
    '  Box(width: 40mm, depth: 30mm, height: 3mm).at(z: 10mm).layer(lid)',
    '  Box(width: 20mm, depth: 15mm, height: 2mm).at(z: 2mm).layer(pcb)',
    '}',
  ].join('\n'),
});
const lyNames = (lyCustom.layers ?? []).map((l) => l.name);
check('custom Layer(...) tracks export & non-export layers separately',
  lyCustom.report.ok && lyCustom.report.watertight
  && JSON.stringify(lyCustom.report.size_mm) === JSON.stringify([40, 30, 13])
  && lyNames.includes('Lid') && lyNames.includes('PCB')
  && lyCustom.layers.find((l) => l.name === 'PCB').export === false,
  JSON.stringify({ size: lyCustom.report.size_mm, layers: lyCustom.report.layers }));

const lyFilter = build({
  host, file: null, layer: 'Lid',
  source: [
    'let lid = Layer("Lid", color: .blue)',
    'Union {',
    '  Box(width: 40mm, depth: 30mm, height: 10mm)',
    '  Box(width: 40mm, depth: 30mm, height: 3mm).at(z: 10mm).layer(lid)',
    '}',
  ].join('\n'),
});
check('build({ layer: "Lid" }) exports only selected layer',
  lyFilter.report.ok && JSON.stringify(lyFilter.report.size_mm) === JSON.stringify([40, 30, 3]),
  JSON.stringify(lyFilter.report));

const lyRef = build({
  host, file: null,
  source: 'let ref = Box(size: 50mm).layer(.reference)\nBox(width: ref.width / 2, depth: 10mm, height: 10mm)',
});
check('layer .reference is measurable but excluded from export',
  lyRef.report.ok && JSON.stringify(lyRef.report.size_mm) === JSON.stringify([25, 10, 10])
  && lyRef.layers.some((l) => l.name === 'reference' && !l.export),
  JSON.stringify(lyRef.report));

// Built-in standard libraries (std/*.forma)
// Count separate solids after the demo's Union. A watertight mesh can still fuse moving parts.
const plateBodies = {
  mechanics: 6, gridfinity: 5, robotics: 6, fluidics: 6, rigging: 6, cable_management: 7,
  audio: 4, extrusions: 7, springs: 5, honeycomb_wall: 5, joints: 4, enclosures: 2,
};
for (const lib of STD_DOCS) {
  const expected = plateBodies[lib.id];
  const sr = build({
    host: new MemoryHost({}, '/project/'), file: '/project/demo.forma',
    source: lib.demo, inspect: !!expected,
  });
  if (expected) {
    const bodies = sr.report.inspect?.bodies.filter(b => b.volume_mm3 > 0) ?? [];
    check(`std/${lib.id} keeps ${expected} separate parts on the plate`,
      bodies.length === expected && bodies.every(b => Math.abs(b.bbox_mm.min[2]) < 0.01),
      JSON.stringify(bodies));
  }
  check(`std/${lib.id}.forma demo builds watertight`,
    sr.report.ok && sr.report.watertight && sr.report.triangles > 0,
    JSON.stringify(sr.report.error ?? sr.report));
  if (lib.id === 'cable_management') {
    const draft = build({ host, file: '/project/demo.forma', source: lib.demo, quality: 'draft' });
    check('assembled drag chain also closes at preview resolution', draft.report.watertight);
  }
  const missing = lib.items
    .map(([sig]) => sig.split('(')[0].trim())
    .filter((name) => !new RegExp(`\\b${name}\\b`).test(lib.demo));
  check(`std/${lib.id}.forma demo covers all ${lib.items.length} documented items`,
    missing.length === 0,
    `missing: ${missing.join(', ')}`);
}

// Exercise the actual gallery programs at slider settings that previously broke the models.
function galleryModel(name, defines = {}) {
  const file = '/project/' + name + '.forma';
  const source = fs.readFileSync('examples/' + name + '.forma', 'utf8');
  return build({ host: new MemoryHost({ [file]: source }), file, defines, inspect: true });
}

const narrowCup = galleryModel('pencil_cup', { diameter: '40mm', holes: '16' });
check('small cup retains a continuous wall at maximum hole count',
  narrowCup.report.inspect?.bodies.length === 1 && narrowCup.report.watertight);
for (const teeth2 of ['13', '21', '22', '31']) {
  const gears = galleryModel('gear_train', { teeth2 });
  check(`tray and both gears stay separate with ${teeth2} driven teeth`,
    gears.report.inspect?.bodies.length === 3 && gears.report.watertight);
}

const piCase = galleryModel('raspberry_pi_case');
const piBoard = piCase.layers?.find(l => l.name === 'Board');
const piLid = piCase.layers?.find(l => l.name === 'Lid');
check('closed Pi lid clears the reference board and ports',
  piBoard && piLid && Math.abs(volume(csgIntersect(piBoard.polys, piLid.polys))) < 0.01);

// Engineering interference / clearance checks
const isZeroInterference = (res) =>
  (res.report.ok && (res.report.volume_mm3 ?? 0) < 0.01)
  || (!res.report.ok && /empty|nothing|no solid|no shapes/i.test(res.report.error?.message ?? ''));

const gearMesh = build({
  host: new MemoryHost({}, '/project/'), file: '/project/gear_fit.forma',
  source: [
    'import "std/mechanics.forma" as m',
    'let g1 = m.SpurGear(teeth: 16, mod: 2mm, thickness: 6mm, backlash: 0.15mm)',
    'let g2 = m.SpurGear(teeth: 24, mod: 2mm, thickness: 6mm, backlash: 0.15mm).rotate(z: m.meshAngle(teeth: 24)).at(x: m.centerDistance(z1: 16, z2: 24, mod: 2mm))',
    'Intersection { g1; g2 }',
  ].join('\n'),
});
check('involute SpurGear(16) + SpurGear(24) mesh with zero interference',
  isZeroInterference(gearMesh),
  JSON.stringify(gearMesh.report.error ?? { vol: gearMesh.report.volume_mm3 }));

const herrMesh = build({
  host: new MemoryHost({}, '/project/'), file: '/project/herr_fit.forma',
  source: [
    'import "std/mechanics.forma" as m',
    'let g1 = m.SpurGear(teeth: 12, mod: 2mm, thickness: 8mm, helix: 20deg, herringbone: true, backlash: 0.2mm)',
    'let g2 = m.SpurGear(teeth: 20, mod: 2mm, thickness: 8mm, helix: -20deg, herringbone: true, backlash: 0.2mm).rotate(z: m.meshAngle(teeth: 20)).at(x: m.centerDistance(z1: 12, z2: 20, mod: 2mm))',
    'Intersection { g1; g2 }',
  ].join('\n'),
});
check('herringbone SpurGear(12) + SpurGear(20) mesh with zero interference',
  isZeroInterference(herrMesh),
  JSON.stringify(herrMesh.report.error ?? { vol: herrMesh.report.volume_mm3 }));

const gfFit = build({
  host: new MemoryHost({}, '/project/'), file: '/project/gf_fit.forma',
  source: [
    'import "std/gridfinity.forma" as gf',
    'Intersection { gf.Baseplate(x: 1, y: 1); gf.BaseFoot(magnets: false).at(z: 0.25mm) }',
  ].join('\n'),
});
check('Gridfinity BaseFoot fits inside Baseplate with zero interference',
  isZeroInterference(gfFit),
  JSON.stringify(gfFit.report.error ?? { vol: gfFit.report.volume_mm3 }));

const threadFit = build({
  host: new MemoryHost({}, '/project/'), file: '/project/thread_fit.forma',
  source: [
    'import "std/threads.forma" as t',
    'Intersection { t.MetricThread(d: 12mm, pitch: 2mm, h: 12mm); t.IsoNut(d: 12mm, pitch: 2mm, h: 8mm).at(z: 2mm) }',
  ].join('\n'),
});
check('MetricThread fits inside IsoNut with zero interference',
  isZeroInterference(threadFit),
  JSON.stringify(threadFit.report.error ?? { vol: threadFit.report.volume_mm3 }));

const gearAssert = build({
  host: new MemoryHost({}, '/project/'), file: '/project/gear_bad.forma',
  source: 'import "std/mechanics.forma" as m\nm.SpurGear(teeth: 3)',
});
check('SpurGear(teeth: 3) fails with assert message',
  !gearAssert.report.ok && gearAssert.report.error.message.includes('at least 6 teeth'),
  JSON.stringify(gearAssert.report.error));

const stdBad = build({
  host: new MemoryHost({}, '/project/'),
  file: '/project/test.forma',
  source: 'import "std/fastners.forma" as f\nBox(size: 10mm)',
});
check('unknown std/ library suggests did-you-mean',
  !stdBad.report.ok && stdBad.report.error.message.includes('std/fasteners.forma'),
  JSON.stringify(stdBad.report.error));

// param ranges, step, and choice lists (Option A)
const pRange = build({
  host, file: null,
  source: [
    'param height = 90mm in 30mm...200mm, step: 5mm',
    'param style = .round in [.round, .square]',
    'style == .round ? Cylinder(d: 20mm, h: height) : Box(width: 20mm, depth: 20mm, height: height)',
  ].join('\n'),
});
check('param in min...max, step: and in [...] populate param_meta',
  pRange.report.ok
  && pRange.report.param_meta?.height?.min === '30mm'
  && pRange.report.param_meta?.height?.max === '200mm'
  && pRange.report.param_meta?.height?.step === '5mm'
  && JSON.stringify(pRange.report.param_meta?.style?.options) === JSON.stringify(['.round', '.square']),
  JSON.stringify(pRange.report));

const pOverrideOk = build({
  host, file: null,
  defines: { height: '120mm', style: '.square' },
  source: [
    'param height = 90mm in 30mm...200mm, step: 5mm',
    'param style = .round in [.round, .square]',
    'style == .round ? Cylinder(d: 20mm, h: height) : Box(width: 20mm, depth: 20mm, height: height)',
  ].join('\n'),
});
check('param -D override within range & options succeeds',
  pOverrideOk.report.ok && pOverrideOk.report.size_mm[2] === 120,
  JSON.stringify(pOverrideOk.report));

const pOutOfRange = build({
  host, file: null,
  defines: { height: '250mm' },
  source: 'param height = 90mm in 30mm...200mm\nCylinder(d: 20mm, h: height)',
});
check('param -D override outside min...max fails clearly',
  !pOutOfRange.report.ok && pOutOfRange.report.error.message.includes('outside 30mm...200mm'),
  JSON.stringify(pOutOfRange.report.error));

const pBadOpt = build({
  host, file: null,
  defines: { style: '.hex' },
  source: 'param style = .round in [.round, .square]\nBox(size: 10mm)',
});
check('param -D override not in options list fails clearly',
  !pBadOpt.report.ok && pBadOpt.report.error.message.includes('must be one of'),
  JSON.stringify(pBadOpt.report.error));

const pUnitErr = build({
  host, file: null,
  source: 'param height = 90mm in 30deg...200deg\nCylinder(d: 20mm, h: height)',
});
check('param range unit mismatch fails clearly',
  !pUnitErr.report.ok && pUnitErr.report.error.message.includes("units don't match"),
  JSON.stringify(pUnitErr.report.error));

// String interpolation, concatenation, methods, indexing, and regex replace
const strOps = build({
  host, file: null,
  source: [
    'let size = 3',
    'let w = 20mm',
    'let s1 = "M\\(size)-\\(w)"',
    'assert(s1 == "M3-20mm", "interp failed: " + s1)',
    'assert(("  forma  ").trim().upper() == "FORMA", "trim/upper failed")',
    'assert("HELLO".lower() == "hello", "lower failed")',
    'assert("Привіт".count == 6 && "Привіт"[0] == "П" && "Привіт".last == "т", "unicode count/index failed")',
    'assert("a,b,c".split(",").join("-") == "a-b-c", "split/join failed")',
    'assert("abc".chars().count == 3, "chars failed")',
    'assert("M3x12".contains("3x") && "M3x12".startsWith("M3") && "M3x12".endsWith("12"), "predicates failed")',
    'assert("a-b-a".replace("a", "X") == "X-b-X", "plain replace failed")',
    'assert("M3 x 12mm".replace(regex: "\\\\d+", with: "#") == "M# x #mm", "regex replace failed")',
    'assert("Foo-42".replace(regex: "([a-z]+)-(\\\\d+)", with: "$2:$1", flags: "gi") == "42:Foo", "regex groups/flags failed")',
    'Text(s1, size: 8mm).extrude(height: 2mm)',
  ].join('\n'),
});
check('string interpolation, methods, indexing, and regex replace',
  strOps.report.ok && strOps.report.watertight,
  JSON.stringify(strOps.report.error ?? strOps.report));

const strBadRegex = build({
  host, file: null,
  source: 'let s = "abc".replace(regex: "[unclosed", with: "x")\nBox(size: 10mm)',
});
check('invalid regex in .replace reports clear error',
  !strBadRegex.report.ok && strBadRegex.report.error.message.includes('invalid regular expression'),
  JSON.stringify(strBadRegex.report.error));

// Deterministic Random(seed:) generator
const rng1 = build({
  host, file: null,
  source: [
    'let r1 = Random(seed: 42)',
    'let r2 = Random(seed: 42)',
    'let a = r1.next(in: 2mm...10mm)',
    'let b = r2.next(in: 2mm...10mm)',
    'assert(a == b && a >= 2mm && a <= 10mm, "determinism failed")',
    'let ang = r1.next(in: 0deg...360deg)',
    'assert(ang >= 0deg && ang <= 360deg, "angle range failed")',
    'let n = r1.int(in: 1...6)',
    'assert(n >= 1 && n <= 6 && n == floor(n), "int range failed")',
    'let flag = r1.bool(chance: 1.0)',
    'assert(flag == true, "bool failed")',
    'let col = r1.pick([.red, .blue, .orange])',
    'let arr = r1.list(count: 5, in: 3mm...6mm)',
    'assert(arr.count == 5 && arr[0] >= 3mm && arr[0] <= 6mm, "list failed")',
    'Sphere(r: a).color(col)',
  ].join('\n'),
});
check('Random(seed:) is deterministic and unit-aware',
  rng1.report.ok && rng1.report.watertight,
  JSON.stringify(rng1.report.error ?? rng1.report));

const rngUnitErr = build({
  host, file: null,
  source: 'let r = Random(seed: 1)\nlet x = r.next(in: 2mm...10deg)\nBox(size: 10mm)',
});
check('Random range rejects mismatched units',
  !rngUnitErr.report.ok && rngUnitErr.report.error.message.includes('same units'),
  JSON.stringify(rngUnitErr.report.error));

// Surface: math closure, inline heights, .dat file, and PNG heightmap
const surfClosure = build({
  host, file: null,
  source: 'Surface(width: 40mm, depth: 30mm, cols: 16, rows: 12, base: 2mm) { x, y in 3mm * sin(x / 10mm * 180deg) + 3mm }',
});
check('Surface math closure builds watertight solid with expected size',
  surfClosure.report.ok && surfClosure.report.watertight
  && Math.abs(surfClosure.report.size_mm[0] - 40) < 0.05
  && Math.abs(surfClosure.report.size_mm[1] - 30) < 0.05
  && surfClosure.report.size_mm[2] > 7.5 && surfClosure.report.size_mm[2] <= 8.05,
  JSON.stringify(surfClosure.report));

const surfHeights = build({
  host, file: null,
  source: 'Surface(heights: [[0mm, 2mm, 0mm], [2mm, 6mm, 2mm], [0mm, 2mm, 0mm]], width: 20mm, depth: 20mm, base: 1mm)',
});
check('Surface inline heights: builds watertight pyramid',
  surfHeights.report.ok && surfHeights.report.watertight
  && JSON.stringify(surfHeights.report.size_mm) === JSON.stringify([20, 20, 7]),
  JSON.stringify(surfHeights.report));

const surfDatHost = new MemoryHost({
  '/project/grid.dat': '# sample grid\n0 1 0\n1 4 1\n0 1 0\n',
  '/project/main.forma': 'Surface("grid.dat", width: 30mm, depth: 20mm, height: 8mm, base: 2mm)',
}, '/project/');
const surfDat = build({ host: surfDatHost, file: '/project/main.forma' });
check('Surface .dat file builds watertight solid scaled to height:',
  surfDat.report.ok && surfDat.report.watertight
  && JSON.stringify(surfDat.report.size_mm) === JSON.stringify([30, 20, 10]),
  JSON.stringify(surfDat.report));

const samplePng = renderPreviewPng(u.polys, 64, 48);
const surfPngHost = new MemoryHost({
  '/project/relief.png': samplePng,
  '/project/main.forma': 'Surface("relief.png", width: 40mm, height: 3mm, base: 1mm, invert: true, maxRes: 32)',
}, '/project/');
const surfPng = build({ host: surfPngHost, file: '/project/main.forma' });
check('Surface PNG image decodes, preserves aspect ratio, and builds watertight',
  surfPng.report.ok && surfPng.report.watertight
  && Math.abs(surfPng.report.size_mm[0] - 40) < 0.05
  && Math.abs(surfPng.report.size_mm[1] - 30) < 0.5
  && surfPng.report.size_mm[2] > 1.5 && surfPng.report.size_mm[2] <= 4.05,
  JSON.stringify(surfPng.report));

// User-defined struct records (fields, defaults, methods, .with(), structural ==, did-you-mean)
const stOk = build({
  host, file: null,
  source: [
    'struct BearingSpec {',
    '    od: Length = 22mm',
    '    id: Length = 8mm',
    '    width: Length = 7mm',
    '    func radius() -> Length { od / 2 }',
    '    func scaled(k: Number) -> Length { od * k }',
    '}',
    'let b608 = BearingSpec()',
    'let b625 = BearingSpec(od: 16mm, id: 5mm, width: 5mm)',
    'let wide = b625.with(width: 10mm)',
    'assert(b608.od == 22mm && b608.radius() == 11mm, "defaults/method failed")',
    'assert(b625.scaled(k: 2) == 32mm, "method args failed")',
    'assert(b625.width == 5mm && wide.width == 10mm && wide.od == 16mm, ".with immutability failed")',
    'assert(BearingSpec(od: 16mm, id: 5mm, width: 10mm) == wide, "structural == failed")',
    'assert(b608 != b625, "structural != failed")',
    'Cylinder(d: wide.od, h: wide.width)',
  ].join('\n'),
});
check('struct fields, defaults, methods, .with(), and == work',
  stOk.report.ok && stOk.report.watertight
  && Math.abs(stOk.report.size_mm[0] - 16) < 0.1 && stOk.report.size_mm[2] === 10,
  JSON.stringify(stOk.report.error ?? stOk.report));

const stTypo = build({
  host, file: null,
  source: 'struct Spec { width: Length = 10mm }\nlet s = Spec()\nBox(size: s.widht)',
});
check('struct unknown field suggests did-you-mean',
  !stTypo.report.ok && stTypo.report.error.message.includes("did you mean 'width'"),
  JSON.stringify(stTypo.report.error));

// Unquoted text param overrides (Playground & CLI -D label=Hello World)
const strParamUnquoted = build({
  host, file: null,
  defines: { label: 'Hello World', badge: 'DEV' },
  source: [
    'param label = "Forma"',
    'param badge = "PRO" in ["PRO", "DEV", "LAB"]',
    'assert(label == "Hello World" && badge == "DEV", "unquoted text param failed")',
    'Text(label, size: 8mm).extrude(height: 2mm)',
  ].join('\n'),
});
check('unquoted text param override works and sets param_meta.type = string',
  strParamUnquoted.report.ok && strParamUnquoted.report.watertight
  && strParamUnquoted.report.param_meta?.label?.type === 'string'
  && strParamUnquoted.report.param_meta?.badge?.type === 'string',
  JSON.stringify(strParamUnquoted.report.error ?? strParamUnquoted.report));

// Playground revision tracking prevents exporting stale geometry
const { BuildRevisionTracker, deriveViewportState } = await import('../../build/web/src/revision.js');
{
  const rev = new BuildRevisionTracker();
  // Initial state: nothing compiled yet
  check('revision tracker blocks export before first build', !rev.isCurrent());

  // 1. Build 20mm cube succeeds
  const rev1 = rev.current();
  rev.markCompiled(rev1);
  check('revision tracker allows export when compiled matches current', rev.isCurrent());

  // 2. User edits cube to 100mm (Auto off or during debounce)
  rev.bumpSource();
  check('revision tracker blocks export immediately after source edit', !rev.isCurrent());

  // 3. Starting a new build invalidates compiled result; edit during build keeps it stale
  const rev2 = rev.current();
  rev.invalidateCompiled();
  check('revision tracker blocks export while build is in flight', !rev.isCurrent());
  rev.bumpSource(); // user edits again before rev2 finishes
  rev.markCompiled(rev2); // rev2 finishes, but current is now rev3
  check('revision tracker blocks export if source changed during build', !rev.isCurrent());

  // 4. Rebuild at current revision restores export readiness
  const rev3 = rev.current();
  rev.markCompiled(rev3);
  check('revision tracker allows export after rebuilding current revision', rev.isCurrent());

  // 5. Parameter or quality change invalidates export until rebuilt
  rev.bumpParams();
  check('revision tracker blocks export after param change', !rev.isCurrent());
  rev.markCompiled(rev.current());
  rev.setQuality('fine');
  check('revision tracker blocks export after quality change', !rev.isCurrent());
  rev.markCompiled(rev.current());
  check('revision tracker allows export after quality rebuild', rev.isCurrent());

  // 6. 4-state viewport badge derivation
  check('viewport state derives ready / building / stale / failed',
    deriveViewportState({ busy: false, isCurrent: true, lastFailed: false }) === 'ready'
    && deriveViewportState({ busy: true, isCurrent: false, lastFailed: false }) === 'building'
    && deriveViewportState({ busy: true, isCurrent: false, lastFailed: true }) === 'building'
    && deriveViewportState({ busy: false, isCurrent: false, lastFailed: false }) === 'stale'
    && deriveViewportState({ busy: false, isCurrent: false, lastFailed: true }) === 'failed');
}

// Playground asset validation for PNG, DAT, CSV (Surface) & resolution limits
const {
  MAX_ASSET_BYTES, MAX_PROJECT_ASSET_BYTES,
  validateDroppedAsset, validateDroppedFileMeta, uniqueFilename, snippetForAsset,
} = await import('../../build/web/src/assets.js');
{
  // Helper to build minimal PNG header bytes (signature + IHDR)
  const makePngHeader = (w, h, bitDepth = 8, colorType = 0, interlace = 0) => {
    const buf = new Uint8Array(33);
    buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(buf.buffer);
    dv.setUint32(8, 13, false);
    buf.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
    dv.setUint32(16, w, false);
    dv.setUint32(20, h, false);
    buf[24] = bitDepth;
    buf[25] = colorType;
    buf[28] = interlace;
    return buf;
  };
  const enc = new TextEncoder();

  const okPng = validateDroppedAsset('photo.png', makePngHeader(128, 64));
  check('asset validator accepts valid PNG with dimensions', okPng.ok && okPng.kind === 'surface' && okPng.info === '128×64 px', JSON.stringify(okPng));

  const bigPng = validateDroppedAsset('huge.png', makePngHeader(5000, 5000));
  check('asset validator rejects oversized PNG (>4096px)', !bigPng.ok && bigPng.error.includes('4096'), JSON.stringify(bigPng));

  const interlacedPng = validateDroppedAsset('adam7.png', makePngHeader(64, 64, 8, 2, 1));
  check('asset validator rejects interlaced PNG', !interlacedPng.ok && interlacedPng.error.includes('interlaced'), JSON.stringify(interlacedPng));

  const badPng = validateDroppedAsset('fake.png', enc.encode('not a png at all'));
  check('asset validator rejects corrupt PNG', !badPng.ok && badPng.error.includes('not a valid PNG'), JSON.stringify(badPng));

  const okCsv = validateDroppedAsset('terrain.csv', enc.encode('# comment\n0, 1, 2\n1, 3, 2\n0, 1, 0\n'));
  check('asset validator accepts valid CSV height grid', okCsv.ok && okCsv.kind === 'surface' && okCsv.info === '3×3 grid', JSON.stringify(okCsv));

  const okDat = validateDroppedAsset('hill.dat', enc.encode('0 1\n2 3\n'));
  check('asset validator accepts valid DAT height grid', okDat.ok && okDat.kind === 'surface' && okDat.info === '2×2 grid', JSON.stringify(okDat));

  const badCsv = validateDroppedAsset('bad.csv', enc.encode('1, 2, 3\n4, nope, 6\n'));
  check('asset validator rejects non-numeric CSV', !badCsv.ok && badCsv.error.includes('non-numeric'), JSON.stringify(badCsv));

  const raggedDat = validateDroppedAsset('ragged.dat', enc.encode('1 2 3\n4 5\n'));
  check('asset validator rejects ragged DAT grid', !raggedDat.ok && raggedDat.error.includes('columns'), JSON.stringify(raggedDat));

  const pngSnip = snippetForAsset('photo.png');
  const csvSnip = snippetForAsset('terrain.csv');
  check('snippetForAsset generates Surface snippets for PNG/CSV',
    pngSnip?.label === 'insert Surface' && pngSnip.code.startsWith('Surface("photo.png"')
    && csvSnip?.label === 'insert Surface' && csvSnip.code.includes('depth:'));

  // Core Surface PNG resolution limit check
  const hugeHost = new MemoryHost({ '/project/huge.png': makePngHeader(5000, 5000) }, '/project/');
  const hugeSurf = build({ host: hugeHost, file: null, source: 'Surface("huge.png", width: 50mm, height: 3mm, base: 1mm)' });
  check('core Surface rejects oversized PNG (>4096px)',
    !hugeSurf.report.ok && hugeSurf.report.error.message.includes('4096'),
    JSON.stringify(hugeSurf.report.error));

  // Core Surface mesh complexity cap (maxRes & cols*rows)
  const hiResSurf = build({ host, file: null, source: 'Surface(width: 50mm, cols: 500, rows: 500) { x, y in 2mm }' });
  check('core Surface rejects excessive closure mesh grid (500x500)',
    !hiResSurf.report.ok && hiResSurf.report.error.message.includes('sample limit'),
    JSON.stringify(hiResSurf.report.error));

  const hiMaxResHost = new MemoryHost({ '/project/tiny.dat': enc.encode('0 1\n1 2\n') }, '/project/');
  const hiMaxRes = build({ host: hiMaxResHost, file: null, source: 'Surface("tiny.dat", width: 20mm, depth: 20mm, maxRes: 800)' });
  check('core Surface rejects excessive maxRes (>400)',
    !hiMaxRes.report.ok && hiMaxRes.report.error.message.includes('400'),
    JSON.stringify(hiMaxRes.report.error));

  // Pre-read file size & total project asset budget checks
  const tooBigMeta = validateDroppedFileMeta('huge.stl', MAX_ASSET_BYTES + 1, 0);
  check('pre-read meta rejects file > 16 MB before reading', !tooBigMeta.ok && tooBigMeta.error.includes('16 MB'), JSON.stringify(tooBigMeta));
  const overBudgetMeta = validateDroppedFileMeta('part.stl', 10 * 1024 * 1024, MAX_PROJECT_ASSET_BYTES - 5 * 1024 * 1024);
  check('pre-read meta rejects exceeding 32 MB total project budget', !overBudgetMeta.ok && overBudgetMeta.error.includes('32 MB'), JSON.stringify(overBudgetMeta));

  // Duplicate filename resolution
  check('uniqueFilename generates non-colliding _2 / _3 names',
    uniqueFilename('photo.png', ['photo.png']) === 'photo_2.png'
    && uniqueFilename('photo.png', ['photo.png', 'photo_2.png']) === 'photo_3.png'
    && uniqueFilename('new.png', ['photo.png']) === 'new.png');
}

// Shared project payload schema & decompression limit validation
const { encodeProject, decodeProject, validateSharedProject } = await import('../../build/web/src/share.js');
{
  const encoded = await encodeProject({ main: 'main.forma', files: { 'main.forma': 'Box(size: 10mm)' } });
  const decoded = await decodeProject(encoded);
  check('share encode/decode round-trip preserves v1 schema',
    decoded.v === 1 && decoded.main === 'main.forma' && decoded.files['main.forma'] === 'Box(size: 10mm)');

  const v0 = validateSharedProject({ main: 'a.forma', files: { 'a.forma': 'Sphere(r: 5mm)' } });
  check('share validator accepts backward-compatible v0 payload', v0.v === 1 && v0.main === 'a.forma');

  const expectThrows = (fn) => { try { fn(); return false; } catch { return true; } };
  check('share validator rejects invalid version, path traversal, non-string file, missing main, null files',
    expectThrows(() => validateSharedProject({ v: 99, main: 'a.forma', files: { 'a.forma': '' } }))
    && expectThrows(() => validateSharedProject({ main: '../evil.forma', files: { '../evil.forma': '' } }))
    && expectThrows(() => validateSharedProject({ main: 'a.forma', files: { 'a.forma': 123 } }))
    && expectThrows(() => validateSharedProject({ main: 'missing.forma', files: { 'a.forma': '' } }))
    && expectThrows(() => validateSharedProject({ main: 'a.forma', files: null })));

  // Decompression bomb check (highly compressible 1.5 MB payload compresses to ~2 KB)
  const bigStr = 'A'.repeat(1_500_000);
  const rawJson = new TextEncoder().encode(JSON.stringify({ v: 1, main: 'a.forma', files: { 'a.forma': bigStr } }));
  const compressed = new Uint8Array(await new Response(new Blob([rawJson]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  let b64 = '';
  for (let i = 0; i < compressed.length; i += 0x8000) b64 += String.fromCharCode(...compressed.subarray(i, i + 0x8000));
  const bombToken = btoa(b64).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let bombRejected = false;
  try { await decodeProject(bombToken); } catch (e) { bombRejected = String(e.message).includes('maximum allowed size'); }
  check('share decodeProject aborts oversized decompressed payload', bombRejected);
}

// .transform(matrix:) affine matrix support (3x4 & 4x4, shear, reflection, 2D, validation)
{
  // Shear + translation (3x4): 10mm cube sheared along X by 0.5*z (top shifts +5mm in X) + translated +20mm in X
  const sheared = build({
    host, file: null,
    source: `
      Box(size: 10mm).transform(matrix: [
        [1, 0, 0.5, 20mm],
        [0, 1, 0,   0mm],
        [0, 0, 1,   5mm]
      ])
    `,
  });
  check('.transform(matrix:) 3x4 shear + translation is watertight with expected bbox',
    sheared.report.ok && sheared.report.watertight
    && Math.abs(sheared.report.size_mm[0] - 15) < 0.01
    && Math.abs(sheared.report.size_mm[2] - 10) < 0.01
    && Math.abs(sheared.report.bbox_mm.min[0] - 15) < 0.01
    && Math.abs(sheared.report.bbox_mm.min[2] - 5) < 0.01
    && Math.abs(sheared.report.volume_mm3 - 1000) < 0.5,
    JSON.stringify(sheared.report.error ?? sheared.report));

  // Reflection (negative determinant, 4x4) preserves watertight winding
  const reflected = build({
    host, file: null,
    source: `
      Box(size: 10mm).at(x: 10mm).transform([
        [-1, 0, 0, 0],
        [0,  1, 0, 0],
        [0,  0, 1, 0],
        [0,  0, 0, 1]
      ])
    `,
  });
  check('.transform() 4x4 reflection flips winding and transforms existing .at()',
    reflected.report.ok && reflected.report.watertight
    && Math.abs(reflected.report.bbox_mm.min[0] - (-15)) < 0.01
    && Math.abs(reflected.report.bbox_mm.max[0] - (-5)) < 0.01,
    JSON.stringify(reflected.report.error ?? reflected.report));

  // 2D shear + extrude
  const shear2d = build({
    host, file: null,
    source: `
      Rect(size: 10mm).transform(matrix: [
        [1, 0.5, 0, 0mm],
        [0, 1,   0, 0mm],
        [0, 0,   1, 0mm]
      ]).extrude(height: 4mm)
    `,
  });
  check('.transform() works on 2D shapes in XY plane',
    shear2d.report.ok && shear2d.report.watertight
    && Math.abs(shear2d.report.size_mm[0] - 15) < 0.01,
    JSON.stringify(shear2d.report.error ?? shear2d.report));

  // Validation errors: singular matrix, projective 4th row, unitless non-zero translation, 2D Z tilt
  const sing = build({ host, file: null, source: 'Box(size: 10mm).transform([[1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 1, 0]])' });
  const proj = build({ host, file: null, source: 'Box(size: 10mm).transform([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0.1, 1]])' });
  const unitless = build({ host, file: null, source: 'Box(size: 10mm).transform([[1, 0, 0, 10], [0, 1, 0, 0], [0, 0, 1, 0]])' });
  const tilt2d = build({ host, file: null, source: 'Rect(size: 10mm).transform([[1, 0, 0, 0], [0, 1, 0, 0], [0.5, 0, 1, 0]]).extrude(height: 2mm)' });
  check('.transform() rejects singular, projective, unitless translation, and 2D Z-tilt',
    !sing.report.ok && sing.report.error.message.includes('singular')
    && !proj.report.ok && proj.report.error.message.includes('projective')
    && !unitless.report.ok && unitless.report.error.message.includes('length')
    && !tilt2d.report.ok && tilt2d.report.error.message.includes('2D shape'));
}

// ---- param .animate(...) ----
{
  const animDefault = build({
    host, file: null,
    source: `
      param wall = 2mm in 1mm...5mm
      param angle = 0deg in 0deg...360deg.animate()
      param lid = 0deg in 0deg...90deg, step: 5deg.animate(duration: 2, frames: 30, loop: .bounce, ease: .inOut)
      param shift = 0mm in (0mm...20mm)
        .animate(duration: 4, loop: .once, ease: .out)
      Box(size: 10mm).at(x: shift).rotate(z: angle + lid)
    `,
  });
  const pm = animDefault.report.param_meta;
  check('param .animate() populates param_meta.animate and keeps static default pose',
    animDefault.report.ok && animDefault.report.watertight
    && !pm.wall.animate
    && pm.angle.animate?.duration === 3 && pm.angle.animate?.frames === 24 && pm.angle.animate?.loop === 'cycle' && pm.angle.animate?.ease === 'linear'
    && pm.lid.step === '5deg' && pm.lid.animate?.duration === 2 && pm.lid.animate?.frames === 30 && pm.lid.animate?.loop === 'bounce' && pm.lid.animate?.ease === 'inOut'
    && pm.shift.animate?.duration === 4 && pm.shift.animate?.loop === 'once' && pm.shift.animate?.ease === 'out'
    && Math.abs(animDefault.report.bbox_mm.min[0] - (-5)) < 0.01,
    JSON.stringify(animDefault.report.error ?? pm));

  // Sampling helpers: cycle, bounce, once, easing
  check('evalAnimateProgress handles cycle, bounce, and easing curves',
    Math.abs(evalAnimateProgress(0.5, 'cycle', 'linear') - 0.5) < 1e-6
    && Math.abs(evalAnimateProgress(0.5, 'bounce', 'linear') - 1) < 1e-6
    && Math.abs(evalAnimateProgress(1, 'bounce', 'linear') - 0) < 1e-6
    && Math.abs(evalAnimateProgress(0.5, 'cycle', 'in') - 0.25) < 1e-6
    && Math.abs(evalAnimateProgress(0.5, 'cycle', 'out') - 0.75) < 1e-6
    && Math.abs(evalAnimateProgress(0.5, 'cycle', 'inOut') - 0.5) < 1e-6);

  const mid = sampleAnimatedParams(pm, 0.5);
  check('sampleAnimatedParams interpolates unit-aware values and skips non-animated params',
    !('wall' in mid) && mid.angle === '180deg' && mid.lid === '90deg' && mid.shift === '15mm',
    JSON.stringify(mid));

  const lastFrame = sampleAnimatedFrame(pm, 3, 4);
  check('sampleAnimatedFrame wraps cycle/bounce cleanly and reaches max on once',
    lastFrame.angle === '270deg' && lastFrame.shift === '20mm',
    JSON.stringify(lastFrame));

  // Error cases
  const noRange = build({ host, file: null, source: 'param a = 0deg.animate()\nBox(size: 10mm)' });
  const onOpts = build({ host, file: null, source: 'param s = .a in [.a, .b].animate()\nBox(size: 10mm)' });
  const badOpt = build({ host, file: null, source: 'param a = 0deg in 0deg...90deg.animate(duraton: 2)\nBox(size: 10mm)' });
  const badDur = build({ host, file: null, source: 'param a = 0deg in 0deg...90deg.animate(duration: -1)\nBox(size: 10mm)' });
  const badLoop = build({ host, file: null, source: 'param a = 0deg in 0deg...90deg.animate(loop: .pingpong)\nBox(size: 10mm)' });
  check('param .animate() reports clear errors for misuse',
    !noRange.report.ok && noRange.report.error.message.includes('requires a range')
    && !onOpts.report.ok && onOpts.report.error.message.includes('options list')
    && !badOpt.report.ok && badOpt.report.error.message.includes("did you mean 'duration'")
    && !badDur.report.ok && badDur.report.error.message.includes('positive number')
    && !badLoop.report.ok && badLoop.report.error.message.includes('.cycle, .bounce, or .once'));
}

// ---- List helpers, chr/ord, and type checks ----
{
  const listAndTypes = build({
    host, file: null,
    source: `
      let nums = [30mm, 10mm, 20mm, 10mm]
      assert(nums.contains(20mm), "contains true")
      assert(!nums.contains(99mm), "contains false")
      assert(nums.firstIndex(of: 10mm) == 1, "firstIndex of")
      assert(nums.firstIndex(of: 99mm) == -1, "firstIndex missing")
      assert(nums.firstIndex { x in x > 15mm } == 0, "firstIndex block")
      assert(nums.find { x in x == 20mm } == 20mm, "find match")
      assert(nums.find(default: 5mm) { x in x > 100mm } == 5mm, "find default")
      assert(nums.reverse()[0] == 10mm && nums.reverse()[3] == 30mm, "reverse")
      assert(nums.sort()[0] == 10mm && nums.sort()[3] == 30mm, "sort asc")
      assert(nums.sort { a, b in a > b }[0] == 30mm, "sort desc")
      assert(["c", "a", "b"].sort().join(",") == "a,b,c", "sort strings")
      assert(nums.reduce(0mm) { acc, x in acc + x } == 70mm, "reduce sum")

      assert(chr(65) == "A" && chr(937) == "Ω", "chr")
      assert(ord("A") == 65 && ord("Ω") == 937, "ord")

      struct Tag { name: String = "M3" }
      let t = Tag()
      let b = Box(size: 10mm)
      assert(typeOf(5) == "Number" && isNumber(5) && !isLength(5), "Number")
      assert(typeOf(5mm) == "Length" && isLength(5mm) && !isNumber(5mm), "Length")
      assert(typeOf(45deg) == "Angle" && isAngle(45deg), "Angle")
      assert(typeOf(2mm * 3mm) == "Area" && isArea(2mm * 3mm), "Area")
      assert(typeOf(2mm * 3mm * 4mm) == "Volume" && isVolume(2mm * 3mm * 4mm), "Volume")
      assert(typeOf("hi") == "String" && isString("hi"), "String")
      assert(typeOf(true) == "Bool" && isBool(true), "Bool")
      assert(typeOf([1, 2]) == "List" && isList([1, 2]), "List")
      assert(typeOf(b) == "Shape" && isShape(b), "Shape")
      assert(typeOf(.red) == "Enum", "Enum")
      assert(typeOf(t) == "Tag", "Struct typeOf")
      b
    `,
  });
  check('list helpers (.contains/.firstIndex/.find/.reverse/.sort/.reduce), chr/ord, and type checks work',
    listAndTypes.report.ok && listAndTypes.report.watertight,
    JSON.stringify(listAndTypes.report.error));

  const findMiss = build({ host, file: null, source: 'let x = [1, 2].find { v in v > 9 }\nBox(size: 10mm)' });
  const mixedSort = build({ host, file: null, source: 'let x = [1mm, 2deg].sort()\nBox(size: 10mm)' });
  const emptyOrd = build({ host, file: null, source: 'let x = ord("")\nBox(size: 10mm)' });
  check('list helpers and ord() report clear errors on misuse',
    !findMiss.report.ok && findMiss.report.error.message.includes('no matching item')
    && !mixedSort.report.ok && mixedSort.report.error.message.includes('mix different units')
    && !emptyOrd.report.ok && emptyOrd.report.error.message.includes('non-empty'));
}

// ---- DXF import & 2D PDF export ----
{
  // Round-trip Forma DXF export (plate with circular hole) -> Import("plate.dxf") -> extrude
  const plate2d = build({
    host, file: null, allow2d: true,
    source: 'Difference { Rect(width: 40mm, height: 20mm); Circle(d: 10mm) }',
  });
  const dxf = dxfText(plate2d.polys, true);
  const dxfHost = new MemoryHost({
    '/plate.dxf': dxf,
    '/main.forma': 'Import("plate.dxf").extrude(height: 5mm)',
    // Inch-unit DXF with connected LINE loop (2 in x 1 in = 50.8mm x 25.4mm) + LWPOLYLINE circle-ish hole
    '/inch_lines.dxf': [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '10', '0', '20', '0', '11', '2', '21', '0',
      '0', 'LINE', '10', '2', '20', '0', '11', '2', '21', '1',
      '0', 'LINE', '10', '2', '20', '1', '11', '0', '21', '1',
      '0', 'LINE', '10', '0', '20', '1', '11', '0', '21', '0',
      '0', 'CIRCLE', '10', '1', '20', '0.5', '40', '0.25',
      '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\n'),
    '/inch.forma': 'Import("inch_lines.dxf", center: true).extrude(height: 4mm)',
    // LWPOLYLINE with bulge (semicircle ends = stadium/pill)
    '/pill.dxf': [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '70', '1',
      '10', '0', '20', '0', '42', '0',
      '10', '20', '20', '0', '42', '1',
      '10', '20', '20', '10', '42', '0',
      '10', '0', '20', '10', '42', '1',
      '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\n'),
    '/pill.forma': 'Import("pill.dxf").extrude(height: 3mm)',
  });

  const rt = build({ host: dxfHost, file: '/main.forma' });
  const expectedVol = (40 * 20 - Math.PI * 25) * 5;
  check('DXF export -> Import("plate.dxf") round-trip preserves size and hole',
    rt.report.ok && rt.report.watertight
    && Math.abs(rt.report.size_mm[0] - 40) < 0.05
    && Math.abs(rt.report.size_mm[1] - 20) < 0.05
    && Math.abs(rt.report.volume_mm3 - expectedVol) < 15,
    JSON.stringify(rt.report.error ?? rt.report));

  const inch = build({ host: dxfHost, file: '/inch.forma' });
  check('DXF import respects $INSUNITS inches, stitches LINE loops, and cuts CIRCLE hole',
    inch.report.ok && inch.report.watertight
    && Math.abs(inch.report.size_mm[0] - 50.8) < 0.05
    && Math.abs(inch.report.size_mm[1] - 25.4) < 0.05
    && inch.report.volume_mm3 < 50.8 * 25.4 * 4 - 200,
    JSON.stringify(inch.report.error ?? inch.report));

  const pill = build({ host: dxfHost, file: '/pill.forma' });
  check('DXF import expands LWPOLYLINE bulge arcs accurately',
    pill.report.ok && pill.report.watertight
    && Math.abs(pill.report.size_mm[0] - 30) < 0.1
    && Math.abs(pill.report.size_mm[1] - 10) < 0.1,
    JSON.stringify(pill.report.error ?? pill.report));

  // 2D PDF export (1:1 mm scale)
  const pdf = pdfText(plate2d.polys, true);
  const expectedWPt = ((40 + 20) * 72 / 25.4).toFixed(2);
  check('PDF 2D export produces valid 1:1 mm PDF 1.4 with even-odd holes and xref',
    pdf.startsWith('%PDF-1.4\n')
    && pdf.includes('/MediaBox [0 0 ')
    && pdf.includes(expectedWPt.slice(0, 5))
    && pdf.includes('\nB*\n')
    && pdf.includes('\nxref\n')
    && pdf.endsWith('%%EOF\n'),
    pdf.slice(0, 300));
}

// ---- Alignment helpers, glTF/GLB export, .shell(), Loft, and .sweep() ----
{
  const aligned = build({
    host, file: null,
    source: `
      let base = Box(width: 40mm, depth: 20mm, height: 10mm)
      let lid  = Box(width: 20mm, depth: 10mm, height: 5mm).above(base, gap: 2mm).align(x: .right, y: .front, to: base)
      let side = Box(size: 10mm).rightOf(base, gap: 3mm)
      assert(lid.bbox.min.z == 12mm && lid.bbox.max.x == 20mm && lid.bbox.min.y == -10mm, "lid aligned")
      assert(side.bbox.min.x == 23mm, "side rightOf")
      Union { base; lid; side }
    `,
  });
  check('alignment helpers (.above/.rightOf/.align) position shapes accurately',
    aligned.report.ok && aligned.report.watertight,
    JSON.stringify(aligned.report.error));

  // Static glTF 2.0 and binary GLB export
  const boxRes = build({ host, file: null, source: 'Box(width: 20mm, depth: 10mm, height: 30mm).color(.orange)' });
  const glb = glbBytes(boxRes.polys, 'Box');
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const gltf = JSON.parse(gltfText(boxRes.polys, 'Box'));
  check('glbBytes and gltfText produce valid glTF 2.0 with Y-up metres and vertex colors',
    dv.getUint32(0, true) === 0x46546c67 && dv.getUint32(4, true) === 2 && dv.getUint32(8, true) === glb.length
    && gltf.asset.version === '2.0'
    && gltf.meshes[0].primitives[0].attributes.COLOR_0 === 2
    && Math.abs(gltf.accessors[0].max[1] - 0.03) < 1e-5
    && gltf.buffers[0].uri.startsWith('data:application/octet-stream;base64,'));

  // .shell(wall:, open:) — Box fast-path, Cylinder tube fast-path, Sphere fallback
  const shellBox = build({ host, file: null, source: 'Box(width: 40mm, depth: 30mm, height: 20mm).shell(wall: 2mm, open: .top)' });
  check('.shell(wall:, open: .top) on Box produces exact hollow watertight volume',
    shellBox.report.ok && shellBox.report.watertight && Math.abs(shellBox.report.volume_mm3 - 7152) < 5,
    JSON.stringify(shellBox.report.error ?? shellBox.report));

  const shellTube = build({ host, file: null, source: 'Cylinder(d: 30mm, h: 40mm).shell(wall: 2mm, open: [.top, .bottom])' });
  const expectedTubeVol = Math.PI * (15 * 15 - 13 * 13) * 40;
  check('.shell(wall:, open: [.top, .bottom]) on Cylinder produces watertight hollow tube',
    shellTube.report.ok && shellTube.report.watertight && Math.abs(shellTube.report.volume_mm3 - expectedTubeVol) < 150,
    JSON.stringify(shellTube.report.error ?? shellTube.report));

  const shellSphere = build({ host, file: null, source: 'Sphere(r: 15mm).shell(wall: 2mm)' });
  check('.shell(wall:) on Sphere uses general inward offset and stays watertight',
    shellSphere.report.ok && shellSphere.report.watertight && shellSphere.report.volume_mm3 < (4 / 3) * Math.PI * 15 ** 3 * 0.5,
    JSON.stringify(shellSphere.report.error ?? shellSphere.report));

  const shellTooThick = build({ host, file: null, source: 'Box(size: 10mm).shell(wall: 6mm)' });
  check('.shell() rejects wall thicker than shape', !shellTooThick.report.ok && shellTooThick.report.error.message.includes('too thick'));

  // Loft (linear, smooth Catmull-Rom, and hollow with holes)
  const loftLin = build({
    host, file: null,
    source: `
      Loft {
        Circle(d: 40mm)
        Rect(size: 20mm).at(z: 30mm)
        Circle(d: 15mm).at(z: 60mm)
      }
    `,
  });
  check('Loft (linear) transitions between Circle and Rect watertight with exact height',
    loftLin.report.ok && loftLin.report.watertight && Math.abs(loftLin.report.size_mm[2] - 60) < 0.05,
    JSON.stringify(loftLin.report.error ?? loftLin.report));

  const loftSmooth = build({
    host, file: null,
    source: `
      Loft(height: 50mm, smooth: true) {
        Circle(d: 30mm)
        Rect(size: 16mm)
        Circle(d: 26mm)
      }
    `,
  });
  check('Loft(height:, smooth: true) produces smooth watertight solid',
    loftSmooth.report.ok && loftSmooth.report.watertight && Math.abs(loftSmooth.report.size_mm[2] - 50) < 0.05,
    JSON.stringify(loftSmooth.report.error ?? loftSmooth.report));

  const loftHollow = build({
    host, file: null,
    source: `
      Loft(height: 40mm) {
        Difference { Circle(d: 30mm); Circle(d: 22mm) }
        Difference { Rect(size: 24mm); Rect(size: 16mm) }
      }
    `,
  });
  check('Loft with matching holes produces watertight hollow duct',
    loftHollow.report.ok && loftHollow.report.watertight && loftHollow.report.volume_mm3 > 1000,
    JSON.stringify(loftHollow.report.error ?? loftHollow.report));

  // .sweep(path:) — smooth bent pipe, hollow tube, and closed loop
  const sweepBent = build({
    host, file: null,
    source: 'Circle(d: 10mm).sweep(path: [[0mm, 0mm, 0mm], [0mm, 0mm, 25mm], [25mm, 0mm, 40mm]], smooth: true)',
  });
  check('.sweep(path:, smooth: true) builds watertight bent pipe',
    sweepBent.report.ok && sweepBent.report.watertight && sweepBent.report.volume_mm3 > 2500,
    JSON.stringify(sweepBent.report.error ?? sweepBent.report));

  const sweepHollow = build({
    host, file: null,
    source: 'Difference { Circle(d: 12mm); Circle(d: 8mm) }.sweep(path: [[0mm, 0mm, 0mm], [0mm, 0mm, 20mm], [20mm, 0mm, 35mm]], smooth: true)',
  });
  check('.sweep(path:) on 2D ring produces watertight hollow tube',
    sweepHollow.report.ok && sweepHollow.report.watertight && sweepHollow.report.volume_mm3 > 1000,
    JSON.stringify(sweepHollow.report.error ?? sweepHollow.report));

  const sweepClosed = build({
    host, file: null,
    source: 'Circle(d: 6mm).sweep(path: [[20mm, 0mm, 0mm], [0mm, 20mm, 5mm], [-20mm, 0mm, 0mm], [0mm, -20mm, -5mm]], closed: true, smooth: true)',
  });
  check('.sweep(path:, closed: true, smooth: true) produces watertight closed loop',
    sweepClosed.report.ok && sweepClosed.report.watertight && sweepClosed.report.volume_mm3 > 2000,
    JSON.stringify(sweepClosed.report.error ?? sweepClosed.report));
}

// OpenSCAD conversion
{
  const scad = [
    'width = 40; // [10:100]',
    'module peg(h) { translate([5, 0, 0]) cylinder(r = 2, h = h); }',
    'difference() { cube([width, 20, 10]); translate([2, 2, 2]) cube([width - 4, 16, 10]); }',
    'rotate([0, 0, 90]) peg(5);',
  ].join('\n');
  const inProject = (files) => new MemoryHost(Object.fromEntries(Object.entries(files).map(([k, v]) => ['/project/' + k, v])), '/project/');
  const r = convertScad({ main: 'box.scad', files: { 'box.scad': scad } });
  check('convertScad converts plain OpenSCAD', r.ok && r.main === 'box.forma' && r.params.includes('width'), JSON.stringify(r.issues));
  const built = build({ host: inProject(r.files), file: '/project/box.forma' });
  check('converted model builds with OpenSCAD positions', built.report.ok
    && JSON.stringify(built.report.bbox_mm.min) === JSON.stringify([-2, 0, 0])
    && JSON.stringify(built.report.bbox_mm.max) === JSON.stringify([40, 20, 10]), JSON.stringify(built.report.bbox_mm ?? built.report.error));
  const inch = convertScad({ main: 'a.scad', files: { 'a.scad': 'cube(1);' }, units: 'inch' });
  const bi = build({ host: inProject(inch.files), file: '/project/a.forma' });
  check('units: inch scales the model', bi.report.ok && Math.abs(bi.report.size_mm[0] - 25.4) < 1e-6, JSON.stringify(bi.report.size_mm));
  const lib = convertScad({ main: 'a.scad', files: { 'a.scad': 'use <lib.scad>\nthing(3);', 'lib.scad': 'module thing(s) { sphere(s); }\nthing(100);' } });
  check('use <file> becomes an import', lib.ok && Object.keys(lib.files).length === 2 && /import "lib\.forma" as/.test(lib.files['a.forma']), JSON.stringify(lib));
  const missing = convertScad({ main: 'a.scad', files: { 'a.scad': 'include <parts.scad>\npart();' } });
  check('a missing include is explained', !missing.ok && missing.missing.includes('parts.scad')
    && missing.issues.filter((i) => i.severity === 'error').length === 1, JSON.stringify(missing.issues));
  const bosl = convertScad({ main: 'a.scad', files: { 'a.scad': 'include <BOSL2/std.scad>\ncuboid(10);' } });
  check('BOSL2 is refused with a reason', !bosl.ok && bosl.issues[0].message.includes('BOSL2') && bosl.issues[0].line === 1);
  const hex = 'cylinder(h = 5, r = 3, $fn = 6);\nsphere(r = 2, $fn = 40);';
  const hq = convertScad({ main: 'a.scad', files: { 'a.scad': hex }, segments: 'quality' });
  check('quality mode keeps a small $fn (a hexagon) but drops smoothness', hq.ok && /Cylinder\(r: 3, h: 5, segments: 6\)/.test(hq.files['a.forma'])
    && /Sphere\(r: 2\)/.test(hq.files['a.forma']), hq.files['a.forma']);
  const mk = convertScad({ main: 'a.scad', files: { 'a.scad': 'minkowski() { for (i = [0:2]) translate([i * 10, 0, 0]) cube(2); sphere(1, $fn = 8); }' } });
  check('a for loop inside minkowski() is one shape (Union)', mk.ok && /Minkowski \{\n\s+Union \{/.test(mk.files['a.forma']), mk.files['a.forma']);
  const syntax = convertScad({ main: 'a.scad', files: { 'a.scad': 'cube(1;' } });
  check('a syntax error has a line', !syntax.ok && syntax.issues[0].line === 1);

  check('GitHub blob link → raw', normalizeModelLink('https://github.com/u/r/blob/main/x/m.scad').url === 'https://raw.githubusercontent.com/u/r/main/x/m.scad');
  check('Thingiverse link is explained', !normalizeModelLink('https://www.thingiverse.com/thing:1').ok
    && normalizeModelLink('https://www.thingiverse.com/thing:1').reason.includes('Thingiverse'));
  check('http and credentials are refused', !normalizeModelLink('http://a.com/m.scad').ok && !normalizeModelLink('https://u:p@a.com/m.scad').ok);
  check('include candidates: next to the file, then the library',
    JSON.stringify(includeCandidates('https://h.com/a/m.scad', 'MCAD/gears.scad'))
      === JSON.stringify(['https://h.com/a/MCAD/gears.scad', 'https://raw.githubusercontent.com/openscad/MCAD/master/gears.scad']));
  check('scanIncludes skips comments', JSON.stringify(scanIncludes('// include <x.scad>\nuse <y.scad>').map((i) => i.path)) === '["y.scad"]');
  check('fetch failure explains CORS', fetchFailureReason('https://a.com/m.scad', null).includes('CORS'));

  // Upgraded converter features: $t -> .animate(), chr/ord, native is_list/is_num/is_string/is_bool, DXF import
  const upg = convertScad({
    main: 'upg.scad',
    files: {
      'upg.scad': [
        'assert(is_list([1, 2]) && is_num(5) && is_string("hi") && is_bool(true));',
        'assert(chr(65) == "A" && chr([72, 105]) == "Hi" && ord("A") == 65);',
        'rotate([0, 0, 360 * $t]) cube(10);',
      ].join('\n'),
    },
  });
  const upgBuilt = upg.ok ? build({ host: inProject(upg.files), file: '/project/upg.forma' }) : null;
  check('convertScad emits native isList/isNumber/isString/isBool, chr/ord, and $t -> .animate()',
    upg.ok
    && upg.files['upg.forma'].includes('isList(')
    && upg.files['upg.forma'].includes('isNumber(')
    && upg.files['upg.forma'].includes('isString(')
    && upg.files['upg.forma'].includes('isBool(')
    && upg.files['upg.forma'].includes('.animate()')
    && upgBuilt?.report.ok && upgBuilt.report.param_meta?.t?.animate?.loop === 'cycle',
    JSON.stringify(upg.issues.length ? upg.issues : upgBuilt?.report.error ?? upg.files['upg.forma']));

  const dxfScad = convertScad({ main: 'cut.scad', files: { 'cut.scad': 'linear_extrude(5) import("part.dxf", center = true);' } });
  check('convertScad supports import("*.dxf") as 2D shape',
    dxfScad.ok && dxfScad.files['cut.forma'].includes('Import("part.dxf", center: true)'),
    JSON.stringify(dxfScad.issues));

  const lamScad = convertScad({
    main: 'lam.scad',
    files: {
      'lam.scad': [
        'fns = [function(x) x * 2, function(a, b) a + b];',
        'assert(is_function(fns[0]));',
        'cube([fns[0](5), fns[1](3, 4), 2]);',
      ].join('\n'),
    },
  });
  const lamBuilt = lamScad.ok ? build({ host: inProject(lamScad.files), file: '/project/lam.forma' }) : null;
  check('convertScad converts function literals, list-stored calls, and is_function()',
    lamScad.ok && lamBuilt?.report.ok
    && JSON.stringify(lamBuilt.report.size_mm) === JSON.stringify([10, 7, 2]),
    JSON.stringify(lamScad.issues.length ? lamScad.issues : lamBuilt?.report.error ?? lamScad.files['lam.forma']));
}

// ---- First-class closures & Helix / Bezier / Spline curve builders ----
{
  const closures = build({
    host, file: null,
    source: `
      let double = { x in x * 2 }
      let add    = { a, b in a + b }
      let forty2 = { in 42 }
      func applyTwice(f, x) { f(f(x)) }
      assert(double(5mm) == 10mm && add(3mm, 4mm) == 7mm && forty2() == 42, "closure calls")
      assert(applyTwice(f: double, x: 3mm) == 12mm, "higher-order closure")
      assert([1mm, 2mm, 3mm].map(double).reduce(0mm) { a, b in a + b } == 12mm, "map with closure value")
      assert([1, 2, 3, 4].filter({ n in n > 2 }).count == 2, "filter with closure value")
      assert(isFunction(double) && typeOf(double) == "Function" && !isFunction(5), "isFunction")
      Box(size: applyTwice(f: double, x: 3mm))
    `,
  });
  check('first-class closures, higher-order calls, .map(fn)/.filter(fn), and isFunction() work',
    closures.report.ok && closures.report.watertight && Math.abs(closures.report.size_mm[0] - 12) < 0.01,
    JSON.stringify(closures.report.error ?? closures.report));

  const spring = build({
    host, file: null,
    source: 'Circle(d: 2mm).sweep(path: Helix(r: 10mm, pitch: 5mm, turns: 3, segments: 24))',
  });
  check('Helix() + .sweep() builds watertight coil spring',
    spring.report.ok && spring.report.watertight && spring.report.size_mm[2] > 15 && spring.report.size_mm[0] > 20,
    JSON.stringify(spring.report.error ?? spring.report));

  const bez3d = build({
    host, file: null,
    source: 'Circle(d: 5mm).sweep(path: Bezier(points: [[0mm, 0mm, 0mm], [25mm, 0mm, 10mm], [25mm, 0mm, 30mm], [0mm, 0mm, 40mm]], segments: 20))',
  });
  check('Bezier() 3D curve + .sweep() builds watertight handle',
    bez3d.report.ok && bez3d.report.watertight && bez3d.report.size_mm[2] > 40 && bez3d.report.size_mm[2] < 46,
    JSON.stringify(bez3d.report.error ?? bez3d.report));

  const spl2d = build({
    host, file: null,
    source: 'Polygon(points: Spline(points: [[20mm, 0mm], [0mm, 15mm], [-20mm, 0mm], [0mm, -15mm]], closed: true)).extrude(height: 5mm)',
  });
  check('Spline(closed: true) 2D curve + Polygon + extrude builds watertight organic solid',
    spl2d.report.ok && spl2d.report.watertight && Math.abs(spl2d.report.size_mm[2] - 5) < 0.01,
    JSON.stringify(spl2d.report.error ?? spl2d.report));
}

// ---- Preview camera/presets/grid/axes & MCP stdio server ----
{
  const { spawnSync } = await import('node:child_process');
  const box = build({ host, file: null, source: 'Box(width: 20mm, depth: 15mm, height: 10mm).color(.orange)' });
  const pngPlain = renderPreviewPng(box.polys, 320, 240, { view: 'iso' });
  const pngGridAxes = renderPreviewPng(box.polys, 320, 240, { view: 'iso', grid: true, gridStep: 5, axes: true });
  const pngCam = renderPreviewPng(box.polys, 320, 240, {
    camera: [60, -70, 50], target: [0, 0, 5], projection: 'perspective', fov: 35, grid: true, axes: true, background: '#181b20',
  });
  const isPng = (b) => b.length > 100 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  check('renderPreviewPng supports presets, custom camera, perspective, grid, gridStep, and axes',
    isPng(pngPlain) && isPng(pngGridAxes) && isPng(pngCam)
    && pngPlain.length !== pngGridAxes.length);

  const reqs = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'forma_check', arguments: { source: 'Box(width: 20mm, depth: 10mm, height: 5mm)' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'forma_preview', arguments: { source: 'Box(size: 15mm).color(.orange)', width: 240, height: 180, view: 'top', grid: true, grid_step: 5, axes: true } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'forma_share_link', arguments: { source: 'Sphere(r: 10mm)' } } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'forma_convert_scad', arguments: { source: 'cube([10, 20, 5]);' } } },
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'forma_reference', arguments: { topic: 'mechanics' } } },
    { jsonrpc: '2.0', id: 8, method: 'resources/list' },
  ];
  const proc = spawnSync(process.execPath, ['build/cli/src/forma.js', 'mcp'], {
    input: reqs.map((x) => JSON.stringify(x)).join('\n') + '\n',
    encoding: 'utf8',
    timeout: 15000,
  });
  const resps = proc.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const byId = new Map(resps.map((r) => [r.id, r]));
  const prevRes = byId.get(4)?.result;
  const imgBlock = prevRes?.content?.find((c) => c.type === 'image');
  const imgBytes = imgBlock ? Buffer.from(imgBlock.data, 'base64') : new Uint8Array(0);
  const checkJson = JSON.parse(byId.get(3)?.result?.content?.[0]?.text ?? '{}');
  const shareJson = JSON.parse(byId.get(5)?.result?.content?.[0]?.text ?? '{}');
  const scadJson = JSON.parse(byId.get(6)?.result?.content?.[0]?.text ?? '{}');
  check('forma mcp serves initialize, tools/list, forma_check, forma_preview (PNG), share_link, convert_scad, reference, and resources',
    proc.status === 0
    && byId.get(1)?.result?.serverInfo?.name === 'formacad'
    && byId.get(2)?.result?.tools?.length === 6
    && checkJson.ok === true && checkJson.watertight === true && checkJson.size_mm[0] === 20
    && isPng(imgBytes) && imgBlock?.mimeType === 'image/png'
    && typeof shareJson.url === 'string' && shareJson.url.includes('play.html#p=')
    && scadJson.ok === true && scadJson.files['model.forma'].includes('Box(')
    && byId.get(7)?.result?.content?.[0]?.text?.includes('SpurGear')
    && byId.get(8)?.result?.resources?.length >= 9,
    proc.stderr || JSON.stringify(resps.map((r) => ({ id: r.id, err: r.error, isErr: r.result?.isError }))));
}

{
  // Hull of two rotated cylinders: Manifold's hull can contain zero-area slivers; the result must still be closed
  const hullHost = new MemoryHost({ '/h.forma': '' });
  const it = new Interp({ host: hullHost, path: '/h.forma' });
  const top = [];
  const src = [
    'Hull {',
    '  Cylinder(d: 14mm, h: 2mm, center: true).rotate(x: 90deg).at(x: -9mm, y: 8.5mm, z: 7mm)',
    '  Cylinder(d: 14mm, h: 2mm, center: true).rotate(x: 90deg).at(x: 9mm, y: 8.5mm, z: 7mm)',
    '}',
  ].join('\n');
  for (const st of new Parser(lex(src)).program()) it.exec(st, it.globals, top);
  const holes = openEdges(top[0].world());
  check('Hull of rotated cylinders has no open edges', holes === 0, `open edges: ${holes}`);
}

{
  // CircularArray places rotated copies on the circle (rotation is around each item's own origin)
  const ca = build({ host, file: null, source: 'import "std/patterns.forma" as P\nP.CircularArray(count: 4, r: 20mm) { Box(width: 4mm, depth: 2mm, height: 2mm) }' });
  check('CircularArray spreads copies around the circle', ca.report.ok && Math.abs(ca.report.size_mm[0] - 44) < 0.01 && Math.abs(ca.report.size_mm[1] - 44) < 0.01,
    JSON.stringify(ca.report.size_mm ?? ca.report.error));
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exitCode = failures ? 1 : 0;
