// Zero-dependency PNG preview renderer for the Forma CLI and MCP server.
// Supports 4-view and single-view presets (iso, iso_back, front, back, left, right, top, bottom),
// custom camera position/target/fov/projection, Z-buffered XY grid with configurable step, and RGB axes.

import { bboxOf, Poly, Vec3 } from '../../core/src/index.js';

export type PreviewPreset =
  | '4view' | 'iso' | 'iso_back'
  | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

export const PREVIEW_PRESETS: readonly PreviewPreset[] = [
  '4view', 'iso', 'iso_back', 'front', 'back', 'left', 'right', 'top', 'bottom',
];

export interface PreviewOptions {
  /** View preset (default: '4view'). Ignored when custom `camera` position is provided. */
  view?: PreviewPreset;
  /** Custom camera position [x, y, z] in mm (overrides `view` preset). */
  camera?: Vec3;
  /** Custom look-at target [x, y, z] in mm (default: model bounding-box center). */
  target?: Vec3;
  /** Up vector hint (default: [0, 0, 1], auto-switches to [0, 1, 0] for pure Z-axis views). */
  up?: Vec3;
  /** Projection mode: 'ortho' (default for presets) or 'perspective' (default when custom `camera` is given). */
  projection?: 'ortho' | 'perspective';
  /** Vertical field of view in degrees for perspective projection (default: 40). */
  fov?: number;
  /** Zoom multiplier (> 1 zooms in, < 1 zooms out; default: 1). */
  zoom?: number;
  /** Show XY build-plate grid at z = min(0, bbox.min.z) (default: false). */
  grid?: boolean;
  /** Grid spacing in mm (default: auto 5 / 10 / 20 / 50 mm based on model size). */
  gridStep?: number;
  /** Show RGB X/Y/Z coordinate axes at origin (default: false). */
  axes?: boolean;
  /** Show corner view label like '3D', 'TOP', 'LEFT' (default: true). */
  labels?: boolean;
  /** Background hex colour (default: '#f7f9fc'). */
  background?: string;
}

const DEFAULT_RGB: [number, number, number] = [0xb8, 0xc4, 0xd6];
const BG_RGB: [number, number, number] = [0xf7, 0xf9, 0xfc];
const DIVIDER_RGB: [number, number, number] = [0xd6, 0xdc, 0xe6];
const GRID_MINOR_RGB: [number, number, number] = [0xdd, 0xe3, 0xec];
const GRID_MAJOR_RGB: [number, number, number] = [0xbd, 0xc6, 0xd4];
const LABEL_RGB: [number, number, number] = [0x4a, 0x55, 0x68];

const FONT5X7: Record<string, string[]> = {
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
};

