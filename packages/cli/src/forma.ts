#!/usr/bin/env node
// Forma command line — build 3D/2D models, export STL/3MF/SVG/DXF, render 4-view PNG previews, inspect layers and std libraries.
//   node forma.js model.forma [-o out.stl|3mf|svg|dxf] [-D name=value]... [--quality draft|normal|fine]
//                             [--layer NAME] [--export-layers DIR] [--preview PNG] [--preview-size WxH]
//                             [--watch] [--check] [--json] [--list-std] [--version]

import {
  build, BuildReport, dxfBytes, FormaError, glbBytes, gltfBytes, Host, LayerMesh, listStdModules,
  parseDefine, pdfBytes, Poly, relative, sampleAnimatedFrame, stlBytes, svgBytes, threeMfBytes, VERSION,
} from '../../core/src/index.js';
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

const USAGE = `usage: forma [-h] [-v] [-o OUTPUT] [-D DEFINES] [--quality {draft,normal,fine}]
             [--layer NAME] [--export-layers DIR] [--preview PNG] [--preview-size WxH]
             [--animate DIR] [--frames N] [--watch] [--check] [--json] [--list-std] [file]

Forma: build 3D models from Swift-style code.

positional arguments:
  file                   .forma source file

options:
  -h, --help             show this help message and exit
  -v, --version          print Forma version and exit
  -o, --output OUTPUT    STL, 3MF, GLB, glTF, SVG, DXF or PDF output path (default: .stl next to source)
  -D DEFINES             override a param: -D size=40mm (repeatable)
  --quality {draft,normal,fine}
                         smoothness of curved shapes (default: normal)
  --layer NAME           export only the named layer (e.g. --layer Lid)
  --export-layers DIR    export every exportable layer into DIR/<name>_<layer>.<ext>
  --preview PNG          write a 4-view preview PNG (3D, Front, Right, Top)
  --preview-size WxH     preview image dimensions in pixels (default: 800x600)
  --animate DIR          render animated params as numbered PNG frames into DIR/frame_000.png...
  --frames N             override frame count for --animate (2..600)
  -w, --watch            rebuild automatically when the source file changes
  --list-std             list built-in std/*.forma standard libraries and exit
  --check                evaluate only, don't write model files
  --json                 machine-readable JSON report (for tools and AI)`;

function fail(msg: string): never {
  proc.stderr.write(USAGE.split('\n')[0] + '\nforma: error: ' + msg + '\n');
  proc.exit(2);
  throw new Error('unreachable');
}

