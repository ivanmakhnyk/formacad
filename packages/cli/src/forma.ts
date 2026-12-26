#!/usr/bin/env node
// Forma command line — build 3D/2D models, export STL/3MF/SVG/DXF, render 4-view PNG previews, inspect layers and std libraries.
//   node forma.js model.forma [-o out.stl|3mf|svg|dxf] [-D name=value]... [--quality draft|normal|fine]
//                             [--layer NAME] [--export-layers DIR] [--preview PNG] [--preview-size WxH]
//                             [--watch] [--check] [--json] [--list-std] [--version]
//   node forma.js convert model.scad [-o out.forma] [--units mm|cm|inch] [--segments keep|quality] [--json]

import {
  build, BuildReport, DEFAULT_SWEEP_BUILDS, dxfBytes, FormaError, glbBytes, gltfBytes, Host, LayerMesh, listStdModules, MAX_SWEEP_BUILDS,
  InspectVisuals, parseDefine, pdfBytes, Poly, relative, sampleAnimatedFrame, stlBytes, svgBytes, sweepParams, SweepReport, threeMfBytes, Vec3, VERSION,
} from '../../core/src/index.js';
import { PREVIEW_PRESETS, PreviewOptions, PreviewPreset, renderPreviewPng } from './preview.js';
import { runMcpServer } from './mcp.js';
import { convertScad } from '../../core/src/scad/convert.js';
import type { ScadUnits } from '../../core/src/scad/convert.js';
import { includeCandidates, libraryOf, looksLikeHtml, scanIncludes } from '../../core/src/scad/sources.js';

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
             [--preview-view VIEW] [--preview-camera X,Y,Z] [--preview-grid] [--preview-axes]
             [--animate DIR] [--frames N] [--watch] [--check] [--json] [--list-std] [file]
       forma convert model.scad [-o out.forma] [--units {mm,cm,inch}] [--segments {keep,quality}] [--json]
       forma mcp [--root DIR] [--timeout SECONDS]

Forma: build 3D models from Swift-style code.
'forma convert' turns an OpenSCAD model (and the files it includes or uses) into Forma code.
'forma mcp' runs the Model Context Protocol (MCP) server over stdio for AI assistants.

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
  --preview PNG          write a PNG preview (default: 4-view 3D, Front, Right, Top)
  --preview-size WxH     preview image dimensions in pixels (default: 800x600)
  --preview-view VIEW    preset: 4view, iso, iso_back, front, back, left, right, top, bottom
  --preview-camera X,Y,Z custom camera position in mm (switches to single-view perspective)
  --preview-target X,Y,Z custom look-at target in mm (default: model center)
  --preview-projection P ortho or perspective
  --preview-fov DEG      vertical FOV in degrees for perspective (default: 40)
  --preview-zoom N       zoom multiplier (default: 1)
  --preview-grid         show XY build-plate grid in preview
  --preview-grid-step MM grid spacing in mm (enables grid)
  --preview-axes         show RGB X/Y/Z axes at origin in preview
  --preview-bg HEX       background hex colour like #181b20
  --preview-no-labels    hide corner view labels in preview
  --preview-edges        draw sharp edges and silhouettes as lines
  --preview-ao           shade cavities and creases (ambient occlusion)
  --preview-dims         print the bounding-box size in mm
  --preview-section A=MM cut the preview with a plane, e.g. z=5 or x=0:above (cut face in red-orange)
  --preview-highlight    mark inspect problems: floating bodies red, collision / missed-cut boxes
  --inspect              geometry checks: bodies, floating parts, collisions, Union edge contacts,
                         Difference cutters that miss, overhang and build-plate contact
  --sweep                build combinations of the param ranges with the --inspect checks and show the values
                         that break the model (exit code 1 when a combination does not build)
  --sweep-max N          most combinations to build with --sweep (default: ${DEFAULT_SWEEP_BUILDS})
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
  previewOpts: PreviewOptions;
  layer: string | null;
  exportLayersDir: string | null;
  animateDir: string | null;
  frames: number | null;
  quality: string;
  check: boolean;
  json: boolean;
  inspect: boolean;
  /** --sweep: how many param combinations to build; null = no sweep. */
  sweepMax: number | null;
  /** --preview-highlight: draw inspect problems in the preview. */
  previewHighlight: boolean;
  defines: string[];
}