function parseHexRgb(hex: string | null | undefined, fallback = DEFAULT_RGB): [number, number, number] {
  if (!hex) return fallback;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : fallback;
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

interface ViewSpec {
  label: string;
  /** Orthonormal camera basis: right (u), up (v), toward-viewer (w). */
  u: Vec3;
  v: Vec3;
  w: Vec3;
}

function makeView(label: string, eyeDir: Vec3, upHint?: Vec3): ViewSpec {
  const w = norm3(eyeDir);
  const up = upHint ?? (Math.abs(w[2]) > 0.99 ? [0, w[2] > 0 ? 1 : -1, 0] : [0, 0, 1]);
  const u = norm3(cross3(up, w));
  const v = cross3(w, u);
  return { label, u, v, w };
}

const PRESET_VIEWS: Record<Exclude<PreviewPreset, '4view'>, ViewSpec> = {
  iso: makeView('3D', [0.65, -0.75, 0.52], [0, 0, 1]),
  iso_back: makeView('3D BACK', [-0.65, 0.75, 0.52], [0, 0, 1]),
  front: makeView('FRONT', [0, -1, 0], [0, 0, 1]),
  back: makeView('BACK', [0, 1, 0], [0, 0, 1]),
  right: makeView('RIGHT', [1, 0, 0], [0, 0, 1]),
  left: makeView('LEFT', [-1, 0, 0], [0, 0, 1]),
  top: makeView('TOP', [0, 0, 1], [0, 1, 0]),
  bottom: makeView('BOTTOM', [0, 0, -1], [0, -1, 0]),
};

const FOUR_VIEWS: ViewSpec[] = [PRESET_VIEWS.iso, PRESET_VIEWS.front, PRESET_VIEWS.right, PRESET_VIEWS.top];

const LIGHT1 = norm3([0.35, 0.55, 0.75]);
const LIGHT2 = norm3([-0.55, -0.25, 0.50]);

interface Tri {
  a: Vec3; b: Vec3; c: Vec3;
  n: Vec3;
  rgb: [number, number, number];
}

function extractTris(polys: Poly[]): Tri[] {
  const out: Tri[] = [];
  const colorCache = new Map<string, [number, number, number]>();
  for (const p of polys) {
    const v = p.v;
    const ck = p.c ?? '';
    let rgb = colorCache.get(ck);
    if (!rgb) { rgb = parseHexRgb(p.c); colorCache.set(ck, rgb); }
    for (let i = 1; i < v.length - 1; i++) {
      out.push({ a: v[0], b: v[i], c: v[i + 1], n: p.n, rgb });
    }
  }
  return out;
}

function drawLabel(buf: Uint8Array, imgW: number, imgH: number, ox: number, oy: number, text: string, bg: [number, number, number]): void {
  const lum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
  const colRgb: [number, number, number] = lum < 128 ? [0xd0, 0xd8, 0xe4] : LABEL_RGB;
  const scale = 2;
  let cx = ox + 14;
  const cy = oy + 12;
  for (const ch of text.toUpperCase()) {
    const glyph = FONT5X7[ch];
    if (!glyph) { cx += 4 * scale; continue; }
    for (let row = 0; row < 7; row++) {
      const line = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (line[col] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = cx + col * scale + dx;
            const py = cy + row * scale + dy;
            if (px < 0 || py < 0 || px >= imgW || py >= imgH) continue;
            const idx = (py * imgW + px) * 3;
            buf[idx] = colRgb[0];
            buf[idx + 1] = colRgb[1];
            buf[idx + 2] = colRgb[2];
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

interface Line3d {
  a: Vec3;
  b: Vec3;
  rgb: [number, number, number];
  thick?: boolean;
}

function buildOverlayLines(
  bb: [Vec3, Vec3],
  showGrid: boolean,
  gridStepOpt: number | undefined,
  showAxes: boolean,
  bg: [number, number, number],
): Line3d[] {
  const lines: Line3d[] = [];
  const dark = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2] < 128;
  const minorRgb: [number, number, number] = dark ? [0x36, 0x3b, 0x45] : GRID_MINOR_RGB;
  const majorRgb: [number, number, number] = dark ? [0x50, 0x58, 0x66] : GRID_MAJOR_RGB;
  const span = Math.max(bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], bb[1][2] - bb[0][2], 20);
  const autoStep = span > 400 ? 50 : span > 150 ? 20 : span > 40 ? 10 : 5;
  const step = gridStepOpt && gridStepOpt > 0 ? gridStepOpt : autoStep;
  const maxAbsXY = Math.max(Math.abs(bb[0][0]), Math.abs(bb[1][0]), Math.abs(bb[0][1]), Math.abs(bb[1][1]));
  const half = Math.max(step * 4, Math.ceil((span * 0.75 + maxAbsXY) / step) * step);
  const z = Math.min(0, bb[0][2]) - 0.02;

  if (showGrid) {
    const maxLines = 120;
    const effStep = (2 * half) / step > maxLines ? Math.ceil((2 * half) / maxLines) : step;
    for (let v = -half; v <= half + 1e-6; v += effStep) {
      const idx = Math.round(v / effStep);
      const rgb = idx === 0 || idx % 5 === 0 ? majorRgb : minorRgb;
      lines.push({ a: [v, -half, z], b: [v, half, z], rgb });
      lines.push({ a: [-half, v, z], b: [half, v, z], rgb });
    }
  }
  if (showAxes) {
    const axisLen = Math.max(15, Math.min(half, span * 0.65));
    const az = z + 0.03;
    lines.push({ a: [0, 0, az], b: [axisLen, 0, az], rgb: [0xd9, 0x48, 0x48], thick: true }); // X red
    lines.push({ a: [0, 0, az], b: [0, axisLen, az], rgb: [0x46, 0xb5, 0x56], thick: true }); // Y green
    lines.push({ a: [0, 0, z], b: [0, 0, z + axisLen], rgb: [0x4c, 0x7e, 0xe8], thick: true }); // Z blue
  }
  return lines;
}

function drawSegment2d(
  buf: Uint8Array, zbuf: Float32Array, imgW: number,
  ox: number, oy: number, pw: number, ph: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rgb: [number, number, number], thick = false,
): void {
  const dx = bx - ax, dy = by - ay;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)));
  if (steps <= 0 || steps > 20000) return;
  const offsets: [number, number][] = thick ? [[0, 0], [1, 0], [0, 1]] : [[0, 0]];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(ax + dx * t);
    const y = Math.round(ay + dy * t);
    const z = az + (bz - az) * t;
    for (const [ox2, oy2] of offsets) {
      const px = x + ox2, py = y + oy2;
      if (px < 0 || py < 0 || px >= pw || py >= ph) continue;
      const zi = py * pw + px;
      if (z > zbuf[zi]) {
        zbuf[zi] = z;
        const idx = ((oy + py) * imgW + ox + px) * 3;
        buf[idx] = rgb[0];
        buf[idx + 1] = rgb[1];
        buf[idx + 2] = rgb[2];
      }
    }
  }
}