function ensureDir(filePath: string): void {
  const dir = nodePath.dirname(filePath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
}

function writeModel(outPath: string, polys: Poly[], is2d: boolean): void {
  const lower = outPath.toLowerCase();
  ensureDir(outPath);
  if (lower.endsWith('.3mf')) {
    const name = nodePath.basename(outPath).replace(/\.3mf$/i, '') || 'Forma model';
    fs.writeFileSync(outPath, threeMfBytes(polys, name));
  } else if (lower.endsWith('.svg')) {
    fs.writeFileSync(outPath, svgBytes(polys, is2d));
  } else if (lower.endsWith('.dxf')) {
    fs.writeFileSync(outPath, dxfBytes(polys, is2d));
  } else if (lower.endsWith('.pdf')) {
    fs.writeFileSync(outPath, pdfBytes(polys, is2d));
  } else if (lower.endsWith('.glb')) {
    const name = nodePath.basename(outPath).replace(/\.glb$/i, '') || 'Forma model';
    fs.writeFileSync(outPath, glbBytes(polys, name));
  } else if (lower.endsWith('.gltf')) {
    const name = nodePath.basename(outPath).replace(/\.gltf$/i, '') || 'Forma model';
    fs.writeFileSync(outPath, gltfBytes(polys, name));
  } else if (lower.endsWith('.stl')) {
    fs.writeFileSync(outPath, stlBytes(polys));
  } else {
    throw new FormaError(`unsupported output format '${nodePath.extname(outPath) || outPath}' (expected .stl, .3mf, .glb, .gltf, .svg, .dxf, or .pdf)`);
  }
}

interface CliOpts {
  file: string;
  output: string | null;
  preview: string | null;
  previewW: number;
  previewH: number;
  layer: string | null;
  exportLayersDir: string | null;
  animateDir: string | null;
  frames: number | null;
  quality: string;
  check: boolean;
  json: boolean;
  defines: string[];
}

function runOnce(opts: CliOpts): number {
  const { file, output, preview, previewW, previewH, layer, exportLayersDir, animateDir, frames, quality, check, json, defines } = opts;
  const report: BuildReport & { file: string; output?: string | null; outputs?: string[]; frames?: string[]; preview?: string | null } = { ok: false, file };
  const abs = toSlash(nodePath.resolve(file));
  const outExt = (output ?? '.stl').toLowerCase();
  const is2dExport = !check && (outExt.endsWith('.svg') || outExt.endsWith('.dxf') || outExt.endsWith('.pdf'));
  let polys: Poly[] | null = null;
  let layerMeshes: LayerMesh[] = [];
  let is2d = false;
  const defs: Record<string, string> = {};
  try {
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
      layerMeshes = result.layers ?? [];
      is2d = Boolean(result.is2d);
    }
  } catch (e) {
    if (!(e instanceof FormaError)) throw e;
    report.error = { message: e.msg, line: e.line, column: e.col, file: e.file };
  }

  if (report.ok) {
    let out: string | null = null;
    const exportedFiles: string[] = [];
    const frameFiles: string[] = [];
    try {
      if (!check && !exportLayersDir && (!animateDir || output)) {
        out = output ?? file.replace(/\.[^./\\]*$/, '') + '.stl';
        writeModel(out, polys!, is2d);
      }
      if (!check && exportLayersDir) {
        fs.mkdirSync(exportLayersDir, { recursive: true });
        const extMatch = /\.(stl|3mf|glb|gltf|svg|dxf|pdf)$/i.exec(output ?? '');
        const ext = extMatch ? extMatch[0].toLowerCase() : '.stl';
        const stem = nodePath.basename(file).replace(/\.[^./\\]*$/, '');
        const exportables = layerMeshes.filter((l) => l.export && l.polys.length > 0);
        for (const lm of exportables) {
          const safe = lm.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
          const p = nodePath.join(exportLayersDir, `${stem}_${safe}${ext}`);
          writeModel(p, lm.polys, is2d);
          exportedFiles.push(p);
        }
      }
      if (!check && animateDir) {
        const animEntries = Object.entries(report.param_meta ?? {}).filter(([, m]) => m.animate);
        if (!animEntries.length) {
          throw new FormaError("no animated params found — add .animate(...) to a ranged param, e.g. param angle = 0deg in 0deg...360deg.animate()");
        }
        const frameCount = frames ?? Math.max(...animEntries.map(([, m]) => m.animate!.frames));
        fs.mkdirSync(animateDir, { recursive: true });
        const pad = Math.max(3, String(frameCount - 1).length);
        for (let fi = 0; fi < frameCount; fi++) {
          const frameDefs = { ...defs, ...sampleAnimatedFrame(report.param_meta, fi, frameCount) };
          const fres = build({ host: diskHost, file: abs, defines: frameDefs, quality: quality as any, allow2d: false, layer });
          if (!fres.report.ok || !fres.polys) {
            const ferr = fres.report.error;
            throw new FormaError(ferr ? `frame ${fi}: ${ferr.message}` : `frame ${fi} failed to build`);
          }
          const fp = nodePath.join(animateDir, `frame_${String(fi).padStart(pad, '0')}.png`);
          fs.writeFileSync(fp, renderPreviewPng(fres.polys, previewW, previewH));
          frameFiles.push(fp);
        }
      }
    } catch (e) {
      if (!(e instanceof FormaError)) throw e;
      report.ok = false;
      report.error = { message: e.msg, line: e.line, column: e.col, file: e.file };
    }
    if (report.ok) {
      let previewOut: string | null = null;
      if (preview) {
        previewOut = preview;
        ensureDir(previewOut);
        fs.writeFileSync(previewOut, renderPreviewPng(polys!, previewW, previewH));
      }
      const ordered: Record<string, unknown> = {
        ok: true, file, output: out, preview: previewOut, size_mm: report.size_mm, bbox_mm: report.bbox_mm,
        volume_mm3: report.volume_mm3, triangles: report.triangles, watertight: report.watertight,
        open_edges: report.open_edges, layers: report.layers, params: report.params,
        ...(report.param_meta ? { param_meta: report.param_meta } : {}),
        log: report.log, seconds: report.seconds,
      };
      if (exportedFiles.length) ordered.outputs = exportedFiles;
      if (frameFiles.length) ordered.frames = frameFiles;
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
      proc.stdout.write(`  closed:    ${report.watertight ? 'yes (watertight)'
        : `NO — ${report.open_edges} open edges, the slicer may need to repair it`}\n`);
      const params = Object.entries(report.params!);
      if (params.length) proc.stdout.write('  params:    ' + params.map(([k, v]) => `${k} = ${v}`).join(', ') + '\n');
      const layers = report.layers ?? [];
      if (layers.length > 1 || (layers.length === 1 && layers[0].name !== 'default')) {
        proc.stdout.write('  layers:    ' + layers.map((l) => `${l.name}${l.export ? '' : ' [no-export]'} (${l.triangles})`).join(', ') + '\n');
      }
      if (out) proc.stdout.write('  wrote:     ' + out + '\n');
      for (const p of exportedFiles) proc.stdout.write('  wrote:     ' + p + '\n');
      if (frameFiles.length) {
        proc.stdout.write(`  frames:    ${frameFiles.length} PNGs in ${animateDir} (${nodePath.basename(frameFiles[0])} … ${nodePath.basename(frameFiles[frameFiles.length - 1])})\n`);
      }
      if (previewOut) proc.stdout.write('  preview:   ' + previewOut + '\n');
      return 0;
    }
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

function main(argv: string[]): number {
  let file: string | null = null, output: string | null = null, preview: string | null = null;
  let layer: string | null = null, exportLayersDir: string | null = null, animateDir: string | null = null, quality = 'normal';
  let frames: number | null = null;
  let previewW = 800, previewH = 600;
  let check = false, json = false, watch = false, listStd = false;
  const defines: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => (i + 1 < argv.length ? argv[++i] : fail(`argument ${a}: expected one argument`));
    if (a === '-h' || a === '--help') { proc.stdout.write(USAGE + '\n'); return 0; }
    else if (a === '-v' || a === '--version') { proc.stdout.write(`forma ${VERSION}\n`); return 0; }
    else if (a === '--list-std') listStd = true;
    else if (a === '-o' || a === '--output') output = value();
    else if (a === '-D') defines.push(value());
    else if (a.startsWith('-D') && a.length > 2) defines.push(a.slice(2));
    else if (a === '--quality') quality = value();
    else if (a === '--layer') layer = value();
    else if (a === '--export-layers') exportLayersDir = value();
    else if (a === '--animate') animateDir = value();
    else if (a === '--frames') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 2 || n > 600) fail('argument --frames: expected a whole number from 2 to 600');
      frames = n;
    }
    else if (a === '--preview') preview = value();
    else if (a === '--preview-size') {
      const m = /^(\d+)x(\d+)$/i.exec(value());
      if (!m || Number(m[1]) < 64 || Number(m[2]) < 64) fail('argument --preview-size: expected WxH like 1200x900 (min 64x64)');
      previewW = Number(m[1]);
      previewH = Number(m[2]);
    }
    else if (a === '-w' || a === '--watch') watch = true;
    else if (a === '--check') check = true;
    else if (a === '--json') json = true;
    else if (a.startsWith('-')) fail(`unrecognized arguments: ${a}`);
    else if (file === null) file = a;
    else fail(`unrecognized arguments: ${a}`);
  }

  if (listStd) {
    const mods = listStdModules().map((m) => `std/${m}`);
    if (json) proc.stdout.write(JSON.stringify({ ok: true, std: mods }, null, 2) + '\n');
    else proc.stdout.write(mods.map((m) => `import "${m}"`).join('\n') + '\n');
    return 0;
  }

  if (file === null) fail('the following arguments are required: file');
  if (!['draft', 'normal', 'fine'].includes(quality)) {
    fail(`argument --quality: invalid choice: '${quality}' (choose from 'draft', 'normal', 'fine')`);
  }

  const opts: CliOpts = { file, output, preview, previewW, previewH, layer, exportLayersDir, animateDir, frames, quality, check, json, defines };
  const code = runOnce(opts);
  if (watch) {
    const watchDir = nodePath.dirname(nodePath.resolve(file));
    proc.stdout.write(`Watching ${file} (Ctrl+C to stop)...\n`);
    let timer: any = null;
    fs.watch(watchDir, (_event: string, filename: string | null) => {
      if (filename && !filename.endsWith('.forma')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        proc.stdout.write(`\n--- rebuild (${new Date().toLocaleTimeString()}) ---\n`);
        runOnce(opts);
      }, 150);
    });
    return 0;
  }
  return code;
}

proc.exitCode = main(proc.argv.slice(2));
