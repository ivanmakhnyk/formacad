// Forma MCP tools: JSON schemas and the handlers that build, inspect, render and export models.
// Runs inside the MCP build worker (mcp_worker.ts); the stdio protocol lives in mcp.ts.

import {
  build, BuildError, BuildOptions, BuildResult, convertScad, dxfBytes, FormaError, getStdSource, glbBytes, gltfBytes,
  Host, listStdModules, makeBuildError, MAX_SWEEP_BUILDS, MemoryHost, pdfBytes, Poly, QualityName,
  sampleAnimatedFrame, stlBytes, svgBytes, sweepParams, threeMfBytes, Vec3,
} from '../../core/src/index.js';
import { PREVIEW_PRESETS, PreviewOptions, PreviewPreset, renderPreviewPng } from './preview.js';

const proc: any = (globalThis as any).process;
const fs: any = proc.getBuiltinModule('fs');
const nodePath: any = proc.getBuiltinModule('path');
const zlib: any = proc.getBuiltinModule('zlib');

const PLAYGROUND_URL = 'https://ivanmakhnyk.github.io/formacad/play.html';
const toSlash = (p: string) => p.replace(/\\/g, '/');

export const OVERVIEW_REF = `# Forma CAD — Quick Reference for AI Assistants

Forma is a Swift-style language for 3D-printable models powered by TypeScript + Manifold WASM.

Key rules:
- Named arguments: Cylinder(d: 10mm, h: 20mm), Box(width: 40mm, depth: 20mm, height: 10mm).
- Checked units: mm, cm, m, deg, rad. Trigonometry needs angles: sin(30deg).
- Placement: Box is centred in X/Y with base at Z = 0; Sphere/Torus centred at origin; Cylinder/Cone stand on Z = 0.
- Local transforms: .at(x:, y:, z:), .rotate(x:, y:, z:) or .rotate(by:, around:), .scale(), .resize(x:, y:, z:, auto:), .mirror(.x), .transform(matrix:). Order of .at() and .rotate() does not matter.
- Alignment: .above(other, gap:), .below(), .leftOf(), .rightOf(), .inFrontOf(), .behind(), .align(x:, y:, z:, to:, gap:).
- 3D shapes: Sphere, Box, Cylinder, Cone, Torus, Polyhedron, Surface("photo.png" | heights: | { x, y in ... }), Loft(height:, smooth:) { ... }.
- 2D & curves: Circle, Rect, Polygon, Text + Font, Helix(r:, pitch:, turns:), Bezier(points:), Spline(points:, closed:); .offset(r:/delta:, join:), .extrude(height:, twist:, scale:), .revolve(angle:), .sweep(path:, closed:, twist:, scale:, smooth:), .slice(z:), .project().
- Booleans & modifiers: Union, Difference, Intersection, Hull, Minkowski; .fillet(r:, edges:), .chamfer(size:, edges:), .shell(wall:, open: .top|.bottom|.front|.back|.left|.right).
- Logic & data: let (immutable), param x = 10mm in 5mm...50mm, step: 1mm, .animate(duration:, frames:, loop:, ease:), func, first-class { x in ... } closures, struct (with .with()), component + children, for, if, ? :, lists (.map/.filter/.contains/.firstIndex/.find/.reverse/.sort/.reduce/.join), strings ("\\(expr)", .replace(regex:, with:), chr/ord), typeOf/is*, Random(seed:).
- Layers & colours: .color(.orange | "#ff8800"), .layer(.default | .debug | .reference | .hidden | Layer("Lid", color: .blue)).
- Built-in std/* libraries (call forma_reference with topic: "std" to list all 20 libraries, or a specific name like "fasteners", "joints", "enclosures", "electronics", "mechanics", "threads", "gridfinity", "patterns", "dfm", "extrusions", "profiles", "robotics", "optics", "fluidics", "springs", "jig_fixtures", "rigging", "cable_management", "honeycomb_wall", "audio").
`;

