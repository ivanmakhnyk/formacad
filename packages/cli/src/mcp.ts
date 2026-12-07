// Zero-dependency Forma MCP server (Model Context Protocol over stdio JSON-RPC 2.0).
// Invoked via `forma mcp [--root DIR]` or `npx -y formacad mcp`.

import {
  build, convertScad, dxfBytes, FormaError, getStdSource, glbBytes, gltfBytes,
  Host, listStdModules, MemoryHost, pdfBytes, Poly, QualityName,
  sampleAnimatedFrame, stlBytes, svgBytes, threeMfBytes, Vec3, VERSION,
} from '../../core/src/index.js';
import { PREVIEW_PRESETS, PreviewOptions, PreviewPreset, renderPreviewPng } from './preview.js';

const proc: any = (globalThis as any).process;
const fs: any = proc.getBuiltinModule('fs');
const nodePath: any = proc.getBuiltinModule('path');
const zlib: any = proc.getBuiltinModule('zlib');

const PLAYGROUND_URL = 'https://ivanmakhnyk.github.io/formacad/play.html';
const toSlash = (p: string) => p.replace(/\\/g, '/');

const OVERVIEW_REF = `# Forma CAD — Quick Reference for AI Assistants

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

const TOOLS = [
  {
    name: 'forma_check',
    description: 'Build and validate a Forma (.forma) model from source text or a file path. Returns exact mm dimensions, bounding box, volume, triangle count, watertightness, params, layers, and line/column errors with fix hints.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Inline .forma source code (provide either source or file).' },
        file: { type: 'string', description: 'Path to a .forma file on disk (provide either source or file).' },
        defines: { type: 'object', additionalProperties: { type: 'string' }, description: 'Param overrides like { "height": "120mm" }.' },
        quality: { type: 'string', enum: ['draft', 'normal', 'fine'], description: 'Curve smoothness (default: normal).' },
        layer: { type: 'string', description: 'Build only a specific named layer (e.g. "Lid").' },
        allow2d: { type: 'boolean', description: 'Allow flat 2D shapes without extrusion (default: false).' },
      },
    },
  },
  {
    name: 'forma_preview',
    description: 'Build a Forma model and render a PNG preview image plus JSON metrics. Supports 4-view or single-view presets (iso, iso_back, front, back, left, right, top, bottom), custom camera position/target/projection/fov/zoom, XY grid with custom step, and RGB X/Y/Z axes.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Inline .forma source code (provide either source or file).' },
        file: { type: 'string', description: 'Path to a .forma file on disk (provide either source or file).' },
        defines: { type: 'object', additionalProperties: { type: 'string' }, description: 'Param overrides like { "lidLift": "20mm" }.' },
        quality: { type: 'string', enum: ['draft', 'normal', 'fine'], description: 'Curve smoothness (default: draft for fast visual iteration).' },
        layer: { type: 'string', description: 'Render only a specific named layer.' },
        width: { type: 'integer', minimum: 64, maximum: 2400, description: 'Image width in pixels (default: 800).' },
        height: { type: 'integer', minimum: 64, maximum: 2400, description: 'Image height in pixels (default: 600).' },
        view: {
          type: 'string',
          enum: [...PREVIEW_PRESETS],
          description: 'View preset (default: "4view"). Ignored if custom camera position is given.',
        },
        camera: {
          type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3,
          description: 'Custom camera eye position [x, y, z] in mm (switches to single-view perspective unless projection: "ortho").',
        },
        target: {
          type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3,
          description: 'Look-at target [x, y, z] in mm (default: model bounding-box center).',
        },
        up: {
          type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3,
          description: 'Camera up vector hint (default: [0, 0, 1]).',
        },
        projection: { type: 'string', enum: ['ortho', 'perspective'], description: 'Camera projection mode.' },
        fov: { type: 'number', minimum: 10, maximum: 120, description: 'Vertical field of view in degrees for perspective mode (default: 40).' },
        zoom: { type: 'number', minimum: 0.1, maximum: 20, description: 'Zoom multiplier (>1 zooms in, <1 zooms out; default: 1).' },
        grid: { type: 'boolean', description: 'Draw XY build-plate grid (default: false).' },
        grid_step: { type: 'number', minimum: 0.5, description: 'Grid line spacing in mm (enables grid automatically).' },
        axes: { type: 'boolean', description: 'Draw RGB X/Y/Z coordinate axes at origin (default: false).' },
        labels: { type: 'boolean', description: 'Draw corner view labels like 3D/TOP/LEFT (default: true).' },
        background: { type: 'string', description: 'Background hex colour like "#f7f9fc" or "#181b20".' },
        output_path: { type: 'string', description: 'Optional file path to also save the rendered PNG on disk.' },
      },
    },
  },
  {
    name: 'forma_export',
    description: 'Build and export a Forma model to disk as STL, 3MF (with colours), GLB/glTF, 2D SVG/DXF/1:1 PDF, per-layer batch files, or numbered animation PNG frames.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Inline .forma source code (provide either source or file).' },
        file: { type: 'string', description: 'Path to a .forma file on disk (provide either source or file).' },
        output_path: { type: 'string', description: 'Output file path ending in .stl, .3mf, .glb, .gltf, .svg, .dxf, or .pdf.' },
        export_layers_dir: { type: 'string', description: 'Export every exportable layer into this directory.' },
        animate_dir: { type: 'string', description: 'Render animated .animate() params as numbered PNG frames into this directory.' },
        frames: { type: 'integer', minimum: 2, maximum: 600, description: 'Frame count override for animate_dir.' },
        defines: { type: 'object', additionalProperties: { type: 'string' }, description: 'Param overrides.' },
        quality: { type: 'string', enum: ['draft', 'normal', 'fine'], description: 'Curve smoothness (default: normal).' },
        layer: { type: 'string', description: 'Export only a specific named layer.' },
      },
    },
  },
  {
    name: 'forma_share_link',
    description: 'Encode Forma source code (or a multi-file project) into a live Forma Playground URL with interactive 3D preview and parameter sliders.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Single-file .forma source code.' },
        main: { type: 'string', description: 'Main filename (default: "main.forma").' },
        files: { type: 'object', additionalProperties: { type: 'string' }, description: 'Multi-file project map { "main.forma": "...", "parts.forma": "..." }.' },
      },
    },
  },
  {
    name: 'forma_convert_scad',
    description: 'Convert OpenSCAD (.scad) code or a file into editable Forma (.forma) code.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Inline OpenSCAD .scad source code.' },
        file: { type: 'string', description: 'Path to a .scad file on disk.' },
        units: { type: 'string', enum: ['mm', 'cm', 'inch'], description: 'OpenSCAD model units (default: mm).' },
        segments: { type: 'string', enum: ['keep', 'quality'], description: 'Keep $fn segments or map to Forma quality (default: keep).' },
      },
    },
  },
  {
    name: 'forma_reference',
    description: 'Look up Forma language rules or any of the 20 built-in std/*.forma standard libraries (fasteners, joints, enclosures, electronics, mechanics, threads, gridfinity, patterns, dfm, extrusions, profiles, robotics, optics, fluidics, springs, jig_fixtures, rigging, cable_management, honeycomb_wall, audio).',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Topic: "overview", "std" (list all libraries), or a library name like "fasteners", "dfm", "extrusions", "profiles", "robotics", "optics", "fluidics", "springs", "jig_fixtures", "rigging", "cable_management", "honeycomb_wall", "audio".',
        },
      },
      required: ['topic'],
    },
  },
];

function makeDiskHost(): Host {
  return {
    readBytes: (p) => new Uint8Array(fs.readFileSync(p)),
    isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
    cwd: () => toSlash(proc.cwd()),
  };
}

function resolveSafePath(p: string, rootDir: string | null): string {
  const abs = nodePath.resolve(p);
  if (rootDir) {
    const rel = nodePath.relative(rootDir, abs);
    if (rel.startsWith('..') || nodePath.isAbsolute(rel)) {
      throw new FormaError(`path '${p}' is outside the allowed MCP workspace root (${rootDir})`);
    }
  }
  return abs;
}

function buildFromArgs(args: Record<string, any>, rootDir: string | null, defaultQuality: QualityName, allow2d: boolean) {
  const quality = (args.quality ?? defaultQuality) as QualityName;
  const defines = (args.defines && typeof args.defines === 'object') ? args.defines as Record<string, string> : undefined;
  const layer = typeof args.layer === 'string' ? args.layer : null;
  if (typeof args.source === 'string') {
    const host = new MemoryHost({ '/main.forma': args.source }, '/');
    return build({ host, file: '/main.forma', source: args.source, defines, quality, allow2d, layer });
  }
  if (typeof args.file === 'string') {
    const abs = resolveSafePath(args.file, rootDir);
    const disk = makeDiskHost();
    if (!disk.isFile(abs)) throw new FormaError(`file not found: '${args.file}'`);
    return build({ host: disk, file: toSlash(abs), defines, quality, allow2d, layer });
  }
  throw new FormaError('provide either "source" (inline .forma code) or "file" (path to a .forma file)');
}

function parseVec3(val: any, name: string): Vec3 | undefined {
  if (val === undefined || val === null) return undefined;
  if (!Array.isArray(val) || val.length !== 3 || !val.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new FormaError(`${name} must be a 3-number array [x, y, z]`);
  }
  return [val[0], val[1], val[2]];
}

function previewOptsFromArgs(args: Record<string, any>): PreviewOptions {
  const opts: PreviewOptions = {};
  if (typeof args.view === 'string') {
    if (!(PREVIEW_PRESETS as readonly string[]).includes(args.view)) {
      throw new FormaError(`invalid view '${args.view}' (choose from ${PREVIEW_PRESETS.join(', ')})`);
    }
    opts.view = args.view as PreviewPreset;
  }
  const cam = parseVec3(args.camera, 'camera');
  if (cam) opts.camera = cam;
  const tgt = parseVec3(args.target, 'target');
  if (tgt) opts.target = tgt;
  const up = parseVec3(args.up, 'up');
  if (up) opts.up = up;
  if (args.projection === 'ortho' || args.projection === 'perspective') opts.projection = args.projection;
  if (typeof args.fov === 'number' && Number.isFinite(args.fov)) opts.fov = args.fov;
  if (typeof args.zoom === 'number' && Number.isFinite(args.zoom)) opts.zoom = args.zoom;
  if (typeof args.grid === 'boolean') opts.grid = args.grid;
  if (typeof args.grid_step === 'number' && args.grid_step > 0) opts.gridStep = args.grid_step;
  if (typeof args.axes === 'boolean') opts.axes = args.axes;
  if (typeof args.labels === 'boolean') opts.labels = args.labels;
  if (typeof args.background === 'string') opts.background = args.background;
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

function handleToolCall(name: string, args: Record<string, any>, rootDir: string | null): { content: any[]; isError?: boolean } {
  try {
    if (name === 'forma_check') {
      const res = buildFromArgs(args, rootDir, 'normal', Boolean(args.allow2d));
      return {
        content: [{ type: 'text', text: JSON.stringify(res.report, null, 2) }],
        isError: !res.report.ok,
      };
    }

    if (name === 'forma_preview') {
      const res = buildFromArgs(args, rootDir, 'draft', false);
      if (!res.report.ok || !res.polys) {
        return { content: [{ type: 'text', text: JSON.stringify(res.report, null, 2) }], isError: true };
      }
      const w = Math.max(64, Math.min(2400, Math.round(Number(args.width ?? 800))));
      const h = Math.max(64, Math.min(2400, Math.round(Number(args.height ?? 600))));
      const pOpts = previewOptsFromArgs(args);
      const png = renderPreviewPng(res.polys, w, h, pOpts);
      let savedPath: string | null = null;
      if (typeof args.output_path === 'string') {
        savedPath = resolveSafePath(args.output_path, rootDir);
        const dir = nodePath.dirname(savedPath);
        if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(savedPath, png);
      }
      const b64 = (globalThis as any).Buffer.from(png).toString('base64');
      const summary = { ...res.report, preview_size: `${w}x${h}`, ...(savedPath ? { saved_preview: savedPath } : {}) };
      return {
        content: [
          { type: 'image', data: b64, mimeType: 'image/png' },
          { type: 'text', text: JSON.stringify(summary, null, 2) },
        ],
      };
    }

    if (name === 'forma_export') {
      const outPath = typeof args.output_path === 'string' ? resolveSafePath(args.output_path, rootDir) : null;
      const layersDir = typeof args.export_layers_dir === 'string' ? resolveSafePath(args.export_layers_dir, rootDir) : null;
      const animDir = typeof args.animate_dir === 'string' ? resolveSafePath(args.animate_dir, rootDir) : null;
      if (!outPath && !layersDir && !animDir) {
        throw new FormaError('provide output_path, export_layers_dir, or animate_dir');
      }
      const lower = (outPath ?? '').toLowerCase();
      const allow2d = lower.endsWith('.svg') || lower.endsWith('.dxf') || lower.endsWith('.pdf');
      const res = buildFromArgs(args, rootDir, 'normal', allow2d);
      if (!res.report.ok || !res.polys) {
        return { content: [{ type: 'text', text: JSON.stringify(res.report, null, 2) }], isError: true };
      }
      const written: string[] = [];
      if (outPath) {
        writeModelFile(outPath, res.polys, Boolean(res.is2d));
        written.push(outPath);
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
          const fres = buildFromArgs({ ...args, defines: frameDefines }, rootDir, 'normal', false);
          if (!fres.report.ok || !fres.polys) throw new FormaError(`frame ${i}: ${fres.report.error?.message ?? 'failed'}`);
          const fp = nodePath.join(animDir, `frame_${String(i).padStart(pad, '0')}.png`);
          fs.writeFileSync(fp, renderPreviewPng(fres.polys, 800, 600));
          written.push(fp);
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify({ ...res.report, written }, null, 2) }] };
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
      return { content: [{ type: 'text', text: JSON.stringify({ url, main, files: Object.keys(files) }, null, 2) }] };
    }

    if (name === 'forma_convert_scad') {
      let mainName = 'model.scad';
      const files: Record<string, string> = {};
      if (typeof args.source === 'string') {
        files[mainName] = args.source;
      } else if (typeof args.file === 'string') {
        const abs = resolveSafePath(args.file, rootDir);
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
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        isError: !res.ok,
      };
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
      return {
        content: [{ type: 'text', text: `Unknown topic '${args.topic}'. Available: overview, std, ${mods.map((m) => m.replace(/\.forma$/, '')).join(', ')}` }],
        isError: true,
      };
    }

    return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
  } catch (e: any) {
    const msg = e instanceof FormaError ? e.msg : String(e?.message ?? e);
    return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }], isError: true };
  }
}

export function runMcpServer(rootDir: string | null = null): void {
  const resolvedRoot = rootDir ? nodePath.resolve(rootDir) : null;
  const send = (obj: Record<string, unknown>) => {
    proc.stdout.write(JSON.stringify(obj) + '\n');
  };

  const handleRequest = (req: any) => {
    if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return;
    const id = req.id;
    const isNotification = id === undefined || id === null;
    try {
      if (req.method === 'initialize') {
        const clientVer = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2024-11-05';
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: clientVer,
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: 'formacad', version: VERSION },
          },
        });
        return;
      }
      if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') return;
      if (req.method === 'ping') {
        if (!isNotification) send({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (req.method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }
      if (req.method === 'tools/call') {
        const res = handleToolCall(String(req.params?.name ?? ''), req.params?.arguments ?? {}, resolvedRoot);
        send({ jsonrpc: '2.0', id, result: res });
        return;
      }
      if (req.method === 'resources/list') {
        const mods = listStdModules();
        const resources = [
          { uri: 'forma://reference/overview', name: 'Forma Language Overview', mimeType: 'text/markdown' },
          ...mods.map((m) => ({ uri: `forma://std/${m}`, name: `std/${m}`, mimeType: 'text/plain' })),
        ];
        send({ jsonrpc: '2.0', id, result: { resources } });
        return;
      }
      if (req.method === 'resources/read') {
        const uri = String(req.params?.uri ?? '');
        if (uri === 'forma://reference/overview') {
          send({ jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/markdown', text: OVERVIEW_REF }] } });
          return;
        }
        if (uri.startsWith('forma://std/')) {
          const rel = uri.slice('forma://std/'.length);
          const text = getStdSource(rel);
          if (text) {
            send({ jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/plain', text }] } });
            return;
          }
        }
        send({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } });
        return;
      }
      if (!isNotification) {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } });
      }
    } catch (e: any) {
      if (!isNotification) {
        send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(e?.message ?? e) } });
      }
    }
  };

  let buffer = '';
  proc.stdin.setEncoding('utf8');
  proc.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        handleRequest(JSON.parse(line));
      } catch (e: any) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${e?.message ?? e}` } });
      }
    }
  });
}
