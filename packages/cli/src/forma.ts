#!/usr/bin/env node
// Forma command line — the same options and JSON report as the Python reference engine.
//   node forma.js model.forma [-o out.stl] [-D name=value]... [--quality draft|normal|fine] [--check] [--json]

import { build, BuildReport, dxfBytes, FormaError, Host, parseDefine, relative, stlBytes, svgBytes, threeMfBytes } from '../../core/src/index.js';
import { renderPreviewPng } from './preview.js';

const proc: any = (globalThis as any).process;
const fs: any = proc.getBuiltinModule('fs');
const nodePath: any = proc.getBuiltinModule('path');

const toSlash = (p: string) => p.replace(/\\/g, '/');

const diskHost: Host = {
  readBytes: (p) => new Uint8Array(fs.readFileSync(p)),
  isFile: (p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  },
  cwd: () => toSlash(proc.cwd()),
};

const USAGE = `usage: forma [-h] [-o OUTPUT] [-D DEFINES] [--quality {draft,normal,fine}] [--layer NAME] [--preview PNG] [--check] [--json] file

Forma: build 3D models from Swift-style code.

positional arguments:
  file                  .forma source file

options:
  -h, --help            show this help message and exit
  -o, --output OUTPUT   STL, 3MF, SVG or DXF output path (default: .stl next to the source)
  -D DEFINES            override a param: -D size=40mm
  --quality {draft,normal,fine}
  --layer NAME          export only the named layer (e.g. --layer Lid)
  --preview PNG         write a 4-view preview PNG (3D, Front, Right, Top)
  --check               evaluate only, don't write files
  --json                machine-readable report (for tools and AI)`;

function fail(msg: string): never {
  proc.stderr.write(USAGE.split('\n')[0] + '\nforma: error: ' + msg + '\n');
  proc.exit(2);
  throw new Error('unreachable');
}

function main(argv: string[]): number {
  let file: string | null = null, output: string | null = null, preview: string | null = null, layer: string | null = null, quality = 'normal';
  let check = false, json = false;
  const defines: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => (i + 1 < argv.length ? argv[++i] : fail(`argument ${a}: expected one argument`));
    if (a === '-h' || a === '--help') { proc.stdout.write(USAGE + '\n'); return 0; }
    else if (a === '-o' || a === '--output') output = value();
    else if (a === '-D') defines.push(value());
    else if (a.startsWith('-D') && a.length > 2) defines.push(a.slice(2));
    else if (a === '--quality') quality = value();
    else if (a === '--layer') layer = value();
    else if (a === '--check') check = true;
    else if (a === '--json') json = true;
    else if (a === '--preview') preview = value();
    else if (a.startsWith('-')) fail(`unrecognized arguments: ${a}`);
    else if (file === null) file = a;
    else fail(`unrecognized arguments: ${a}`);
  }
  if (file === null) fail('the following arguments are required: file');
  if (!['draft', 'normal', 'fine'].includes(quality)) {
    fail(`argument --quality: invalid choice: '${quality}' (choose from 'draft', 'normal', 'fine')`);
  }

  const report: BuildReport & { file: string; output?: string | null; preview?: string | null } = { ok: false, file };
  const abs = toSlash(nodePath.resolve(file));
  const outExt = (output ?? '').toLowerCase();
  const is2dExport = !check && (outExt.endsWith('.svg') || outExt.endsWith('.dxf'));
  let polys: import('../../core/src/index.js').Poly[] | null = null;
  let is2d = false;
  try {
    const defs: Record<string, string> = {};
    for (const d of defines) {
      const [k, v] = parseDefine(d);
      defs[k] = v;
    }
    if (!diskHost.isFile(abs)) {
      report.error = { message: `[Errno 2] No such file or directory: '${file}'`, line: null, column: null, file: null };
    } else {
      const result = build({ host: diskHost, file: abs, defines: defs, quality: quality as any, allow2d: is2dExport, layer });
      Object.assign(report, result.report);
      polys = result.polys;
      is2d = Boolean(result.is2d);
    }
  } catch (e) {
    if (!(e instanceof FormaError)) throw e;
    report.error = { message: e.msg, line: e.line, column: e.col, file: e.file };
  }
  if (report.ok) {
    let out: string | null = null;
    if (!check) {
      out = output ?? file.replace(/\.[^./\\]*$/, '') + '.stl';
      const lower = out.toLowerCase();
      if (lower.endsWith('.3mf')) {
        const name = nodePath.basename(out).replace(/\.3mf$/i, '') || 'Forma model';
        fs.writeFileSync(out, threeMfBytes(polys!, name));
      } else if (lower.endsWith('.svg')) {
        fs.writeFileSync(out, svgBytes(polys!, is2d));
      } else if (lower.endsWith('.dxf')) {
        fs.writeFileSync(out, dxfBytes(polys!, is2d));
      } else {
        fs.writeFileSync(out, stlBytes(polys!));
      }
    }
    let previewOut: string | null = null;
    if (preview) {
      previewOut = preview;
      fs.writeFileSync(previewOut, renderPreviewPng(polys!));
    }
    const ordered = {
      ok: true, file, output: out, preview: previewOut, size_mm: report.size_mm, bbox_mm: report.bbox_mm,
      volume_mm3: report.volume_mm3, triangles: report.triangles, watertight: report.watertight,
      open_edges: report.open_edges, layers: report.layers, params: report.params, log: report.log, seconds: report.seconds,
    };
    if (json) {
      proc.stdout.write(JSON.stringify(ordered, null, 2) + '\n');
      return 0;
    }
    for (const entry of report.log!) proc.stdout.write(`[${entry.kind ?? 'print'} line ${entry.line}] ${entry.text}\n`);
    const [sx, sy, sz] = report.size_mm!;
    proc.stdout.write(`✓ ${file}\n`);
    proc.stdout.write(`  size:      ${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm\n`);
    proc.stdout.write(`  volume:    ${(report.volume_mm3! / 1000).toFixed(1)} cm³\n`);
    proc.stdout.write(`  triangles: ${report.triangles}   (${report.seconds!.toFixed(2)}s)\n`);
    proc.stdout.write(`  closed:    ${report.watertight ? 'yes, ready to print'
      : `NO — ${report.open_edges} open edges, the slicer may need to repair it`}\n`);
    const params = Object.entries(report.params!);
    if (params.length) proc.stdout.write('  params:    ' + params.map(([k, v]) => `${k} = ${v}`).join(', ') + '\n');
    if (out) proc.stdout.write('  wrote:     ' + out + '\n');
    if (previewOut) proc.stdout.write('  preview:   ' + previewOut + '\n');
    return 0;
  }
  const err = report.error!;
  const efile = err.file ? relative(toSlash(proc.cwd()), err.file) : file;
  if (json) {
    proc.stdout.write(JSON.stringify({ ok: false, file, error: { ...err, file: efile } }, null, 2) + '\n');
    return 1;
  }
  const loc = err.line ? `${efile}:${err.line}:${err.column}` : efile;
  proc.stderr.write(`${loc}: error: ${err.message}\n`);
  if (err.line && diskHost.isFile(efile)) {
    const lines = fs.readFileSync(efile, 'utf-8').split('\n');
    if (err.line > 0 && err.line <= lines.length) {
      proc.stderr.write('    ' + lines[err.line - 1] + '\n');
      proc.stderr.write('    ' + ' '.repeat(err.column! - 1) + '^\n');
    }
  }
  return 1;
}

proc.exitCode = main(proc.argv.slice(2));
