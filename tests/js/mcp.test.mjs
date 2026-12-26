// MCP server, inspect and preview tests.
//   node tests/js/mcp.test.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build, MemoryHost, sweepParams } from '../../build/core/src/index.js';
import { renderPreviewPng } from '../../build/cli/src/preview.js';
import { TOOLS } from '../../build/cli/src/mcp_tools.js';
import { negotiateProtocolVersion, SUPPORTED_PROTOCOL_VERSIONS } from '../../build/cli/src/mcp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(ROOT, 'build', 'cli', 'src', 'forma.js');

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? '  ok ' : '  FAIL'} ${name}${cond ? '' : ' ' + detail}`);
  if (!cond) failures++;
};

const diskHost = { readBytes: (p) => new Uint8Array(fs.readFileSync(p)), isFile: (p) => fs.existsSync(p) && fs.statSync(p).isFile(), cwd: () => ROOT };
const inspectFile = (rel) => build({ host: diskHost, file: path.join(ROOT, rel).replace(/\\/g, '/'), inspect: true });
const inspectSource = (source) => build({ host: new MemoryHost({ '/m.forma': source }, '/'), file: '/m.forma', source, inspect: true });

/** RGB pixels of a PNG written by preview.ts (8-bit RGB, filter 0 on every row). */
function decodePng(png) {
  const buf = Buffer.from(png);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  const idat = [];
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) raw.copy(px, y * w * 3, y * (w * 3 + 1) + 1, (y + 1) * (w * 3 + 1));
  return { w, h, px };
}
const countPixels = (png, pred) => {
  const { px } = decodePng(png);
  let n = 0;
  for (let i = 0; i < px.length; i += 3) if (pred(px[i], px[i + 1], px[i + 2])) n++;
  return n;
};
const reddish = (r, g, b) => r > 120 && r > g * 1.6 && r > b * 1.8;

// ---------------------------------------------------------------- inspect

{
  const clean = inspectFile('tests/inspect/clean_part.forma').report.inspect;
  check('inspect: a clean part has no problems (overlap inside Union is not reported)',
    clean.bodies.length === 1 && !clean.floating.length && !clean.intersections.length && !clean.union_issues.length
      && !clean.noop_differences.length && !clean.warnings.length,
    JSON.stringify(clean));

  const fl = inspectFile('tests/inspect/floating_part.forma').report.inspect;
  check('inspect: a part hanging in a Union is floating and a Union gap',
    fl.bodies.length === 2 && fl.floating.length === 1 && fl.floating[0].gap_to_nearest_mm === 3
      && fl.union_issues.some((u) => u.kind === 'gap' && u.a === 'floating_part.forma:4' && u.gap_mm === 3),
    JSON.stringify(fl));

  const lc = inspectFile('tests/inspect/layer_collision.forma').report.inspect;
  check('inspect: shapes on different layers that overlap are a collision',
    lc.intersections.length === 1 && lc.intersections[0].context === 'layers default/Lid'
      && lc.intersections[0].overlap_mm3 === 2400 && lc.intersections[0].a === 'layer_collision.forma:3',
    JSON.stringify(lc.intersections));

  const mh = inspectFile('tests/inspect/missed_hole.forma').report.inspect;
  check('inspect: only the cutter that misses is reported (per cutter, not per Difference)',
    mh.noop_differences.length === 1 && mh.noop_differences[0].cutter === 'missed_hole.forma:5'
      && mh.noop_differences[0].overlap_with_base_mm3 === 0,
    JSON.stringify(mh.noop_differences));

  const tu = inspectFile('tests/inspect/touching_union.forma').report.inspect;
  const touches = tu.union_issues.filter((u) => u.kind === 'touch_only');
  check('inspect: face contact and 0.5 mm overlap are fine, edge-only contact is touch_only',
    touches.length === 1 && touches[0].b === 'touching_union.forma:7' && tu.union_issues.length === 1,
    JSON.stringify(tu.union_issues));

  const shallow = inspectSource('Box(size: 20mm)\nBox(size: 10mm).at(z: 19.8mm)').report.inspect;
  const deep = inspectSource('Box(size: 20mm)\nBox(size: 10mm).at(z: 15mm)').report.inspect;
  check('inspect: same-layer top-level overlap counts only when deeper than 1 mm',
    shallow.intersections.length === 0 && deep.intersections.length === 1 && deep.intersections[0].context === 'top-level',
    JSON.stringify([shallow.intersections, deep.intersections]));

  const ball = inspectSource('Sphere(r: 10mm).at(z: 10mm)').report.inspect;
  check('inspect: a ball barely touches the plate and warns',
    ball.plate_contact_mm2 < 10 && ball.warnings.some((w) => w.includes('touches the build plate')),
    JSON.stringify(ball));

  const tee = inspectSource('Union {\n  Box(width: 10mm, depth: 10mm, height: 20mm)\n  Box(width: 40mm, depth: 10mm, height: 5mm).at(z: 19.5mm)\n}').report.inspect;
  check('inspect: a flat T top is bridge area, not overhang (the two are disjoint)',
    tee.bridge_area_mm2 === 300 && tee.overhang_area_mm2 === 0 && tee.plate_contact_mm2 === 100,
    JSON.stringify(tee));

  const tuVis = inspectFile('tests/inspect/touching_union.forma').inspectVisuals;
  const touchBox = tuVis.boxes.find((b) => b.kind === 'touch');
  check('inspect: the highlight box of an edge contact is at least 1 mm on every axis',
    touchBox && [0, 1, 2].every((k) => touchBox.bbox[1][k] - touchBox.bbox[0][k] >= 0.999), JSON.stringify(touchBox));

  const hole2d = (x) => inspectSource(`Difference {\n  Rect(width: 20mm, height: 20mm)\n  Circle(d: 5mm).at(x: ${x})\n}.extrude(height: 2mm)`).report.inspect;
  check('inspect: 2D Difference cutters are checked like the stretched cutters Difference uses',
    hole2d('0mm').noop_differences.length === 0 && hole2d('40mm').noop_differences.length === 1,
    JSON.stringify([hole2d('0mm').noop_differences, hole2d('40mm').noop_differences]));

  const funnel = inspectSource('Cone(r1: 5mm, r2: 20mm, h: 10mm, segments: 64)').report.inspect;
  check('inspect: a funnel (cone widening upwards) is all overhang, no bridge',
    funnel.overhang_area_mm2 > 600 && funnel.bridge_area_mm2 === 0 && funnel.overhang_pct > 20,
    JSON.stringify(funnel));

  const flagged = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'examples')).filter((x) => x.endsWith('.forma')).sort()) {
    const ins = inspectFile(`examples/${f}`).report.inspect;
    if (ins.intersections.length || ins.union_issues.length || ins.noop_differences.length || ins.truncated) flagged.push(f);
    if (ins.floating.length && f !== 'gear_train.forma') flagged.push(`${f} (floating)`);
  }
  check('inspect: examples have no collisions, Union issues or missed cuts (gear_train floats on purpose)',
    flagged.length === 0, flagged.join(', '));
}

// ---------------------------------------------------------------- param sweep

{
  const sweepSource = (source, sweep, defines) => sweepParams({ host: new MemoryHost({ '/m.forma': source }, '/'), file: '/m.forma', source, defines }, sweep).sweep;
  const plate = fs.readFileSync(path.join(ROOT, 'tests/inspect/sweep_plate.forma'), 'utf8');

  const all = sweepSource(plate, { maxBuilds: 1000 });
  const tooWide = all.problems.find((p) => p.message.includes('wider than the plate'));
  check('sweep: every combination of ranges, choices and booleans; strings keep their default',
    all.tested === 4 * 7 * 3 * 2 * 2 && all.combinations === all.tested && all.exhaustive && !all.stopped
      && Object.keys(all.params).join() === 'width,hole,shift,style,lip', JSON.stringify(all.params));
  check('sweep: an assert that fails is an error with its place, the values and an example',
    !all.ok && tooWide?.severity === 'error' && tooWide.line === 9 && tooWide.count === 12 && !tooWide.at_default
      && JSON.stringify(tooWide.when) === '{"width":"30mm","hole":"35mm"}'
      && JSON.stringify(tooWide.examples[0]) === '{"width":"30mm","hole":"35mm"}', JSON.stringify(tooWide));
  const split = all.problems.find((p) => p.kind === 'separate_bodies');
  const missed = all.problems.filter((p) => p.kind === 'missed_cut');
  check('sweep: a hole that cuts the plate in two, and a hole that misses it, are warnings',
    split?.severity === 'warning' && split.when.hole === '20mm...35mm' && split.when.shift === '0mm'
      && missed.length === 2 && missed.some((p) => p.when.shift === '40mm...80mm' && p.when.style === '.round'), JSON.stringify([split, missed]));

  const few = sweepSource(plate, { maxBuilds: 10 });
  check('sweep: the limit holds, and combinations with one changed param come first',
    few.tested === 10 && few.stopped === 'limit' && !few.exhaustive
      && few.problems.every((p) => p.examples.every((e) => Object.keys(e).length <= 2)), JSON.stringify(few));
  const held = sweepSource(plate, { maxBuilds: 1000 }, { width: '60mm', shift: '0mm' });
  check('sweep: params set with defines are held', held.ok && held.tested === 7 * 2 * 2 && !('width' in held.params), JSON.stringify(held.params));

  const timed = sweepSource(plate, { budgetMs: 0 });
  check('sweep: a used-up time budget still reports the default build', timed.tested === 1 && timed.stopped === 'time', JSON.stringify(timed));

  const steps = sweepSource('param a = 2mm in 1.6mm...2.5mm, step: 0.2mm\nparam n = 2 in 1...3\nBox(size: a * n)');
  check('sweep: steps have no float noise, max is included off-step, whole-number ranges go by 1',
    steps.params.a.join() === '1.6mm,1.8mm,2mm,2.2mm,2.4mm,2.5mm' && steps.params.n.join() === '1,2,3' && steps.exhaustive, JSON.stringify(steps.params));
  const third = sweepSource('param a = 1mm in (1mm / 3)...(5mm / 3)\nBox(size: a)');
  check('sweep: range ends that are not round are tested exactly, not as rounded text', third.ok && !third.exhaustive, JSON.stringify(third.problems));

  const always = sweepSource('param s = 5mm in 4mm...6mm, step: 1mm\nBox(size: 10mm)\nBox(size: s).at(z: 20mm)');
  check('sweep: a problem of the default model is marked at_default and has no "when"',
    always.ok && always.problems[0].kind === 'floating' && always.problems[0].at_default && always.problems[0].count === 3
      && Object.keys(always.problems[0].when).length === 0, JSON.stringify(always.problems));
  const none = sweepSource('param w = 5mm\nBox(size: w)');
  check('sweep: a model without ranges says there is nothing to sweep', none.tested === 1 && none.ok && /nothing to sweep/.test(none.note), JSON.stringify(none));
  const broken = sweepParams({ host: new MemoryHost({}, '/'), file: '/m.forma', source: 'Sphre(r: 1mm)' });
  check('sweep: a model that fails by default returns that error', broken.report.error?.kind === 'name' && !broken.sweep);
}

// ---------------------------------------------------------------- errors

{
  const e = build({ host: new MemoryHost({ '/m.forma': '' }, '/'), file: '/m.forma', source: 'let x = 5mm\nlet y = Sphre(r: x)' });
  const err = e.report.error;
  check('error: kind, hint and excerpt next to the unchanged message',
    err.kind === 'name' && err.hint === "did you mean 'Sphere'?" && err.message.includes("did you mean 'Sphere'?")
      && err.excerpt === "2 | let y = Sphre(r: x)\n  |         ^",
    JSON.stringify(err));
  const u = build({ host: new MemoryHost({ '/m.forma': '' }, '/'), file: '/m.forma', source: 'Box(size: 10mm + 5deg)' });
  check('error: unit mistakes have kind unit', u.report.error.kind === 'unit', JSON.stringify(u.report.error));
}

// ---------------------------------------------------------------- preview

{
  const box = build({ host: new MemoryHost({ '/m.forma': '' }, '/'), file: '/m.forma', source: 'Difference {\n  Box(size: 30mm)\n  Box(size: 20mm).at(z: 5mm)\n}' });
  const plain = renderPreviewPng(box.polys, 320, 240, { view: 'iso' });
  const cut = renderPreviewPng(box.polys, 320, 240, { section: { axis: 'y', at: 0 } });
  check('preview: section draws a solid cap in its own colour',
    countPixels(plain, reddish) === 0 && countPixels(cut, reddish) > 300, `plain ${countPixels(plain, reddish)}, cut ${countPixels(cut, reddish)}`);
  let refused = '';
  try { renderPreviewPng(box.polys, 320, 240, { section: { axis: 'z', at: 500 } }); } catch (e) { refused = e.msg ?? e.message; }
  check('preview: a section outside the model says so', refused.includes('does not cut the model'), refused);

  const fl = inspectFile('tests/inspect/floating_part.forma');
  const hl = renderPreviewPng(fl.polys, 320, 240, { view: 'iso', highlight: fl.inspectVisuals });
  check('preview: highlight paints the floating body red', countPixels(hl, reddish) > 500, String(countPixels(hl, reddish)));
  const floatRed = (r, g, b) => r > 100 && g < r * 0.3 && b < r * 0.3;
  const below = renderPreviewPng(fl.polys, 320, 240, { highlight: fl.inspectVisuals, section: { axis: 'z', at: 4 } });
  const through = renderPreviewPng(fl.polys, 320, 240, { highlight: fl.inspectVisuals, section: { axis: 'y', at: 0 } });
  check('preview: a section also cuts the highlighted floating bodies',
    countPixels(below, floatRed) === 0 && countPixels(through, floatRed) > 200,
    `below ${countPixels(below, floatRed)}, through ${countPixels(through, floatRed)}`);

  const withEdges = renderPreviewPng(box.polys, 320, 240, { view: 'iso', edges: true });
  check('preview: edges change the image', Buffer.compare(Buffer.from(withEdges), Buffer.from(plain)) !== 0);
}

// ---------------------------------------------------------------- MCP protocol

check('mcp: protocol version negotiation',
  negotiateProtocolVersion('2025-06-18') === '2025-06-18'
    && negotiateProtocolVersion('2099-01-01') === SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1]
    && negotiateProtocolVersion(undefined) === SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1]);

{
  const json = JSON.stringify(TOOLS);
  check('mcp: tools/list stays small (≤ 5200 chars, about 1300 tokens with annotations)', json.length <= 5200, `${json.length} chars`);
  check('mcp: every tool has annotations; share_link and check are read-only, export is not',
    TOOLS.every((t) => t.annotations) && TOOLS.find((t) => t.name === 'forma_share_link').annotations.readOnlyHint === true
      && TOOLS.find((t) => t.name === 'forma_check').annotations.readOnlyHint === true
      && TOOLS.find((t) => t.name === 'forma_preview').annotations.readOnlyHint === true
      && !('output_path' in TOOLS.find((t) => t.name === 'forma_preview').inputSchema.properties)
      && TOOLS.find((t) => t.name === 'forma_export').annotations.readOnlyHint === false);
}

/** A live server; call() sends one request and waits for its answer. */
function startServer(args) {
  const p = spawn(process.execPath, [CLI, 'mcp', ...args], { cwd: ROOT });
  let buf = '';
  const waiting = new Map();
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); w(m); }
    }
  });
  let id = 0;
  const send = (obj) => p.stdin.write(JSON.stringify(obj) + '\n');
  const call = (method, params) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); send({ jsonrpc: '2.0', id: n, method, params }); });
  const tool = (name, args) => call('tools/call', { name, arguments: args });
  const stop = () => new Promise((resolve) => { p.on('exit', resolve); p.stdin.end(); });
  return { call, tool, send, nextId: () => id + 1, stop };
}

const withTimeout = (promise, ms, label) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} timed out`)), ms))]);

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-mcp-'));
  const root = path.join(tmp, 'root');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(tmp, 'outside.forma'), 'let secret = 5mm');
  fs.writeFileSync(path.join(root, 'main.forma'), 'import "../outside.forma" as o\nBox(size: o.secret)');
  fs.writeFileSync(path.join(root, 'ok.forma'), 'Box(size: 5mm)');
  fs.writeFileSync(path.join(root, 'probe.forma'), 'import "../no_such_file.forma" as o\nBox(size: 5mm)');
  let linked = false;
  try {
    fs.symlinkSync(tmp, path.join(root, 'link'), 'dir');
    fs.writeFileSync(path.join(root, 'via_link.forma'), 'import "link/outside.forma" as o\nBox(size: o.secret)');
    linked = true;
  } catch { /* no symlinks on this system */ }

  const s = startServer(['--root', root, '--timeout', '1.5']);
  try {
    const init = await s.call('initialize', { protocolVersion: '2025-06-18' });
    check('mcp: initialize answers the client version and lists prompts', init.result.protocolVersion === '2025-06-18' && init.result.capabilities.prompts);

    const ok = await s.tool('forma_check', { file: 'ok.forma', inspect: true });
    check('mcp: structuredContent carries the report (with inspect)',
      ok.result.structuredContent?.ok === true && ok.result.structuredContent.inspect?.bodies?.length === 1
        && JSON.parse(ok.result.content[0].text).ok === true, JSON.stringify(ok.result).slice(0, 400));

    const bad = await s.tool('forma_check', { source: 'Box(size: 5mm)\nSphre(r: 2mm)' });
    const be = bad.result.structuredContent?.error;
    check('mcp: errors come back with kind, hint, line, column, excerpt and a short file name',
      bad.result.isError === true && be.kind === 'name' && be.line === 2 && be.column === 1 && be.file === 'main.forma'
        && be.hint === "did you mean 'Sphere'?" && be.excerpt.startsWith('2 | Sphre'), JSON.stringify(be));

    const swept = await s.tool('forma_check', { source: 'param h = 5mm in 0mm...10mm, step: 5mm\nassert(h > 0mm, "too flat")\nBox(size: h)', sweep: true });
    const sw = swept.result.structuredContent;
    check('mcp: forma_check sweep reports the values that break the model',
      !swept.result.isError && sw.ok === true && sw.sweep.ok === false && sw.sweep.tested === 3 && sw.sweep.problems[0].when.h === '0mm'
        && sw.sweep.problems[0].file === 'main.forma' && !('inspect' in sw), JSON.stringify(sw).slice(0, 600));
    const badSweep = await s.tool('forma_check', { source: 'Box(size: 5mm)', sweep: 'yes' });
    check('mcp: a wrong sweep value is explained', badSweep.result.isError && /sweep must be true or a whole number/.test(badSweep.result.structuredContent.error.message));
    // about 60 ms a build × 1000 is far over the 1.5 s limit of this server
    const longSweep = await s.tool('forma_check', { source: 'param n = 100 in 1...1000\nBox(size: 50mm)\nfor i in 0..<150 { Sphere(r: 1mm).at(x: 1mm * i, z: 50mm + 0.001mm * n) }', sweep: 1000 });
    check('mcp: a long sweep stops before the time limit and returns what it has',
      longSweep.result.structuredContent.sweep?.stopped === 'time', JSON.stringify(longSweep.result.structuredContent).slice(0, 400));

    const esc = await s.tool('forma_check', { file: 'main.forma' });
    check('mcp: --root also covers imports', esc.result.isError === true && /outside the allowed MCP workspace root/.test(esc.result.structuredContent.error.message),
      JSON.stringify(esc.result.structuredContent));
    const probe = await s.tool('forma_check', { file: 'probe.forma' });
    check('mcp: a missing file outside the root gets the same refusal (no probing)',
      /outside the allowed MCP workspace root/.test(probe.result.structuredContent.error.message), JSON.stringify(probe.result.structuredContent));
    if (linked) {
      const vl = await s.tool('forma_check', { file: 'via_link.forma' });
      check('mcp: a symlink inside the root cannot lead out of it',
        vl.result.isError === true && /outside the allowed MCP workspace root/.test(vl.result.structuredContent.error.message), JSON.stringify(vl.result.structuredContent));
    }
    const esc2 = await s.tool('forma_export', { source: 'Box(size: 5mm)', output_path: '../x.stl' });
    check('mcp: --root covers output paths', esc2.result.isError === true && !fs.existsSync(path.join(tmp, 'x.stl')));

    const legacy = await s.tool('forma_preview', { source: 'Box(size: 10mm)', width: 160, height: 120, camera: [60, -60, 40], zoom: 1.2, grid_step: 5 });
    const modern = await s.tool('forma_preview', { source: 'Box(size: 10mm)', width: 160, height: 120, camera: { eye: [60, -60, 40], zoom: 1.2 }, grid: 5 });
    const img = (r) => r.result.content.find((c) => c.type === 'image')?.data;
    check('mcp: the 0.2 flat camera form and the camera object give the same PNG', img(legacy) && img(legacy) === img(modern));

    const sec = await s.tool('forma_preview', { source: 'Difference {\n Box(size: 20mm)\n Box(size: 14mm).at(z: 3mm)\n}', section: { axis: 'x', at: 0 }, highlight: true, dims: true, width: 200, height: 150 });
    check('mcp: preview with section, highlight and dims', !sec.result.isError && img(sec) && sec.result.structuredContent.ok === true,
      JSON.stringify(sec.result).slice(0, 300));

    const pvOut = await s.tool('forma_preview', { source: 'Box(size: 5mm)', width: 100, height: 80, output_path: 'p.png' });
    const exOut = await s.tool('forma_export', { source: 'Box(size: 5mm)', preview_path: 'shots/p.png' });
    check('mcp: forma_preview writes nothing; forma_export writes the preview PNG',
      !fs.existsSync(path.join(root, 'p.png')) && /no longer writes files/.test(pvOut.result.structuredContent.note)
        && fs.existsSync(path.join(root, 'shots', 'p.png')) && exOut.result.structuredContent.written.length === 1,
      JSON.stringify(exOut.result.structuredContent).slice(0, 300));

    const link = await s.tool('forma_share_link', { source: 'Sphere(r: 5mm)' });
    check('mcp: share_link stays a separate tool', link.result.structuredContent.url.includes('play.html#p='));

    // a model that never ends is stopped, and the server keeps working
    let t = Date.now();
    const slow = await withTimeout(s.tool('forma_check', { source: 'for i in 0..<1000000000 { Box(size: 1mm) }' }), 10000, 'endless model');
    const tookSlow = Date.now() - t;
    check('mcp: an endless model times out with kind timeout', slow.result.isError && slow.result.structuredContent.error.kind === 'timeout' && tookSlow < 5000,
      `${tookSlow} ms ${JSON.stringify(slow.result.structuredContent)}`);
    const again = await s.tool('forma_check', { source: 'Box(size: 4mm)' });
    t = Date.now();
    const warm = await s.tool('forma_check', { source: 'Box(size: 6mm)' });
    const tookWarm = Date.now() - t;
    check('mcp: after a timeout the worker is back, and a warm call is fast (< 100 ms)',
      again.result.structuredContent.ok && warm.result.structuredContent.ok && tookWarm < 100, `${tookWarm} ms`);

    // cancel: the running call gets no answer, the next one runs
    const cancelId = s.nextId();
    let answered = false;
    s.tool('forma_check', { source: 'for i in 0..<1000000000 { Box(size: 1mm) }' }).then(() => { answered = true; });
    await new Promise((r) => setTimeout(r, 150));
    s.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: cancelId } });
    const after = await withTimeout(s.tool('forma_check', { source: 'Box(size: 3mm)' }), 5000, 'call after cancel');
    check('mcp: notifications/cancelled stops the running call without an answer', after.result.structuredContent.ok && !answered);

    const prompts = await s.call('prompts/list');
    const prompt = await s.call('prompts/get', { name: 'forma_design_part', arguments: { part: 'a 40 mm hook' } });
    check('mcp: the design prompt', prompts.result.prompts.length === 1 && prompt.result.messages[0].content.text.includes('a 40 mm hook'));
  } catch (e) {
    check('mcp: live server', false, String(e?.stack ?? e));
  } finally {
    await s.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- packaging

{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcpb', 'manifest.json'), 'utf8'));
  check('packaging: server.json and mcpb/manifest.json match package.json (version, mcpName, tools)',
    server.name === pkg.mcpName && server.version === pkg.version && server.packages[0].version === pkg.version
      && server.packages[0].identifier === pkg.name && manifest.version === pkg.version
      && JSON.stringify(manifest.tools.map((t) => t.name)) === JSON.stringify(TOOLS.map((t) => t.name)),
    JSON.stringify({ mcpName: pkg.mcpName, server: server.version, manifest: manifest.version }));
}

// ---------------------------------------------------------------- CLI

{
  const r = spawnSync(process.execPath, [CLI, 'tests/inspect/missed_hole.forma', '--check', '--inspect', '--json'], { cwd: ROOT, encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  check('cli: --inspect adds the inspect report to --json', j.ok && j.inspect?.noop_differences?.length === 1, r.stdout.slice(0, 300));

  const sweep = (...args) => spawnSync(process.execPath, [CLI, 'tests/inspect/sweep_plate.forma', '--check', ...args], { cwd: ROOT, encoding: 'utf8' });
  const bad = sweep('--sweep-max', '1000');
  check('cli: --sweep prints the breaking values and exits with 1',
    bad.status === 1 && bad.stdout.includes('seen at width = 30mm and hole = 35mm; e.g. -D width=30mm -D hole=35mm'), bad.stdout.slice(0, 1500));
  const good = sweep('--sweep', '--json', '-D', 'width=60mm', '-D', 'shift=0mm');
  check('cli: --sweep --json, params held with -D, exit code 0 without errors', good.status === 0 && JSON.parse(good.stdout).sweep.ok === true, good.stdout.slice(0, 300));
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exitCode = failures ? 1 : 0;