// ---- schemas (kept short: every word here costs tokens in every agent conversation) ----

const SRC = {
  source: { type: 'string', description: '.forma code' },
  file: { type: 'string', description: 'or a .forma path' },
  defines: { type: 'object', description: 'param overrides {"h": "12mm"}' },
  quality: { type: 'string', enum: ['draft', 'normal', 'fine'] },
  layer: { type: 'string' },
};
const VEC3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const OK_OUT = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

export const TOOLS = [
  {
    name: 'forma_check',
    title: 'Check a Forma model',
    description: 'Build a model: size, bbox, volume, watertight, params, layers, or an error {message, kind, hint, line, column, excerpt}. inspect adds bodies, floating parts, collisions, Union edge contacts, cutters that miss, overhang, plate contact and warnings. sweep inspects combinations of param ranges and lists the values that break the model.',
    inputSchema: {
      type: 'object',
      properties: { ...SRC, inspect: { type: 'boolean' }, sweep: { type: ['boolean', 'integer'], description: 'number = max builds (200)' }, allow2d: { type: 'boolean' } },
    },
    outputSchema: OK_OUT,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'forma_preview',
    title: 'Render a Forma model to PNG',
    description: 'PNG + report. Default 4 views. section: cut by a plane (cut face red-orange). highlight: inspect problems (red body floats, orange box collision, magenta box cutter misses).',
    inputSchema: {
      type: 'object',
      properties: {
        ...SRC,
        view: { type: 'string', enum: [...PREVIEW_PRESETS] },
        camera: {
          type: 'object',
          description: 'mm; zoom >1 = closer',
          properties: {
            eye: VEC3, target: VEC3, up: VEC3,
            projection: { type: 'string', enum: ['ortho', 'perspective'] },
            fov: { type: 'number' }, zoom: { type: 'number' },
          },
        },
        section: {
          type: 'object',
          properties: { axis: { type: 'string', enum: ['x', 'y', 'z'] }, at: { type: 'number' }, keep: { type: 'string', enum: ['below', 'above'] } },
          required: ['axis', 'at'],
        },
        highlight: { type: 'boolean' },
        dims: { type: 'boolean' },
        edges: { type: 'boolean' },
        ao: { type: 'boolean' },
        grid: { type: ['boolean', 'number'], description: 'number = step mm' },
        axes: { type: 'boolean' },
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
    },
    outputSchema: OK_OUT,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'forma_export',
    title: 'Export a Forma model',
    description: 'Write .stl, .3mf, .glb, .gltf, .svg, .dxf or .pdf (by extension), a 4-view preview PNG, every layer into a folder, or animation PNG frames.',
    inputSchema: {
      type: 'object',
      properties: {
        ...SRC,
        output_path: { type: 'string' },
        preview_path: { type: 'string', description: '.png' },
        export_layers_dir: { type: 'string' },
        animate_dir: { type: 'string' },
        frames: { type: 'integer', minimum: 2, maximum: 600 },
      },
    },
    outputSchema: OK_OUT,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'forma_share_link',
    title: 'Make a Forma Playground link',
    description: 'Forma Playground URL (live 3D view) for code or a {filename: code} project. Writes nothing.',
    inputSchema: {
      type: 'object',
      properties: { source: { type: 'string' }, files: { type: 'object' }, main: { type: 'string' } },
    },
    outputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'forma_convert_scad',
    title: 'Convert OpenSCAD to Forma',
    description: 'OpenSCAD code or .scad file to Forma code.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string' }, file: { type: 'string' },
        units: { type: 'string', enum: ['mm', 'cm', 'inch'] }, segments: { type: 'string', enum: ['keep', 'quality'] },
      },
    },
    outputSchema: OK_OUT,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'forma_reference',
    title: 'Forma language reference',
    description: 'Topic "overview" (language rules; read first), "std" (library list), or a library name like "fasteners".',
    inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

