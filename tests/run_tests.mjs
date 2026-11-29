#!/usr/bin/env node
// Tests that the Forma engine must pass.
//
//   node tests/run_tests.mjs                      # test the TypeScript engine
//   node tests/run_tests.mjs --update             # re-record tests/golden.json after intentional changes
//   node tests/run_tests.mjs --engine "node build/cli/src/forma.js"
//
// Checks:
//   * every example builds; its size and volume match golden.json; the mesh is closed (watertight);
//   * every file in tests/errors/ fails with the expected message at the expected line:column.
//     The first line of such a file is:  // expect: [line:col] message fragment
//   * every OpenSCAD model in tests/scad/ (*.scad, or */main.scad) converts with 'forma convert', builds, and
//     matches the size and volume OpenSCAD 2021.01 gives (first line: // openscad: size [x, y, z] volume V,
//     or // openscad (how it was measured): size ...);
//   * every file in tests/scad/errors/ is refused (first line: // expect: line message fragment).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const GOLDEN = path.join(ROOT, 'tests', 'golden.json');

function runEngine(engineParts, relPath) {
  const [cmd, ...args] = [...engineParts, relPath, '--check', '--json'];
  const out = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 600_000 });
  try {
    return JSON.parse(out.stdout);
  } catch {
    const tail = ((out.stderr || out.stdout || '') + '').slice(-400);
    return { ok: false, error: { message: 'engine crashed: ' + tail } };
  }
}

function runConvert(engineParts, relPath, out) {
  const [cmd, ...args] = [...engineParts, 'convert', relPath, '-o', out, '--json'];
  const res = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 600_000 });
  try {
    return JSON.parse(res.stdout);
  } catch {
    return { ok: false, error: 'convert crashed: ' + ((res.stderr || res.stdout || '') + '').slice(-400) };
  }
}

function listForma(dir) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.forma'))
    .sort()
    .map((f) => path.join(dir, f));
}