function printSweep(s: SweepReport): void {
  const left = s.combinations - s.tested;
  proc.stdout.write(`  sweep:     ${s.tested} of ${s.combinations} combinations tested, ${s.with_errors} with errors, ${s.with_warnings} with warnings (${s.seconds.toFixed(1)}s)\n`);
  if (s.note) proc.stdout.write(`             ${s.note}\n`);
  for (const [name, values] of Object.entries(s.params)) proc.stdout.write(`             ${name}: ${values.join(', ')}\n`);
  for (const p of s.problems) {
    const at = p.line ? `${p.file ? p.file + ':' : ''}${p.line}:${p.column}: ` : '';
    proc.stdout.write(`  ${(p.severity + ':').padEnd(11)}${at}${p.message}\n`);
    const when = Object.entries(p.when).map(([k, v]) => `${k} = ${v}`).join(' and ');
    const first = Object.entries(p.examples[0]).map(([k, v]) => `-D ${k}=${/^[\w.+-]+$/.test(v) ? v : JSON.stringify(v)}`).join(' ');
    proc.stdout.write(`             in ${p.count} of ${s.tested}${when ? `, seen at ${when}` : ''}; ${first ? `e.g. ${first}` : 'also with the default values'}\n`);
  }
  if (s.more_problems) proc.stdout.write(`             … and ${s.more_problems} more problems\n`);
  if (left > 0) proc.stdout.write('             raise --sweep-max to test the rest, or hold some params with -D\n');
  else if (!s.exhaustive) proc.stdout.write('             values between these were not tested; hold some params with -D or raise --sweep-max for finer steps\n');
}