export const PROMPTS = [
  {
    name: 'forma_design_part',
    title: 'Design a 3D-printable part',
    description: 'Write a Forma model for a part and check it until it is printable.',
    arguments: [{ name: 'part', description: 'What to make, with key sizes.', required: true }],
  },
];

export function promptMessages(name: string, args: Record<string, string>): { role: string; content: { type: string; text: string } }[] {
  if (name !== 'forma_design_part') throw new FormaError(`unknown prompt '${name}'`);
  const part = String(args.part ?? '').trim() || 'a simple part';
  return [{
    role: 'user',
    content: {
      type: 'text',
      text: `Design ${part} in Forma, ready for 3D printing.\n\n`
        + '1. Read forma_reference topic "overview" (and a std library if one fits).\n'
        + '2. Write the model with named params and real units.\n'
        + '3. Run forma_check with inspect: true. Fix every error (use its line, column and hint) and every warning: floating bodies, collisions, Union parts that only touch at an edge, Difference cutters that miss, too little build-plate contact.\n'
        + '4. Give the params ranges and run forma_check with sweep: true; fix the model or narrow the ranges until no combination breaks.\n'
        + '5. Look at forma_preview (highlight: true; add a section to see walls and holes inside).\n'
        + '6. When it is clean, export with forma_export and give me a forma_share_link.',
    },
  }];
}

// ---- files and paths ----

export interface ToolContext {
  /** The workspace root: every file the server reads or writes must be inside it (null = anywhere). */
  rootDir: string | null;
  /** A tool call is stopped after this long; a param sweep ends earlier by itself, to report what it has. */
  timeoutMs?: number;
}

/** The real path of `p`: symlinks resolved for the part that exists; a not-yet-created tail is kept as written. */
function realPathOf(p: string): string {
  let cur = nodePath.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try {
      return nodePath.join(fs.realpathSync(cur), ...tail);
    } catch {
      const parent = nodePath.dirname(cur);
      if (parent === cur) return nodePath.join(cur, ...tail);
      tail.unshift(nodePath.basename(cur));
      cur = parent;
    }
  }
}

/** True when `p` (after resolving symlinks) is inside the root, so a link inside the root cannot lead out of it. */
function insideRoot(p: string, rootDir: string | null): boolean {
  if (!rootDir) return true;
  const rel = nodePath.relative(realPathOf(rootDir), realPathOf(p));
  return !(rel === '..' || rel.startsWith('..' + nodePath.sep) || rel.startsWith('../') || nodePath.isAbsolute(rel));
}

function outsideRootError(p: string, rootDir: string): FormaError {
  return new FormaError(`path '${p}' is outside the allowed MCP workspace root (${rootDir}) — start the server with --root pointing at a folder that contains it`);
}

/**
 * Disk access for builds. With a root, every path outside it (imports, Surface images, fonts) is refused
 * with the same error whether or not the file exists, so the server cannot be used to probe the disk.
 */
export function makeDiskHost(rootDir: string | null): Host {
  return {
    readBytes: (p) => {
      if (!insideRoot(p, rootDir)) throw outsideRootError(p, rootDir!);
      return new Uint8Array(fs.readFileSync(p));
    },
    isFile: (p) => {
      if (!insideRoot(p, rootDir)) throw outsideRootError(p, rootDir!);
      try { return fs.statSync(p).isFile(); } catch { return false; }
    },
    cwd: () => toSlash(rootDir ?? proc.cwd()),
  };
}

function resolveSafePath(p: string, rootDir: string | null): string {
  const abs = rootDir ? nodePath.resolve(rootDir, p) : nodePath.resolve(p);
  if (!insideRoot(abs, rootDir)) throw outsideRootError(p, rootDir!);
  return abs;
}