function main() {
  let engine = 'node build/cli/src/forma.js';
  let update = false;
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--update') update = true;
    else if (argv[i] === '--engine' && i + 1 < argv.length) engine = argv[++i];
  }
  const engineParts = engine.trim().split(/\s+/);

  const failures = [];
  let passed = 0;
  const golden = update || !fs.existsSync(GOLDEN) ? {} : JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  const newGolden = {};

  for (const fullPath of listForma(path.join(ROOT, 'examples'))) {
    const name = path.relative(ROOT, fullPath).replace(/\\/g, '/');
    const r = runEngine(engineParts, name);
    if (!r.ok) {
      failures.push(`${name}: ${r.error?.message}`);
      continue;
    }
    newGolden[name] = { size_mm: r.size_mm, volume_mm3: r.volume_mm3 };
    if (!r.watertight) {
      failures.push(`${name}: mesh is not closed (${r.open_edges} open edges)`);
      continue;
    }
    const g = golden[name];
    if (!update) {
      if (!g) {
        failures.push(`${name}: not in golden.json (run with --update)`);
        continue;
      }
      const bad = [0, 1, 2].some((k) => Math.abs(r.size_mm[k] - g.size_mm[k]) > 0.01);
      const dv = Math.abs(r.volume_mm3 - g.volume_mm3) / Math.max(1.0, g.volume_mm3);
      if (bad || dv > 0.001) {
        failures.push(`${name}: size ${JSON.stringify(r.size_mm)} / volume ${r.volume_mm3}, expected ${JSON.stringify(g.size_mm)} / ${g.volume_mm3}`);
        continue;
      }
    }
    passed++;
    console.log('  ok  ' + name);
  }

  for (const fullPath of listForma(path.join(ROOT, 'tests', 'errors'))) {
    const name = path.relative(ROOT, fullPath).replace(/\\/g, '/');
    const first = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/, 1)[0].trim();
    let expect = first.split('expect:').slice(1).join('expect:').trim();
    let where = null;
    const sp = expect.indexOf(' ');
    if (sp > 0) {
      const head = expect.slice(0, sp);
      if (/^\d+:\d+$/.test(head)) {
        where = head;
        expect = expect.slice(sp + 1);
      }
    }
    const r = runEngine(engineParts, name);
    const err = r.error || {};
    const msg = err.message || '';
    const loc = err.line ? `${err.line - 1}:${err.column}` : null; // -1: the expect line
    if (r.ok || !msg.includes(expect) || (where && loc !== where)) {
      failures.push(`${name}: expected error ${where ? where + ' ' : ''}"${expect}", got ${loc ? loc + ' ' : ''}"${msg}"`);
      continue;
    }
    passed++;
    console.log('  ok  ' + name);
  }

  // OpenSCAD conversion: the converted model must match what OpenSCAD builds
  const scadDir = path.join(ROOT, 'tests', 'scad');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-scad-'));
  const scadModels = fs.readdirSync(scadDir).sort().flatMap((f) => {
    const full = path.join(scadDir, f);
    if (f.endsWith('.scad')) return [full];
    if (f !== 'errors' && fs.existsSync(path.join(full, 'main.scad'))) return [path.join(full, 'main.scad')];
    return [];
  });
  for (const fullPath of scadModels) {
    const name = path.relative(ROOT, fullPath).replace(/\\/g, '/');
    const m = /^\/\/ openscad(?: \([^)]*\))?: size \[([^\]]+)\] volume ([\d.]+)/.exec(fs.readFileSync(fullPath, 'utf8'));
    if (!m) { failures.push(`${name}: the first line must be // openscad: size [x, y, z] volume V`); continue; }
    const out = path.join(tmp, name.replace(/[\/.]/g, '_'), 'model.forma');
    const c = runConvert(engineParts, name, out);
    if (!c.ok) { failures.push(`${name}: not converted: ${JSON.stringify(c.issues ?? c.error)}`); continue; }
    const r = runEngine(engineParts, out);
    if (!r.ok) { failures.push(`${name}: the converted model fails: ${r.error?.message} (line ${r.error?.line})`); continue; }
    const size = m[1].split(',').map(Number), vol = Number(m[2]);
    const bad = [0, 1, 2].some((k) => Math.abs(r.size_mm[k] - size[k]) > 0.2 + size[k] * 0.01);
    const dv = Math.abs(r.volume_mm3 - vol) / Math.max(1.0, vol);
    if (bad || dv > 0.03 || !r.watertight) {
      failures.push(`${name}: size ${JSON.stringify(r.size_mm)} / volume ${r.volume_mm3} / closed ${r.watertight}, OpenSCAD gives ${JSON.stringify(size)} / ${vol}`);
      continue;
    }
    passed++;
    console.log('  ok  ' + name);
  }
  for (const f of fs.readdirSync(path.join(scadDir, 'errors')).filter((x) => x.endsWith('.scad')).sort()) {
    const name = `tests/scad/errors/${f}`;
    const m = /^\/\/ expect: (\d+) (.*)/.exec(fs.readFileSync(path.join(ROOT, name), 'utf8'));
    if (!m) { failures.push(`${name}: the first line must be // expect: line message`); continue; }
    const c = runConvert(engineParts, name, path.join(tmp, 'error.forma'));
    const errs = (c.issues ?? []).filter((i) => i.severity === 'error');
    const first = errs[0];
    if (c.ok || !first || first.line !== Number(m[1]) || !first.message.includes(m[2].trim()) || errs.length > 1) {
      failures.push(`${name}: expected only the error ${m[1]} "${m[2].trim()}", got ${JSON.stringify(errs)}`);
      continue;
    }
    passed++;
    console.log('  ok  ' + name);
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  if (update) {
    fs.writeFileSync(GOLDEN, JSON.stringify(newGolden, null, 2) + '\n', 'utf8');
    console.log(`golden.json updated with ${Object.keys(newGolden).length} examples`);
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log('  FAIL ' + f);
  process.exit(failures.length ? 1 : 0);
}

main();
