// Zero-dependency 4-view PNG preview renderer (3D iso, Front, Right, Top) for the Forma CLI.
// Uses a fast software Z-buffer triangle rasterizer and Node's built-in zlib for PNG encoding.

import { Poly, Vec3 } from '../../core/src/index.js';

const DEFAULT_RGB: [number, number, number] = [0xb8, 0xc4, 0xd6];
const BG_RGB: [number, number, number] = [0xf7, 0xf9, 0xfc];
const GRID_RGB: [number, number, number] = [0xd6, 0xdc, 0xe6];
const LABEL_RGB: [number, number, number] = [0x4a, 0x55, 0x68];

// Tiny 5x7 bitmap font for panel labels (3, D, F, R, O, N, T, I, G, H, P)
const FONT5X7: Record<string, string[]> = {
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
};

function parseHexRgb(hex: string | null): [number, number, number] {
  if (!hex) return DEFAULT_RGB;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : DEFAULT_RGB;
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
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

function makeView(label: string, eyeDir: Vec3, upHint: Vec3): ViewSpec {
  const w = norm3(eyeDir);
  const u = norm3(cross3(upHint, w));
  const v = cross3(w, u);
  return { label, u, v, w };
}

const VIEWS: ViewSpec[] = [
  makeView('3D', [0.65, -0.75, 0.52], [0, 0, 1]),
  makeView('FRONT', [0, -1, 0], [0, 0, 1]),
  makeView('RIGHT', [1, 0, 0], [0, 0, 1]),
  makeView('TOP', [0, 0, 1], [0, 1, 0]),
];

// Camera-space light directions (in u, v, w coordinates)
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

function drawLabel(buf: Uint8Array, imgW: number, ox: number, oy: number, text: string): void {
  const scale = 2;
  let cx = ox + 14;
  const cy = oy + 12;
  for (const ch of text) {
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
            const idx = (py * imgW + px) * 3;
            buf[idx] = LABEL_RGB[0];
            buf[idx + 1] = LABEL_RGB[1];
            buf[idx + 2] = LABEL_RGB[2];
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

function renderPanel(
  buf: Uint8Array, imgW: number,
  ox: number, oy: number, pw: number, ph: number,
  tris: Tri[], view: ViewSpec,
): void {
  const { u, v, w } = view;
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
  const scale = Math.min((pw * (1 - 2 * pad)) / spanU, (ph * (1 - 2 * pad)) / spanV);
  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;
  const cx = pw / 2;
  const cy = ph / 2;

  const zbuf = new Float32Array(pw * ph);
  zbuf.fill(-Infinity);

  for (const t of tris) {
    // Camera-space normal for shading
    const nu = dot3(t.n, u), nv = dot3(t.n, v), nw = dot3(t.n, w);
    // Back-face cull triangles facing strictly away from the camera
    if (nw < -1e-6) continue;
    const shade = Math.min(1.0,
      0.30
      + 0.55 * Math.max(0, nu * LIGHT1[0] + nv * LIGHT1[1] + nw * LIGHT1[2])
      + 0.22 * Math.max(0, nu * LIGHT2[0] + nv * LIGHT2[1] + nw * LIGHT2[2]));
    const r = Math.min(255, Math.round(t.rgb[0] * shade));
    const g = Math.min(255, Math.round(t.rgb[1] * shade));
    const b = Math.min(255, Math.round(t.rgb[2] * shade));

    const ax = cx + (dot3(t.a, u) - midU) * scale;
    const ay = cy - (dot3(t.a, v) - midV) * scale;
    const az = dot3(t.a, w);
    const bx = cx + (dot3(t.b, u) - midU) * scale;
    const by = cy - (dot3(t.b, v) - midV) * scale;
    const bz = dot3(t.b, w);
    const cx0 = cx + (dot3(t.c, u) - midU) * scale;
    const cy0 = cy - (dot3(t.c, v) - midV) * scale;
    const cz = dot3(t.c, w);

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

  drawLabel(buf, imgW, ox, oy, view.label);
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

/** Render a 4-view (3D, Front, Right, Top) PNG preview of `polys`. */
export function renderPreviewPng(polys: Poly[], width = 1200, height = 900): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    rgb[i * 3] = BG_RGB[0];
    rgb[i * 3 + 1] = BG_RGB[1];
    rgb[i * 3 + 2] = BG_RGB[2];
  }

  const tris = extractTris(polys);
  const pw = Math.floor(width / 2);
  const ph = Math.floor(height / 2);
  renderPanel(rgb, width, 0, 0, pw, ph, tris, VIEWS[0]);
  renderPanel(rgb, width, pw, 0, width - pw, ph, tris, VIEWS[1]);
  renderPanel(rgb, width, 0, ph, pw, height - ph, tris, VIEWS[2]);
  renderPanel(rgb, width, pw, ph, width - pw, height - ph, tris, VIEWS[3]);

  // Clean divider lines between the 4 panels
  for (let x = 0; x < width; x++) {
    const idx = (ph * width + x) * 3;
    rgb[idx] = GRID_RGB[0]; rgb[idx + 1] = GRID_RGB[1]; rgb[idx + 2] = GRID_RGB[2];
  }
  for (let y = 0; y < height; y++) {
    const idx = (y * width + pw) * 3;
    rgb[idx] = GRID_RGB[0]; rgb[idx + 1] = GRID_RGB[1]; rgb[idx + 2] = GRID_RGB[2];
  }

  return encodePngRgb(rgb, width, height);
}