/** Shows error file paths relative to the root (or the working folder), and inline code as main.forma. */
function displayPath(file: string | null, rootDir: string | null): string | null {
  if (!file) return null;
  if (file === '/main.forma') return 'main.forma';
  const base = rootDir ?? proc.cwd();
  const rel = toSlash(nodePath.relative(base, file));
  return rel && !rel.startsWith('..') ? rel : toSlash(file);
}

function buildFromArgs<R extends BuildResult = BuildResult>(args: Record<string, any>, ctx: ToolContext, defaultQuality: QualityName, allow2d: boolean, inspect = false,
  run: (opts: BuildOptions) => R = build as (opts: BuildOptions) => R): R {
  const quality = (args.quality ?? defaultQuality) as QualityName;
  if (!['draft', 'normal', 'fine'].includes(quality)) throw new FormaError(`quality must be draft, normal or fine, not '${args.quality}'`);
  const defines = (args.defines && typeof args.defines === 'object') ? args.defines as Record<string, string> : undefined;
  const layer = typeof args.layer === 'string' ? args.layer : null;
  let res: R;
  if (typeof args.source === 'string') {
    const host = new MemoryHost({ '/main.forma': args.source }, '/');
    res = run({ host, file: '/main.forma', source: args.source, defines, quality, allow2d, layer, inspect });
  } else if (typeof args.file === 'string') {
    const abs = resolveSafePath(args.file, ctx.rootDir);
    const disk = makeDiskHost(ctx.rootDir);
    if (!disk.isFile(abs)) throw new FormaError(`file not found: '${args.file}'`);
    res = run({ host: disk, file: toSlash(abs), defines, quality, allow2d, layer, inspect });
  } else {
    throw new FormaError('provide either "source" (inline .forma code) or "file" (path to a .forma file)');
  }
  if (res.report.error) res.report.error.file = displayPath(res.report.error.file, ctx.rootDir);
  return res;
}

function parseVec3(val: any, name: string): Vec3 | undefined {
  if (val === undefined || val === null) return undefined;
  if (!Array.isArray(val) || val.length !== 3 || !val.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new FormaError(`${name} must be a 3-number array [x, y, z]`);
  }
  return [val[0], val[1], val[2]];
}

/** Reads the preview options. Also accepts the 0.2 flat form (camera: [x, y, z], target, up, fov, zoom, grid_step). */
export function previewOptsFromArgs(args: Record<string, any>): PreviewOptions {
  const opts: PreviewOptions = { edges: true };
  if (typeof args.view === 'string') {
    if (!(PREVIEW_PRESETS as readonly string[]).includes(args.view)) {
      throw new FormaError(`invalid view '${args.view}' (choose from ${PREVIEW_PRESETS.join(', ')})`);
    }
    opts.view = args.view as PreviewPreset;
  }
  const cam = args.camera;
  const camObj: Record<string, any> = Array.isArray(cam)
    ? { eye: cam, target: args.target, up: args.up, projection: args.projection, fov: args.fov, zoom: args.zoom }
    : (cam && typeof cam === 'object' ? cam : { target: args.target, up: args.up, projection: args.projection, fov: args.fov, zoom: args.zoom });
  const eye = parseVec3(camObj.eye, 'camera.eye');
  if (eye) opts.camera = eye;
  const tgt = parseVec3(camObj.target, 'camera.target');
  if (tgt) opts.target = tgt;
  const up = parseVec3(camObj.up, 'camera.up');
  if (up) opts.up = up;
  if (camObj.projection === 'ortho' || camObj.projection === 'perspective') opts.projection = camObj.projection;
  if (typeof camObj.fov === 'number' && Number.isFinite(camObj.fov)) opts.fov = camObj.fov;
  if (typeof camObj.zoom === 'number' && Number.isFinite(camObj.zoom)) opts.zoom = camObj.zoom;
  if (typeof args.grid === 'boolean') opts.grid = args.grid;
  if (typeof args.grid === 'number' && args.grid > 0) { opts.grid = true; opts.gridStep = args.grid; }
  if (typeof args.grid_step === 'number' && args.grid_step > 0) opts.gridStep = args.grid_step;
  if (typeof args.axes === 'boolean') opts.axes = args.axes;
  if (typeof args.labels === 'boolean') opts.labels = args.labels;
  if (typeof args.background === 'string') opts.background = args.background;
  if (typeof args.edges === 'boolean') opts.edges = args.edges;
  if (typeof args.ao === 'boolean') opts.ao = args.ao;
  if (typeof args.dims === 'boolean') opts.dims = args.dims;
  if (args.section !== undefined && args.section !== null) {
    const s = args.section;
    if (typeof s !== 'object' || !['x', 'y', 'z'].includes(s.axis) || typeof s.at !== 'number' || !Number.isFinite(s.at)) {
      throw new FormaError('section must look like {"axis": "z", "at": 5} (at is in mm)');
    }
    if (s.keep !== undefined && s.keep !== 'below' && s.keep !== 'above') throw new FormaError('section.keep must be "below" or "above"');
    opts.section = { axis: s.axis, at: s.at, keep: s.keep };
  }
  return opts;
}