function renderPanel(
  buf: Uint8Array, imgW: number, imgH: number,
  ox: number, oy: number, pw: number, ph: number,
  tris: Tri[], view: ViewSpec, bb: [Vec3, Vec3] | null,
  opts: PreviewOptions, bg: [number, number, number],
  overlayLines: Line3d[],
): void {
  const { u, v, w } = view;
  if (!bb) return;
  const center: Vec3 = opts.target ?? [
    (bb[0][0] + bb[1][0]) / 2,
    (bb[0][1] + bb[1][1]) / 2,
    (bb[0][2] + bb[1][2]) / 2,
  ];
  const zoom = Math.max(0.05, opts.zoom ?? 1);
  const cx = pw / 2;
  const cy = ph / 2;
  const isPersp = opts.projection === 'perspective' || (opts.projection === undefined && opts.camera !== undefined);

  let project: (p: Vec3) => [number, number, number] | null;
  let eyePos: Vec3 | null = null;

  if (isPersp) {
    const fovRad = (Math.max(10, Math.min(120, opts.fov ?? 40)) * Math.PI) / 180;
    const focal = (ph / 2) / Math.tan(fovRad / 2) * zoom;
    const radius = Math.max(Math.hypot(bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], bb[1][2] - bb[0][2]) / 2, 1);
    const autoDist = (radius / Math.sin(fovRad / 2)) * 1.15;
    eyePos = opts.camera ?? [
      center[0] + w[0] * autoDist,
      center[1] + w[1] * autoDist,
      center[2] + w[2] * autoDist,
    ];
    const near = 0.05;
    const eye = eyePos;
    project = (p: Vec3) => {
      const d = sub3(p, eye);
      const du = dot3(d, u);
      const dv = dot3(d, v);
      const zCam = -dot3(d, w);
      if (zCam <= near) return null;
      return [cx + (du / zCam) * focal, cy - (dv / zCam) * focal, -zCam];
    };
  } else {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const t of tris) {
      for (const p of [t.a, t.b, t.c]) {
        const pu = dot3(p, u), pv = dot3(p, v);
        if (pu < minU) minU = pu;
        if (pu > maxU) maxU = pu;
        if (pv < minV) minV = pv;
        if (pv > maxV) maxV = pv;
      }
    }
    if (!Number.isFinite(minU)) return;
    const spanU = Math.max(maxU - minU, 1e-4);
    const spanV = Math.max(maxV - minV, 1e-4);
    const pad = 0.14;
    const scale = Math.min((pw * (1 - 2 * pad)) / spanU, (ph * (1 - 2 * pad)) / spanV) * zoom;
    const midU = opts.target ? dot3(opts.target, u) : (minU + maxU) / 2;
    const midV = opts.target ? dot3(opts.target, v) : (minV + maxV) / 2;
    project = (p: Vec3) => [cx + (dot3(p, u) - midU) * scale, cy - (dot3(p, v) - midV) * scale, dot3(p, w)];
  }

  const zbuf = new Float32Array(pw * ph);
  zbuf.fill(-Infinity);

  // Rasterize triangles
  for (const t of tris) {
    const nu = dot3(t.n, u), nv = dot3(t.n, v), nw = dot3(t.n, w);
    if (isPersp && eyePos) {
      const toEye = sub3(eyePos, t.a);
      if (dot3(t.n, toEye) < -1e-6) continue;
    } else if (nw < -1e-6) {
      continue;
    }
    const shade = Math.min(1.0,
      0.30
      + 0.55 * Math.max(0, nu * LIGHT1[0] + nv * LIGHT1[1] + nw * LIGHT1[2])
      + 0.22 * Math.max(0, nu * LIGHT2[0] + nv * LIGHT2[1] + nw * LIGHT2[2]));
    const r = Math.min(255, Math.round(t.rgb[0] * shade));
    const g = Math.min(255, Math.round(t.rgb[1] * shade));
    const b = Math.min(255, Math.round(t.rgb[2] * shade));

    const pa = project(t.a), pb = project(t.b), pc = project(t.c);
    if (!pa || !pb || !pc) continue;
    const [ax, ay, az] = pa;
    const [bx, by, bz] = pb;
    const [cx0, cy0, cz] = pc;

    const area = (bx - ax) * (cy0 - ay) - (by - ay) * (cx0 - ax);
    if (Math.abs(area) < 1e-4) continue;
    const invArea = 1 / area;

    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx0)));
    const x1 = Math.min(pw - 1, Math.ceil(Math.max(ax, bx, cx0)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy0)));
    const y1 = Math.min(ph - 1, Math.ceil(Math.max(ay, by, cy0)));

    for (let py = y0; py <= y1; py++) {
      const sy = py + 0.5;
      const rowZ = py * pw;
      const rowImg = (oy + py) * imgW;
      for (let px = x0; px <= x1; px++) {
        const sx = px + 0.5;
        const w0 = ((bx - sx) * (cy0 - sy) - (by - sy) * (cx0 - sx)) * invArea;
        if (w0 < -1e-5) continue;
        const w1 = ((cx0 - sx) * (ay - sy) - (cy0 - sy) * (ax - sx)) * invArea;
        if (w1 < -1e-5) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-5) continue;
        const z = w0 * az + w1 * bz + w2 * cz;
        const zi = rowZ + px;
        if (z > zbuf[zi]) {
          zbuf[zi] = z;
          const idx = (rowImg + ox + px) * 3;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
        }
      }
    }
  }

  // Draw Z-buffered grid & axes overlays
  for (const ln of overlayLines) {
    const pa = project(ln.a);
    const pb = project(ln.b);
    if (!pa || !pb) continue;
    drawSegment2d(buf, zbuf, imgW, ox, oy, pw, ph, pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], ln.rgb, ln.thick);
  }

  if (opts.labels !== false && view.label) {
    drawLabel(buf, imgW, imgH, ox, oy, view.label, bg);
  }
}

