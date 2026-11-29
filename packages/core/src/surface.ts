// Surface heightmap builder & zero-dependency PNG/DAT decoder (reuses inflate.ts).
// Produces a guaranteed-watertight closed solid with flat base at z = 0.

import { FormaError, Pos } from './errors.js';
import { makePoly, Poly, Vec3 } from './geometry.js';
import { inflateRaw } from './inflate.js';

export const MAX_SURFACE_PNG_DIM = 4096;
export const MAX_SURFACE_PNG_PIXELS = 4096 * 4096;
export const MAX_SURFACE_GRID_CELLS = 1_000_000;
export const MAX_SURFACE_MESH_RES = 400;
export const MAX_SURFACE_MESH_CELLS = 160_000;

export interface HeightGrid {
  width: number;  // columns (X)
  height: number; // rows (Y)
  /** Normalized 0..1 (for PNG) or raw numeric heights (for DAT/CSV), row-major top-to-bottom. */
  data: Float32Array;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode an 8-bit or 16-bit non-interlaced PNG into a 0..1 grayscale HeightGrid. */
export function decodePngGray(bytes: Uint8Array, pos: Pos | null = null): HeightGrid {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) {
    throw new FormaError('Surface: not a valid PNG image', pos);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  const idats: Uint8Array[] = [];
  let p = 8;
  while (p + 8 <= bytes.length) {
    const len = dv.getUint32(p, false);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const bodyStart = p + 8;
    const bodyEnd = bodyStart + len;
    if (bodyEnd > bytes.length) break;
    if (type === 'IHDR') {
      width = dv.getUint32(bodyStart, false);
      height = dv.getUint32(bodyStart + 4, false);
      bitDepth = bytes[bodyStart + 8];
      colorType = bytes[bodyStart + 9];
      interlace = bytes[bodyStart + 12];
    } else if (type === 'PLTE') {
      palette = bytes.subarray(bodyStart, bodyEnd);
    } else if (type === 'IDAT') {
      idats.push(bytes.subarray(bodyStart, bodyEnd));
    } else if (type === 'IEND') {
      break;
    }
    p = bodyEnd + 4; // skip CRC
  }
  if (!width || !height) throw new FormaError('Surface: PNG is missing image header', pos);
  if (width < 2 || height < 2) {
    throw new FormaError(`Surface: PNG must be at least 2x2 pixels (got ${width}x${height})`, pos);
  }
  if (width > MAX_SURFACE_PNG_DIM || height > MAX_SURFACE_PNG_DIM || width * height > MAX_SURFACE_PNG_PIXELS) {
    throw new FormaError(`Surface: PNG resolution ${width}x${height} exceeds the ${MAX_SURFACE_PNG_DIM}px limit — resize the image first`, pos);
  }
  if (!idats.length) throw new FormaError('Surface: PNG is missing image data', pos);
  if (interlace !== 0) throw new FormaError('Surface: interlaced PNGs are not supported — re-save as non-interlaced PNG', pos);
  if (bitDepth !== 8 && bitDepth !== 16) throw new FormaError(`Surface: unsupported PNG bit depth ${bitDepth} (use 8-bit or 16-bit PNG)`, pos);

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new FormaError(`Surface: unsupported PNG color type ${colorType}`, pos);
  const bpp = channels * (bitDepth / 8);
  const stride = width * bpp;

  const totalLen = idats.reduce((s, c) => s + c.length, 0);
  const zlib = new Uint8Array(totalLen);
  let off = 0;
  for (const c of idats) { zlib.set(c, off); off += c.length; }
  if (zlib.length < 6) throw new FormaError('Surface: PNG compressed stream is truncated', pos);
  const hdrLen = (zlib[1] & 0x20) ? 6 : 2;
  let raw: Uint8Array;
  try {
    raw = inflateRaw(zlib.subarray(hdrLen), height * (stride + 1));
  } catch (e: any) {
    throw new FormaError(`Surface: failed to decompress PNG (${e?.message ?? e})`, pos);
  }

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[srcOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[prevOff + x] : 0;
      const c = x >= bpp && y > 0 ? recon[prevOff + x - bpp] : 0;
      let r = v;
      if (f === 1) r = (v + a) & 0xff;
      else if (f === 2) r = (v + b) & 0xff;
      else if (f === 3) r = (v + ((a + b) >> 1)) & 0xff;
      else if (f === 4) r = (v + paeth(a, b, c)) & 0xff;
      else if (f !== 0) throw new FormaError(`Surface: unknown PNG scanline filter ${f}`, pos);
      recon[dstOff + x] = r;
    }
  }

  const data = new Float32Array(width * height);
  const is16 = bitDepth === 16;
  const maxV = is16 ? 65535 : 255;
  const sample = (idx: number) => (is16 ? ((recon[idx] << 8) | recon[idx + 1]) / maxV : recon[idx] / maxV);
  const step = is16 ? 2 : 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * stride + x * bpp;
      let lum = 0;
      if (colorType === 0 || colorType === 4) {
        lum = sample(idx);
      } else if (colorType === 2 || colorType === 6) {
        lum = 0.299 * sample(idx) + 0.587 * sample(idx + step) + 0.114 * sample(idx + 2 * step);
      } else if (colorType === 3) {
        if (!palette) throw new FormaError('Surface: indexed PNG is missing PLTE palette', pos);
        const pi = recon[idx] * 3;
        lum = (0.299 * palette[pi] + 0.587 * palette[pi + 1] + 0.114 * palette[pi + 2]) / 255;
      }
      data[y * width + x] = lum;
    }
  }
  return { width, height, data };
}