function writeModelFile(outPath: string, polys: Poly[], is2d: boolean): void {
  const dir = nodePath.dirname(outPath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  const lower = outPath.toLowerCase();
  const stem = nodePath.basename(outPath).replace(/\.[^.]+$/, '') || 'Forma model';
  if (lower.endsWith('.3mf')) fs.writeFileSync(outPath, threeMfBytes(polys, stem));
  else if (lower.endsWith('.glb')) fs.writeFileSync(outPath, glbBytes(polys, stem));
  else if (lower.endsWith('.gltf')) fs.writeFileSync(outPath, gltfBytes(polys, stem));
  else if (lower.endsWith('.svg')) fs.writeFileSync(outPath, svgBytes(polys, is2d));
  else if (lower.endsWith('.dxf')) fs.writeFileSync(outPath, dxfBytes(polys, is2d));
  else if (lower.endsWith('.pdf')) fs.writeFileSync(outPath, pdfBytes(polys, is2d));
  else if (lower.endsWith('.stl')) fs.writeFileSync(outPath, stlBytes(polys));
  else throw new FormaError(`unsupported output extension '${nodePath.extname(outPath)}' (expected .stl, .3mf, .glb, .gltf, .svg, .dxf, or .pdf)`);
}

// ---- results ----

export interface ToolResult {
  content: any[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function jsonResult(obj: Record<string, unknown>, isError = false, extra: any[] = []): ToolResult {
  return {
    content: [...extra, { type: 'text', text: JSON.stringify(obj, null, 2) }],
    structuredContent: obj,
    ...(isError ? { isError: true } : {}),
  };
}

/** The error shape every tool returns: {ok: false, error: {message, kind, hint, line, column, file, excerpt}}. */
export function errorResult(message: string, kind?: BuildError['kind']): ToolResult {
  const error = makeBuildError(message, null, null, null);
  if (kind) error.kind = kind;
  return jsonResult({ ok: false, error }, true);
}

export function handleToolCall(name: string, args: Record<string, any>, ctx: ToolContext): ToolResult {
  try {
    args = args && typeof args === 'object' ? args : {};
    if (name === 'forma_check') {
      if (args.sweep) {
        if (args.sweep !== true && !(Number.isInteger(args.sweep) && args.sweep >= 1 && args.sweep <= MAX_SWEEP_BUILDS)) {
          throw new FormaError(`sweep must be true or a whole number of builds from 1 to ${MAX_SWEEP_BUILDS}`);
        }
        const res = buildFromArgs(args, ctx, 'normal', Boolean(args.allow2d), true, (o) => sweepParams(o, {
          maxBuilds: args.sweep === true ? undefined : args.sweep,
          budgetMs: ctx.timeoutMs ? ctx.timeoutMs * 0.7 : undefined,
        }));
        for (const p of res.sweep?.problems ?? []) if (p.file) p.file = displayPath(p.file, ctx.rootDir) ?? p.file;
        const { inspect, ...report } = res.report;
        return jsonResult({ ...report, ...(args.inspect && inspect ? { inspect } : {}), ...(res.sweep ? { sweep: res.sweep } : {}) }, !report.ok);
      }
      const res = buildFromArgs(args, ctx, 'normal', Boolean(args.allow2d), Boolean(args.inspect));
      return jsonResult(res.report as any, !res.report.ok);
    }

    if (name === 'forma_preview') {
      const pOpts = previewOptsFromArgs(args);
      const wantInspect = Boolean(args.highlight);
      const res = buildFromArgs(args, ctx, 'draft', false, wantInspect);
      if (!res.report.ok || !res.polys) return jsonResult(res.report as any, true);
      if (wantInspect) pOpts.highlight = res.inspectVisuals ?? null;
      const w = Math.max(64, Math.min(2400, Math.round(Number(args.width ?? 640))));
      const h = Math.max(64, Math.min(2400, Math.round(Number(args.height ?? 480))));
      const png = renderPreviewPng(res.polys, w, h, pOpts);
      const b64 = (globalThis as any).Buffer.from(png).toString('base64');
      const { log: _log, param_meta: _pm, ...brief } = res.report as any;
      // forma_preview is read-only: saving a PNG moved to forma_export (preview_path)
      const note = typeof args.output_path === 'string'
        ? { note: 'forma_preview no longer writes files; output_path was ignored — use forma_export with preview_path' } : {};
      const summary = { ...brief, preview_size: `${w}x${h}`, ...note };
      return jsonResult(summary, false, [{ type: 'image', data: b64, mimeType: 'image/png' }]);
    }

    if (name === 'forma_export') {
      const outPath = typeof args.output_path === 'string' ? resolveSafePath(args.output_path, ctx.rootDir) : null;
      const previewPath = typeof args.preview_path === 'string' ? resolveSafePath(args.preview_path, ctx.rootDir) : null;
      const layersDir = typeof args.export_layers_dir === 'string' ? resolveSafePath(args.export_layers_dir, ctx.rootDir) : null;
      const animDir = typeof args.animate_dir === 'string' ? resolveSafePath(args.animate_dir, ctx.rootDir) : null;
      if (!outPath && !previewPath && !layersDir && !animDir) {
        throw new FormaError('provide output_path, preview_path, export_layers_dir, or animate_dir');
      }
      const lower = (outPath ?? '').toLowerCase();
      const allow2d = lower.endsWith('.svg') || lower.endsWith('.dxf') || lower.endsWith('.pdf');
      const res = buildFromArgs(args, ctx, 'normal', allow2d);
      if (!res.report.ok || !res.polys) return jsonResult(res.report as any, true);
      const written: string[] = [];
      if (outPath) {
        writeModelFile(outPath, res.polys, Boolean(res.is2d));
        written.push(outPath);
      }
      if (previewPath) {
        if (!previewPath.toLowerCase().endsWith('.png')) throw new FormaError('preview_path must end in .png');
        const dir = nodePath.dirname(previewPath);
        if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(previewPath, renderPreviewPng(res.polys, 800, 600, { edges: true }));
        written.push(previewPath);
      }
      if (layersDir) {
        fs.mkdirSync(layersDir, { recursive: true });
        const ext = /\.(stl|3mf|glb|gltf|svg|dxf|pdf)$/i.exec(outPath ?? '')?.[0].toLowerCase() ?? '.stl';
        for (const lm of (res.layers ?? []).filter((l) => l.export && l.polys.length > 0)) {
          const safe = lm.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
          const p = nodePath.join(layersDir, `layer_${safe}${ext}`);
          writeModelFile(p, lm.polys, Boolean(res.is2d));
          written.push(p);
        }
      }
      if (animDir) {
        const animEntries = Object.entries(res.report.param_meta ?? {}).filter(([, m]) => m.animate);
        if (!animEntries.length) throw new FormaError('no animated params found — add .animate(...) to a ranged param');
        const frameCount = typeof args.frames === 'number'
          ? Math.max(2, Math.min(600, Math.round(args.frames)))
          : Math.max(...animEntries.map(([, m]) => m.animate!.frames));
        fs.mkdirSync(animDir, { recursive: true });
        const pad = Math.max(3, String(frameCount - 1).length);
        for (let i = 0; i < frameCount; i++) {
          const frameDefines = { ...(args.defines ?? {}), ...sampleAnimatedFrame(res.report.param_meta, i, frameCount) };
          const fres = buildFromArgs({ ...args, defines: frameDefines }, ctx, 'normal', false);
          if (!fres.report.ok || !fres.polys) throw new FormaError(`frame ${i}: ${fres.report.error?.message ?? 'failed'}`);
          const fp = nodePath.join(animDir, `frame_${String(i).padStart(pad, '0')}.png`);
          fs.writeFileSync(fp, renderPreviewPng(fres.polys, 800, 600));
          written.push(fp);
        }
      }
      return jsonResult({ ...(res.report as any), written });
    }

    if (name === 'forma_share_link') {
      const main = typeof args.main === 'string' && args.main.trim() ? args.main.trim() : 'main.forma';
      const files: Record<string, string> = args.files && typeof args.files === 'object'
        ? { ...args.files }
        : typeof args.source === 'string'
          ? { [main]: args.source }
          : {};
      if (!(main in files)) throw new FormaError(`provide "source" or "files" containing "${main}"`);
      const payload = JSON.stringify({ v: 1, main, files });
      const compressed: Uint8Array = zlib.deflateRawSync(new TextEncoder().encode(payload));
      const encoded = (globalThis as any).Buffer.from(compressed).toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const url = `${PLAYGROUND_URL}#p=${encoded}`;
      return jsonResult({ url, main, files: Object.keys(files) });
    }

    if (name === 'forma_convert_scad') {
      let mainName = 'model.scad';
      const files: Record<string, string> = {};
      if (typeof args.source === 'string') {
        files[mainName] = args.source;
      } else if (typeof args.file === 'string') {
        const abs = resolveSafePath(args.file, ctx.rootDir);
        mainName = nodePath.basename(abs);
        files[mainName] = fs.readFileSync(abs, 'utf-8');
      } else {
        throw new FormaError('provide either "source" or "file" (.scad)');
      }
      const res = convertScad({
        main: mainName,
        files,
        units: args.units ?? 'mm',
        segments: args.segments ?? 'keep',
      });
      return jsonResult(res as any, !res.ok);
    }

    if (name === 'forma_reference') {
      const topic = String(args.topic ?? 'overview').trim().toLowerCase().replace(/^std\//, '').replace(/\.forma$/, '');
      if (topic === 'overview' || topic === 'language') {
        return { content: [{ type: 'text', text: OVERVIEW_REF }] };
      }
      const mods = listStdModules();
      if (topic === 'std' || topic === 'libraries') {
        return {
          content: [{ type: 'text', text: `Built-in standard libraries:\n${mods.map((m) => `- import "std/${m}"`).join('\n')}` }],
        };
      }
      const src = getStdSource(`${topic}.forma`);
      if (src) return { content: [{ type: 'text', text: `// std/${topic}.forma\n${src}` }] };
      return errorResult(`unknown topic '${args.topic}'. Available: overview, std, ${mods.map((m) => m.replace(/\.forma$/, '')).join(', ')}`, 'name');
    }

    return errorResult(`unknown tool '${name}'`, 'name');
  } catch (e: any) {
    if (e instanceof FormaError) {
      const error = makeBuildError(e.msg, e.line, e.col, displayPath(e.file, ctx.rootDir));
      return jsonResult({ ok: false, error }, true);
    }
    return errorResult(String(e?.message ?? e));
  }
}