function runOnce(opts: CliOpts): number {
  const { file, output, preview, previewW, previewH, previewOpts, layer, exportLayersDir, animateDir, frames, quality, check, json, defines, inspect, previewHighlight, sweepMax } = opts;
  const report: BuildReport & { file: string; output?: string | null; outputs?: string[]; frames?: string[]; preview?: string | null } = { ok: false, file };
  let sweep: SweepReport | undefined;
  const abs = toSlash(nodePath.resolve(file));
  const outExt = (output ?? '.stl').toLowerCase();
  const is2dExport = !check && (outExt.endsWith('.svg') || outExt.endsWith('.dxf') || outExt.endsWith('.pdf'));
  let polys: Poly[] | null = null;
  let highlight: InspectVisuals | null = null;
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
      const buildOpts = { host: diskHost, file: abs, defines: defs, quality: quality as any, allow2d: is2dExport, layer, inspect: inspect || previewHighlight };
      let result;
      if (sweepMax === null) result = build(buildOpts);
      else {
        const live = proc.stderr.isTTY && !json;
        const swept = sweepParams(buildOpts, {
          maxBuilds: sweepMax,
          onProgress: live ? (done, planned) => proc.stderr.write(`\r  sweep: ${done} of ${planned}`) : undefined,
        });
        if (live) proc.stderr.write('\r\x1b[K');
        sweep = swept.sweep;
        for (const p of sweep?.problems ?? []) if (p.file) p.file = relative(toSlash(proc.cwd()), p.file);
        result = swept;
      }
      Object.assign(report, result.report);
      highlight = previewHighlight ? (result.inspectVisuals ?? null) : null;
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
          fs.writeFileSync(fp, renderPreviewPng(fres.polys, previewW, previewH, { ...previewOpts, highlight: null }));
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
        fs.writeFileSync(previewOut, renderPreviewPng(polys!, previewW, previewH, { ...previewOpts, highlight }));
      }
      const ordered: Record<string, unknown> = {
        ok: true, file, output: out, preview: previewOut, size_mm: report.size_mm, bbox_mm: report.bbox_mm,
        volume_mm3: report.volume_mm3, triangles: report.triangles, watertight: report.watertight,
        open_edges: report.open_edges, layers: report.layers, params: report.params,
        ...(report.param_meta ? { param_meta: report.param_meta } : {}),
        log: report.log, seconds: report.seconds,
        ...(inspect && report.inspect ? { inspect: report.inspect } : {}),
        ...(sweep ? { sweep } : {}),
      };
      const code = sweep && !sweep.ok ? 1 : 0;
      if (exportedFiles.length) ordered.outputs = exportedFiles;
      if (frameFiles.length) ordered.frames = frameFiles;
      if (json) {
        proc.stdout.write(JSON.stringify(ordered, null, 2) + '\n');
        return code;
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
      if (inspect && report.inspect) {
        const ins = report.inspect;
        proc.stdout.write(`  bodies:    ${ins.bodies.length}   overhang: ${ins.overhang_pct}%   plate contact: ${ins.plate_contact_mm2} mm²\n`);
        for (const w of ins.warnings) proc.stdout.write(`  warning:   ${w}\n`);
        for (const x of ins.intersections) proc.stdout.write(`             collision ${x.a} × ${x.b} (${x.context}, ${x.overlap_mm3} mm³)\n`);
        for (const x of ins.union_issues) proc.stdout.write(`             ${x.kind} in ${x.what} at ${x.union}: ${x.a}${x.b ? ' / ' + x.b : ''}${x.gap_mm !== undefined ? ` (${x.gap_mm} mm)` : ''}\n`);
        for (const x of ins.noop_differences) proc.stdout.write(`             cutter ${x.cutter} of the Difference at ${x.source} removes nothing\n`);
        for (const x of ins.floating) proc.stdout.write(`             body ${x.body}${x.source ? ' (' + x.source + ')' : ''} floats${x.gap_to_nearest_mm !== null ? ` ${x.gap_to_nearest_mm} mm from the rest` : ''}\n`);
      }
      if (sweep) printSweep(sweep);
      if (out) proc.stdout.write('  wrote:     ' + out + '\n');
      for (const p of exportedFiles) proc.stdout.write('  wrote:     ' + p + '\n');
      if (frameFiles.length) {
        proc.stdout.write(`  frames:    ${frameFiles.length} PNGs in ${animateDir} (${nodePath.basename(frameFiles[0])} … ${nodePath.basename(frameFiles[frameFiles.length - 1])})\n`);
      }
      if (previewOut) proc.stdout.write('  preview:   ' + previewOut + '\n');
      return code;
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

const CONVERT_USAGE = `usage: forma convert model.scad [-o out.forma] [--units {mm,cm,inch}] [--segments {keep,quality}] [--json]

Converts an OpenSCAD model to Forma. include/use files are read next to the model; MCAD is downloaded.

options:
  -o, --output OUTPUT    the Forma file to write (default: model.forma next to the .scad file);
                         files for 'use' libraries are written next to it
  --units {mm,cm,inch}   units the OpenSCAD model was designed in (default: mm)
  --segments {keep,quality}
                         keep the file's $fn as segments:, or let Forma's quality decide; a small $fn
                         (3 to 12, like a hexagon) is always kept (default: keep)
  --json                 machine-readable JSON report`;

async function convertCommand(argv: string[]): Promise<number> {
  let file: string | null = null, output: string | null = null, units = 'mm', segments = 'keep', json = false;
  const cfail = (msg: string): never => {
    proc.stderr.write(CONVERT_USAGE.split('\n')[0] + '\nforma convert: error: ' + msg + '\n');
    proc.exit(2);
    throw new Error('unreachable');
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => (i + 1 < argv.length ? argv[++i] : cfail(`argument ${a}: expected one argument`));
    if (a === '-h' || a === '--help') { proc.stdout.write(CONVERT_USAGE + '\n'); return 0; }
    else if (a === '-o' || a === '--output') output = value();
    else if (a === '--units') units = value();
    else if (a === '--segments') segments = value();
    else if (a === '--json') json = true;
    else if (a.startsWith('-')) cfail(`unrecognized arguments: ${a}`);
    else if (file === null) file = a;
    else cfail(`unrecognized arguments: ${a}`);
  }
  if (file === null) cfail('the following arguments are required: model.scad');
  if (!['mm', 'cm', 'inch'].includes(units)) cfail(`argument --units: invalid choice: '${units}' (choose from 'mm', 'cm', 'inch')`);
  if (!['keep', 'quality'].includes(segments)) cfail(`argument --segments: invalid choice: '${segments}' (choose from 'keep', 'quality')`);
  const src = file!;
  if (!diskHost.isFile(src)) cfail(`can't open '${src}': no such file`);
  const dir = nodePath.dirname(nodePath.resolve(src));
  const mainKey = toSlash(nodePath.basename(src));
  const files: Record<string, string> = { [mainKey]: fs.readFileSync(src, 'utf8') };
  // read the include/use files: next to the including file on disk, or a known library from the web
  const tried = new Set<string>();
  for (let round = 0; round < 8; round++) {
    let added = false;
    for (const [key, text] of Object.entries(files)) {
      for (const inc of scanIncludes(text)) {
        const lib = libraryOf(inc.path);
        if (lib && lib.base === null) continue;
        const cands = includeCandidates(key, inc.path);
        if (cands.some((c) => c in files)) continue;
        for (const c of cands) {
          if (tried.has(c)) continue;
          tried.add(c);
          if (/^https:\/\//.test(c)) {
            try {
              const res = await fetch(c);
              const body = res.ok ? await res.text() : '';
              if (body && !looksLikeHtml(body)) { files[c] = body; added = true; break; }
            } catch { /* reported by the converter as missing */ }
          } else {
            const p = nodePath.join(dir, c);
            if (diskHost.isFile(p)) { files[c] = fs.readFileSync(p, 'utf8'); added = true; break; }
          }
        }
      }
    }
    if (!added) break;
  }
  const r = convertScad({
    main: mainKey, files, units: units as ScadUnits, segments: segments as 'keep' | 'quality', source: mainKey,
  });
  const outPath = output ?? nodePath.join(nodePath.dirname(src), r.main);
  const written: string[] = [];
  if (r.ok) {
    for (const [name, text] of Object.entries(r.files)) {
      const p = name === r.main ? outPath : nodePath.join(nodePath.dirname(outPath), name);
      ensureDir(p);
      fs.writeFileSync(p, text);
      written.push(toSlash(p));
    }
  }
  if (json) {
    proc.stdout.write(JSON.stringify({ ok: r.ok, written, issues: r.issues, params: r.params, missing: r.missing }, null, 2) + '\n');
  } else {
    for (const i of r.issues) {
      proc.stderr.write(`${i.file}${i.line ? `:${i.line}` : ''}: ${i.severity}: ${i.message}\n`);
    }
    if (r.ok) proc.stdout.write(`✓ converted ${src}\n${written.map((w) => `  wrote:     ${w}\n`).join('')}`);
    else proc.stderr.write(`✗ ${src} can't be converted to Forma (see the reasons above)\n`);
  }
  return r.ok ? 0 : 1;
}

function main(argv: string[]): number {
  if (argv[0] === 'convert') {
    convertCommand(argv.slice(1)).then((code) => { proc.exitCode = code; });
    return 0;
  }
  if (argv[0] === 'mcp') {
    let rootDir: string | null = null;
    let timeoutMs = 30000;
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === '--root' && i + 1 < argv.length) rootDir = argv[++i];
      else if (argv[i] === '--timeout' && i + 1 < argv.length) {
        const secs = Number(argv[++i]);
        if (!(secs > 0)) fail('argument --timeout: expected seconds, like --timeout 30');
        timeoutMs = secs * 1000;
      } else if (argv[i] === '-h' || argv[i] === '--help') {
        proc.stdout.write('usage: forma mcp [--root DIR] [--timeout SECONDS]\n\n'
          + 'Run the Forma MCP server over stdio (JSON-RPC 2.0).\n\n'
          + '  --root DIR         only read and write files inside DIR (also imports, Surface images and fonts)\n'
          + '  --timeout SECONDS  stop a tool call that runs longer (default 30)\n');
        return 0;
      } else fail(`argument ${argv[i]}: unrecognized option for 'forma mcp'`);
    }
    runMcpServer(rootDir, { timeoutMs });
    return 0;
  }
  let file: string | null = null, output: string | null = null, preview: string | null = null;
  let layer: string | null = null, exportLayersDir: string | null = null, animateDir: string | null = null, quality = 'normal';
  let frames: number | null = null;
  let previewW = 800, previewH = 600;
  const previewOpts: PreviewOptions = {};
  let check = false, json = false, watch = false, listStd = false, inspect = false, previewHighlight = false, sweep = false;
  let sweepMax = DEFAULT_SWEEP_BUILDS;
  const defines: string[] = [];
  const parseVec3Arg = (flag: string, raw: string): Vec3 => {
    const parts = raw.split(',').map((s) => Number(s.trim()));
    if (parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) {
      fail(`argument ${flag}: expected X,Y,Z like 100,-120,80`);
    }
    return [parts[0], parts[1], parts[2]];
  };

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
    else if (a === '--preview-view') {
      const v = value();
      if (!(PREVIEW_PRESETS as readonly string[]).includes(v)) {
        fail(`argument --preview-view: invalid choice '${v}' (choose from ${PREVIEW_PRESETS.join(', ')})`);
      }
      previewOpts.view = v as PreviewPreset;
    }
    else if (a === '--preview-camera') previewOpts.camera = parseVec3Arg(a, value());
    else if (a === '--preview-target') previewOpts.target = parseVec3Arg(a, value());
    else if (a === '--preview-projection') {
      const p = value();
      if (p !== 'ortho' && p !== 'perspective') fail("argument --preview-projection: expected 'ortho' or 'perspective'");
      previewOpts.projection = p;
    }
    else if (a === '--preview-fov') {
      const n = Number(value());
      if (!Number.isFinite(n) || n < 10 || n > 120) fail('argument --preview-fov: expected degrees between 10 and 120');
      previewOpts.fov = n;
    }
    else if (a === '--preview-zoom') {
      const n = Number(value());
      if (!Number.isFinite(n) || n <= 0) fail('argument --preview-zoom: expected positive number');
      previewOpts.zoom = n;
    }
    else if (a === '--preview-grid') previewOpts.grid = true;
    else if (a === '--preview-grid-step') {
      const n = Number(value());
      if (!Number.isFinite(n) || n <= 0) fail('argument --preview-grid-step: expected positive mm number');
      previewOpts.grid = true;
      previewOpts.gridStep = n;
    }
    else if (a === '--preview-axes') previewOpts.axes = true;
    else if (a === '--preview-bg') previewOpts.background = value();
    else if (a === '--preview-no-labels') previewOpts.labels = false;
    else if (a === '--preview-edges') previewOpts.edges = true;
    else if (a === '--preview-ao') previewOpts.ao = true;
    else if (a === '--preview-dims') previewOpts.dims = true;
    else if (a === '--preview-highlight') previewHighlight = true;
    else if (a === '--preview-section') {
      const m = /^([xyz])=(-?\d+(?:\.\d+)?)(?::(below|above))?$/i.exec(value());
      if (!m) fail('argument --preview-section: expected AXIS=MM like z=5 or x=0:above');
      previewOpts.section = { axis: m[1].toLowerCase() as 'x' | 'y' | 'z', at: Number(m[2]), keep: (m[3]?.toLowerCase() as 'below' | 'above' | undefined) };
    }
    else if (a === '--inspect') inspect = true;
    else if (a === '--sweep') sweep = true;
    else if (a === '--sweep-max') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1 || n > MAX_SWEEP_BUILDS) fail(`argument --sweep-max: expected a whole number from 1 to ${MAX_SWEEP_BUILDS}`);
      sweep = true;
      sweepMax = n;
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

  const opts: CliOpts = { file, output, preview, previewW, previewH, previewOpts, layer, exportLayersDir, animateDir, frames, quality, check, json, defines, inspect, previewHighlight, sweepMax: sweep ? sweepMax : null };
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