/** Parse whitespace- or comma-separated numeric height grid (.dat / .csv / .txt). */
export function parseHeightText(text: string, pos: Pos | null = null): HeightGrid {
  const rows: number[][] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(#|\/\/).*$/, '').trim();
    if (!line) continue;
    const nums = line.split(/[\s,;]+/).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) {
      throw new FormaError(`Surface: non-numeric value in height file line '${line.slice(0, 40)}'`, pos);
    }
    rows.push(nums);
  }
  if (rows.length < 2 || rows[0].length < 2) {
    throw new FormaError('Surface: height file needs at least a 2x2 grid of numbers', pos);
  }
  const width = rows[0].length;
  const height = rows.length;
  if (width * height > MAX_SURFACE_GRID_CELLS) {
    throw new FormaError(`Surface: height grid ${width}x${height} exceeds the ${MAX_SURFACE_GRID_CELLS.toLocaleString('en')} cell limit`, pos);
  }
  const data = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    if (rows[r].length !== width) {
      throw new FormaError(`Surface: row ${r + 1} has ${rows[r].length} columns, expected ${width}`, pos);
    }
    for (let c = 0; c < width; c++) data[r * width + c] = rows[r][c];
  }
  return { width, height, data };
}

/** Downsample a HeightGrid so max(width, height) <= maxRes using bilinear sampling. */
export function downsampleGrid(grid: HeightGrid, maxRes: number): HeightGrid {
  const { width, height, data } = grid;
  if (Math.max(width, height) <= maxRes) return grid;
  const scale = maxRes / Math.max(width, height);
  const nw = Math.max(2, Math.round(width * scale));
  const nh = Math.max(2, Math.round(height * scale));
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const fy = (y / (nh - 1)) * (height - 1);
    const y0 = Math.floor(fy), y1 = Math.min(height - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = (x / (nw - 1)) * (width - 1);
      const x0 = Math.floor(fx), x1 = Math.min(width - 1, x0 + 1), tx = fx - x0;
      const v00 = data[y0 * width + x0], v10 = data[y0 * width + x1];
      const v01 = data[y1 * width + x0], v11 = data[y1 * width + x1];
      out[y * nw + x] = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
    }
  }
  return { width: nw, height: nh, data: out };
}

/** Build a closed, watertight heightmap solid with flat base at z = 0. */
export function buildSurfaceMesh(
  cols: number,
  rows: number,
  zAt: (c: number, r: number) => number,
  width: number,
  depth: number,
  center: boolean,
): Poly[] {
  const x0 = center ? -width / 2 : 0;
  const y0 = center ? -depth / 2 : 0;
  const xs = new Float64Array(cols);
  const ys = new Float64Array(rows);
  for (let c = 0; c < cols; c++) xs[c] = x0 + (c / (cols - 1)) * width;
  for (let r = 0; r < rows; r++) ys[r] = y0 + (r / (rows - 1)) * depth;

  const top: Vec3[] = new Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = Math.max(0.05, zAt(c, r));
      top[r * cols + c] = [xs[c], ys[r], z];
    }
  }
  const T = (c: number, r: number): Vec3 => top[r * cols + c];
  const B = (c: number, r: number): Vec3 => [xs[c], ys[r], 0];

  const out: Poly[] = [];
  const push = (a: Vec3, b: Vec3, c: Vec3) => {
    const p = makePoly([a, b, c]);
    if (p) out.push(p);
  };

  // Top surface (+Z)
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = T(c, r), b = T(c + 1, r), d = T(c + 1, r + 1), e = T(c, r + 1);
      push(a, b, d);
      push(a, d, e);
    }
  }

  // Front wall (r = 0, -Y) & Back wall (r = rows - 1, +Y)
  for (let c = 0; c < cols - 1; c++) {
    push(B(c, 0), B(c + 1, 0), T(c + 1, 0));
    push(B(c, 0), T(c + 1, 0), T(c, 0));

    const rm = rows - 1;
    push(B(c, rm), T(c + 1, rm), B(c + 1, rm));
    push(B(c, rm), T(c, rm), T(c + 1, rm));
  }

  // Left wall (c = 0, -X) & Right wall (c = cols - 1, +X)
  for (let r = 0; r < rows - 1; r++) {
    push(B(0, r), T(0, r + 1), B(0, r + 1));
    push(B(0, r), T(0, r), T(0, r + 1));

    const cm = cols - 1;
    push(B(cm, r), B(cm, r + 1), T(cm, r + 1));
    push(B(cm, r), T(cm, r + 1), T(cm, r));
  }

  // Flat bottom fan at z = 0 (-Z) sharing all perimeter vertices (zero T-junctions)
  const bc: Vec3 = [x0 + width / 2, y0 + depth / 2, 0];
  for (let c = 0; c < cols - 1; c++) {
    push(bc, B(c + 1, 0), B(c, 0));
    push(bc, B(c, rows - 1), B(c + 1, rows - 1));
  }
  for (let r = 0; r < rows - 1; r++) {
    push(bc, B(0, r), B(0, r + 1));
    push(bc, B(cols - 1, r + 1), B(cols - 1, r));
  }
  return out;
}