// ---- PNG encoding (Node built-in zlib) --------------------------------------------------------

let CRC_TABLE: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodePngRgb(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const zlib: any = (globalThis as any).process.getBuiltinModule('zlib');
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  const idat = new Uint8Array(zlib.deflateSync(raw, { level: 6 }));
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/** Render a PNG preview of `polys` (default: 4-view 3D/Front/Right/Top; supports presets, custom camera, grid & axes). */
export function renderPreviewPng(polys: Poly[], width = 1200, height = 900, opts: PreviewOptions = {}): Uint8Array {
  const bg = parseHexRgb(opts.background, BG_RGB);
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    rgb[i * 3] = bg[0];
    rgb[i * 3 + 1] = bg[1];
    rgb[i * 3 + 2] = bg[2];
  }

  const tris = extractTris(polys);
  const bb = bboxOf(polys);
  const showGrid = Boolean(opts.grid || (opts.gridStep !== undefined && opts.gridStep > 0));
  const showAxes = Boolean(opts.axes);
  const overlayLines = bb && (showGrid || showAxes) ? buildOverlayLines(bb, showGrid, opts.gridStep, showAxes, bg) : [];

  const useCustomCam = opts.camera !== undefined;
  const viewKey: PreviewPreset = opts.view ?? '4view';

  if (!useCustomCam && viewKey === '4view') {
    const pw = Math.floor(width / 2);
    const ph = Math.floor(height / 2);
    renderPanel(rgb, width, height, 0, 0, pw, ph, tris, FOUR_VIEWS[0], bb, opts, bg, overlayLines);
    renderPanel(rgb, width, height, pw, 0, width - pw, ph, tris, FOUR_VIEWS[1], bb, opts, bg, overlayLines);
    renderPanel(rgb, width, height, 0, ph, pw, height - ph, tris, FOUR_VIEWS[2], bb, opts, bg, overlayLines);
    renderPanel(rgb, width, height, pw, ph, width - pw, height - ph, tris, FOUR_VIEWS[3], bb, opts, bg, overlayLines);

    for (let x = 0; x < width; x++) {
      const idx = (ph * width + x) * 3;
      rgb[idx] = DIVIDER_RGB[0]; rgb[idx + 1] = DIVIDER_RGB[1]; rgb[idx + 2] = DIVIDER_RGB[2];
    }
    for (let y = 0; y < height; y++) {
      const idx = (y * width + pw) * 3;
      rgb[idx] = DIVIDER_RGB[0]; rgb[idx + 1] = DIVIDER_RGB[1]; rgb[idx + 2] = DIVIDER_RGB[2];
    }
  } else {
    let singleView: ViewSpec;
    if (useCustomCam && bb) {
      const tgt: Vec3 = opts.target ?? [
        (bb[0][0] + bb[1][0]) / 2,
        (bb[0][1] + bb[1][1]) / 2,
        (bb[0][2] + bb[1][2]) / 2,
      ];
      singleView = makeView('CAMERA', sub3(opts.camera!, tgt), opts.up);
    } else {
      singleView = PRESET_VIEWS[viewKey === '4view' ? 'iso' : viewKey];
    }
    renderPanel(rgb, width, height, 0, 0, width, height, tris, singleView, bb, opts, bg, overlayLines);
  }

  return encodePngRgb(rgb, width, height);
}
