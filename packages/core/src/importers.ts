// Readers for STL, OBJ (+MTL), SVG and 3MF. Ported from the Python reference engine.

import { FormaError, Pos } from './errors.js';
import { fan, makePoly, Poly, pyRound, quality, segmentsFor, Vec2, Vec3 } from './geometry.js';
import { basename, dirname, Host, join } from './host.js';
import { attrLocal, iterElements, parseXml, XmlElement, XmlError } from './xml.js';
import { ZipReader } from './inflate.js';
import { suggest } from './difflib.js';

function readBytes(host: Host, path: string, pos: Pos): Uint8Array {
  try {
    return host.readBytes(path);
  } catch (e: any) {
    throw new FormaError(`can't read '${path}': ${e?.message ?? e}`, pos);
  }
}

const decodeUtf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);

/** Python's float(): strict, so '' and '1.2.3' are errors. */
export function pyFloat(s: string | undefined | null): number {
  if (s === undefined || s === null) throw new TypeError('missing number');
  const t = s.trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return parseFloat(t);
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  throw new RangeError(`could not convert string to float: '${s}'`);
}

function pyInt(s: string | undefined | null): number {
  if (s === undefined || s === null) throw new TypeError('missing number');
  const t = s.trim();
  if (!/^[+-]?\d+$/.test(t)) throw new RangeError(`invalid literal for int(): '${s}'`);
  return parseInt(t, 10);
}

const keep = (list: (Poly | null)[]) => list.filter((p): p is Poly => p !== null);

// ---- STL ------------------------------------------------------------------------------

export function readStl(host: Host, path: string, pos: Pos): Poly[] {
  const data = readBytes(host, path, pos);
  const name = basename(path);
  let tris: Vec3[][] = [];
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length >= 84 && 84 + 50 * dv.getUint32(80, true) === data.length) {
    const n = dv.getUint32(80, true);
    for (let i = 0; i < n; i++) {
      const o = 84 + 50 * i;
      const f = (k: number) => dv.getFloat32(o + 4 * k, true);
      tris.push([[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]]);
    }
  } else {
    const words = decodeUtf8(data).split(/\s+/).filter(Boolean);
    const verts: Vec3[] = [];
    words.forEach((w, i) => {
      if (w === 'vertex') {
        try {
          verts.push(words.slice(i + 1, i + 4).map(pyFloat) as Vec3);
        } catch {
          throw new FormaError(`'${name}' is not a valid STL file`, pos);
        }
      }
    });
    if (!verts.length || verts.length % 3) throw new FormaError(`'${name}' is not a valid STL file`, pos);
    for (let i = 0; i < verts.length; i += 3) tris.push(verts.slice(i, i + 3));
  }
  const out = keep(tris.map((t) => makePoly(t)));
  if (!out.length) throw new FormaError(`'${name}' has no triangles`, pos);
  return out;
}

// ---- OBJ ------------------------------------------------------------------------------

function readMtl(host: Host, path: string): Map<string, string> {
  const colors = new Map<string, string>();
  let text: string;
  try {
    text = decodeUtf8(host.readBytes(path));
  } catch {
    return colors;
  }
  let name: string | null = null;
  for (const line of text.split('\n')) {
    const parts = line.split('#', 1)[0].split(/\s+/).filter(Boolean);
    if (!parts.length) continue;
    if (parts[0] === 'newmtl') {
      name = parts.slice(1).join(' ');
    } else if (parts[0] === 'Kd' && name !== null && parts.length >= 4) {
      try {
        const [r, g, b] = parts.slice(1, 4).map((x) => Math.min(1, Math.max(0, pyFloat(x))));
        const hex = (x: number) => pyRound(x * 255).toString(16).padStart(2, '0');
        colors.set(name, '#' + hex(r) + hex(g) + hex(b));
      } catch {
        // ignore a broken colour, like the Python engine
      }
    }
  }
  return colors;
}

export function readObj(host: Host, path: string, pos: Pos): Poly[] {
  const name = basename(path);
  const lines = decodeUtf8(readBytes(host, path, pos)).split('\n');
  const verts: Vec3[] = [];
  const out: Poly[] = [];
  const mtl = new Map<string, string>();
  let color: string | null = null;
  lines.forEach((line, k) => {
    const lineno = k + 1;
    const parts = line.split('#', 1)[0].split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    const kind = parts[0];
    try {
      if (kind === 'v') {
        if (parts.length < 4) throw new RangeError('short');
        verts.push([pyFloat(parts[1]), pyFloat(parts[2]), pyFloat(parts[3])]);
      } else if (kind === 'f') {
        const idx: number[] = [];
        for (const tok of parts.slice(1)) {
          let i = pyInt(tok.split('/')[0]);
          i = i > 0 ? i - 1 : verts.length + i;
          if (!(i >= 0 && i < verts.length)) {
            throw new FormaError(`${name} line ${lineno}: the face uses vertex ${tok}, which doesn't exist`, pos);
          }
          idx.push(i);
        }
        const pts = idx.map((i) => verts[i]);
        for (const tri of pts.length > 3 ? fan(pts) : [pts]) {
          const q = makePoly(tri, color);
          if (q) out.push(q);
        }
      } else if (kind === 'mtllib') {
        for (const [k2, v] of readMtl(host, join(dirname(path), parts.slice(1).join(' ')))) mtl.set(k2, v);
      } else if (kind === 'usemtl') {
        color = mtl.get(parts.slice(1).join(' ')) ?? null;
      }
    } catch (e) {
      if (e instanceof FormaError) throw e;
      throw new FormaError(`${name} line ${lineno}: can't read '${line.trim().slice(0, 40)}'`, pos);
    }
  });
  if (!out.length) throw new FormaError(`'${name}' has no faces`, pos);
  return out;
}

// ---- SVG ------------------------------------------------------------------------------

const NUM = '[-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:[eE][-+]?\\d+)?';
const svgNumAll = () => new RegExp(NUM, 'g');
const SVG_UNIT_MM: Record<string, number> = { mm: 1.0, cm: 10.0, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 };
const SVG_SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'style', 'title', 'desc', 'metadata', 'pattern',
  'marker', 'linearGradient', 'radialGradient', 'filter', 'text', 'image', 'script']);

type Aff = [number, number, number, number, number, number];

function svgLength(text: string | undefined, pxMm: number): number | null {
  const m = new RegExp(`^\\s*(${NUM})\\s*([a-z%]*)\\s*$`).exec(text ?? '');
  if (!m) return null;
  const v = parseFloat(m[1]), unit = m[2];
  if (unit === '' || unit === 'px') return v * pxMm;
  return unit in SVG_UNIT_MM ? v * SVG_UNIT_MM[unit] : null;
}

function svgFloat(text: string | undefined | null, def = 0): number {
  const m = new RegExp('^' + NUM).exec((text ?? '').trim());
  return m ? parseFloat(m[0]) : def;
}

function affMul(m: Aff, n: Aff): Aff {
  const [a, b, c, d, e, f] = m;
  const [A, B, C, D, E, F] = n;
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

function svgTransform(text: string | undefined): Aff {
  let m: Aff = [1, 0, 0, 1, 0, 0];
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (const [, name, args] of (text ?? '').matchAll(re)) {
    const v = (args.match(svgNumAll()) ?? []).map(parseFloat);
    if (!v.length) continue;
    let t: Aff;
    if (name === 'matrix' && v.length === 6) t = v as Aff;
    else if (name === 'translate') t = [1, 0, 0, 1, v[0], v.length > 1 ? v[1] : 0];
    else if (name === 'scale') t = [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0];
    else if (name === 'rotate') {
      const a = (v[0] * Math.PI) / 180;
      t = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
      if (v.length === 3) t = affMul(affMul([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (name === 'skewX') t = [1, 0, Math.tan((v[0] * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewY') t = [1, Math.tan((v[0] * Math.PI) / 180), 0, 1, 0, 0];
    else continue;
    m = affMul(m, t);
  }
  return m;
}

function svgArc(x1: number, y1: number, rx: number, ry: number, phi: number, fa: boolean, fs: boolean,
                x2: number, y2: number, segs: (l: number) => number): Vec2[] {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const cp = Math.cos((phi * Math.PI) / 180), sp = Math.sin((phi * Math.PI) / 180);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = den ? Math.sqrt(Math.max(0, num / den)) : 0;
  if (fa === fs) coef = -coef;
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI;
  else if (fs && dt < 0) dt += 2 * Math.PI;
  const n = segs(Math.abs(dt) * Math.max(rx, ry));
  const pts: Vec2[] = [];
  for (let k = 1; k < n; k++) {
    const t = t1 + (dt * k) / n;
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    pts.push([cx + cp * ex - sp * ey, cy + sp * ex + cp * ey]);
  }
  pts.push([x2, y2]);
  return pts;
}

function bezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, segs: (l: number) => number): Vec2[] {
  const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const n = segs(length);
  const out: Vec2[] = [];
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    out.push([
      u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
      u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1],
    ]);
  }
  return out;
}

class PathError extends Error {}

/** Parses path data into closed sub-paths (lists of points in user units). */
function svgPath(d: string, segs: (l: number) => number): Vec2[][] {
  let i = 0;
  const n = d.length;
  const subpaths: Vec2[][] = [];
  let cur: Vec2[] = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  let cmd: string | null = null, last: string | null = null;
  let c2: Vec2 = [0, 0], q1: Vec2 = [0, 0];
  const numRe = new RegExp(NUM, 'y');
  const skip = () => { while (i < n && ' \t\r\n,'.includes(d[i])) i++; };
  const num = (): number => {
    skip();
    numRe.lastIndex = i;
    const m = numRe.exec(d);
    if (!m) throw new PathError(`expected a number at character ${i}`);
    i = numRe.lastIndex;
    return parseFloat(m[0]);
  };
  const flag = (): boolean => {
    skip();
    if (i < n && (d[i] === '0' || d[i] === '1')) { i++; return d[i - 1] === '1'; }
    throw new PathError(`expected an arc flag 0 or 1 at character ${i}`);
  };
  const finish = () => {
    if (cur.length >= 3) subpaths.push(cur);
    cur = [];
  };
  for (;;) {
    skip();
    if (i >= n) break;
    const ch = d[i];
    if (/\p{L}/u.test(ch)) { cmd = ch; i++; }
    else if (cmd === null || cmd === 'Z' || cmd === 'z') throw new PathError("path data must start with a command like 'M'");
    else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    const rel = cmd !== cmd.toUpperCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C !== 'M' && !cur.length && C !== 'Z') cur = [[x, y]];
    if (C === 'M') {
      finish();
      x = num() + ox; y = num() + oy;
      sx = x; sy = y;
      cur = [[x, y]];
    } else if (C === 'L') {
      x = num() + ox; y = num() + oy;
      cur.push([x, y]);
    } else if (C === 'H') {
      x = num() + ox;
      cur.push([x, y]);
    } else if (C === 'V') {
      y = num() + oy;
      cur.push([x, y]);
    } else if (C === 'C' || C === 'S') {
      let p1: Vec2;
      if (C === 'C') p1 = [num() + ox, num() + oy];
      else p1 = last === 'C' || last === 'S' ? [2 * x - c2[0], 2 * y - c2[1]] : [x, y];
      const p2: Vec2 = [num() + ox, num() + oy];
      const p3: Vec2 = [num() + ox, num() + oy];
      cur.push(...bezier([x, y], p1, p2, p3, segs));
      c2 = p2;
      [x, y] = p3;
    } else if (C === 'Q' || C === 'T') {
      let q: Vec2;
      if (C === 'Q') q = [num() + ox, num() + oy];
      else q = last === 'Q' || last === 'T' ? [2 * x - q1[0], 2 * y - q1[1]] : [x, y];
      const p3: Vec2 = [num() + ox, num() + oy];
      const p1: Vec2 = [x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y)];
      const p2: Vec2 = [p3[0] + (2 / 3) * (q[0] - p3[0]), p3[1] + (2 / 3) * (q[1] - p3[1])];
      cur.push(...bezier([x, y], p1, p2, p3, segs));
      q1 = q;
      [x, y] = p3;
    } else if (C === 'A') {
      const rx = num(), ry = num(), phi = num();
      const fa = flag(), fs = flag();
      const nx = num() + ox, ny = num() + oy;
      cur.push(...svgArc(x, y, rx, ry, phi, fa, fs, nx, ny, segs));
      x = nx; y = ny;
    } else if (C === 'Z') {
      finish();
      x = sx; y = sy;
    } else {
      throw new PathError(`unknown path command '${cmd}'`);
    }
    last = C;
  }
  finish();
  return subpaths;
}

/** Returns [element description, closed outlines in mm][]. */
export function readSvg(host: Host, path: string, pos: Pos, dpi = 96): [string, Vec2[][]][] {
  const name = basename(path);
  let root: XmlElement;
  try {
    root = parseXml(decodeUtf8(readBytes(host, path, pos)));
  } catch (e: any) {
    if (e instanceof FormaError) throw e;
    throw new FormaError(`can't read '${name}': ${e?.message ?? e}`, pos);
  }
  const px = 25.4 / dpi;
  const W = svgLength(root.attrs.get('width'), px), H = svgLength(root.attrs.get('height'), px);
  const vb = (root.attrs.get('viewBox') ?? '').match(svgNumAll())?.map(parseFloat) ?? [];
  let base: Aff;
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    let sxm = W ? W / vb[2] : null;
    let sym = H ? H / vb[3] : null;
    sxm = sxm || sym || px;
    sym = sym || sxm;
    base = [sxm, 0, 0, -sym, -vb[0] * sxm, (vb[1] + vb[3]) * sym];
  } else {
    const top = H ? H / px : 0;
    base = [px, 0, 0, -px, 0, top * px];
  }
  const scaleEst = Math.sqrt(Math.abs(base[0] * base[3]));
  const fs = quality.fs / 3;
  const segs = (lengthUser: number) => Math.max(4, Math.min(96, Math.ceil((lengthUser * scaleEst) / fs)));
  const found: [string, Vec2[][]][] = [];

  const walk = (el: XmlElement, ctm: Aff) => {
    const t = el.tag;
    const style = el.attrs.get('style') ?? '';
    if (SVG_SKIP.has(t) || el.attrs.get('display') === 'none' || style.replace(/ /g, '').includes('display:none')) return;
    ctm = affMul(ctm, svgTransform(el.attrs.get('transform')));
    const id = el.attrs.get('id');
    const label = `<${t}${id ? ` id="${id}"` : ''}>`;
    let outlines: Vec2[][] = [];
    const get = (k: string) => el.attrs.get(k);
    try {
      if (t === 'path') {
        outlines = svgPath(get('d') ?? '', segs);
      } else if (t === 'rect') {
        const x0 = svgFloat(get('x')), y0 = svgFloat(get('y'));
        const w = svgFloat(get('width')), h = svgFloat(get('height'));
        const rxA = get('rx'), ryA = get('ry');
        let rx = svgFloat(rxA !== undefined ? rxA : ryA);
        let ry = svgFloat(ryA !== undefined ? ryA : get('rx'));
        rx = Math.min(rx, w / 2);
        ry = Math.min(ry, h / 2);
        if (w > 0 && h > 0) {
          if (rx > 0 && ry > 0) {
            const pts: Vec2[] = [];
            const n = segs((Math.PI / 2) * Math.max(rx, ry));
            for (const [cx, cy, a0] of [[x0 + w - rx, y0 + ry, -90], [x0 + w - rx, y0 + h - ry, 0],
              [x0 + rx, y0 + h - ry, 90], [x0 + rx, y0 + ry, 180]]) {
              for (let k = 0; k <= n; k++) {
                const a = ((a0 + (90 * k) / n) * Math.PI) / 180;
                pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
              }
            }
            outlines = [pts];
          } else {
            outlines = [[[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]];
          }
        }
      } else if (t === 'circle' || t === 'ellipse') {
        const cx = svgFloat(get('cx')), cy = svgFloat(get('cy'));
        let rx: number, ry: number;
        if (t === 'circle') rx = ry = svgFloat(get('r'));
        else { rx = svgFloat(get('rx')); ry = svgFloat(get('ry')); }
        if (rx > 0 && ry > 0) {
          const n = segmentsFor(Math.max(rx, ry) * scaleEst);
          const pts: Vec2[] = [];
          for (let k = 0; k < n; k++) {
            pts.push([cx + rx * Math.cos((2 * Math.PI * k) / n), cy + ry * Math.sin((2 * Math.PI * k) / n)]);
          }
          outlines = [pts];
        }
      } else if (t === 'polygon' || t === 'polyline') {
        const v = (get('points') ?? '').match(svgNumAll())?.map(parseFloat) ?? [];
        const pts: Vec2[] = [];
        for (let k = 0; k + 1 < v.length; k += 2) pts.push([v[k], v[k + 1]]);
        outlines = [pts];
      }
    } catch (e: any) {
      if (e instanceof PathError) throw new FormaError(`${name}: ${e.message} in ${label}`, pos);
      throw e;
    }
    const mm: Vec2[][] = [];
    for (const o of outlines) {
      const [a, b, c, d, e, f] = affMul(base, ctm);
      mm.push(o.map(([x, y]) => [a * x + c * y + e, b * x + d * y + f] as Vec2));
    }
    if (mm.length) found.push([label, mm]);
    for (const child of el.children) walk(child, ctm);
  };
  walk(root, [1, 0, 0, 1, 0, 0]);
  return found;
}

// ---- 3MF ------------------------------------------------------------------------------

const UNIT_3MF: Record<string, number> = {
  micron: 0.001, millimeter: 1.0, centimeter: 10.0, inch: 25.4, foot: 304.8, meter: 1000.0,
};
type M43 = [Vec3, Vec3, Vec3, Vec3];
const M4_ID: M43 = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]];

/** 3MF transform: 12 numbers, rows of a 4x3 matrix applied to row vectors [x y z 1]. */
function tf3mf(text: string | undefined): M43 {
  const parts = (text ?? '').split(/\s+/).filter(Boolean);
  const v = parts.map(pyFloat);
  if (v.length !== 12) return M4_ID;
  return [[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]], [v[9], v[10], v[11]]];
}

/** First a, then b. */
function tfMul(a: M43, b: M43): M43 {
  const rows: Vec3[] = [];
  for (let i = 0; i < 4; i++) {
    const r = [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]);
    rows.push((i === 3 ? r.map((x, j) => x + b[3][j]) : r) as Vec3);
  }
  return rows as M43;
}

function tfApply(m: M43, [x, y, z]: Vec3): Vec3 {
  return [
    x * m[0][0] + y * m[1][0] + z * m[2][0] + m[3][0],
    x * m[0][1] + y * m[1][1] + z * m[2][1] + m[3][1],
    x * m[0][2] + y * m[1][2] + z * m[2][2] + m[3][2],
  ];
}

/** Returns [polygon sets — one per mesh part, object names]. */
export function read3mf(host: Host, path: string, pos: Pos, only: string | null = null): [Poly[][], string[]] {
  const name = basename(path);
  let zf: ZipReader;
  try {
    zf = new ZipReader(readBytes(host, path, pos));
  } catch (e) {
    if (e instanceof FormaError) throw e;
    throw new FormaError(`'${name}' is not a valid 3MF file (it should be a zip archive)`, pos);
  }
  let total = 0;
  for (const e of zf.entries.values()) total += e.usize;
  if (total > 2_000_000_000) throw new FormaError(`'${name}' unpacks to more than 2 GB — refusing to read it`, pos);
  const names = new Map<string, string>();
  for (const n of zf.names()) names.set(n.toLowerCase(), n);
  const readEntry = (n: string): Uint8Array => {
    try {
      return zf.read(n);
    } catch (e: any) {
      throw new FormaError(`'${name}': can't unpack ${n} (${e?.message ?? e})`, pos);
    }
  };

  let rootPath = '3D/3dmodel.model';
  if (names.has('_rels/.rels')) {
    try {
      for (const rel of parseXml(decodeUtf8(readEntry(names.get('_rels/.rels')!))).children) {
        if ((rel.attrs.get('Type') ?? '').endsWith('/3dmodel')) {
          rootPath = (rel.attrs.get('Target') || rootPath).replace(/^\/+/, '');
          break;
        }
      }
    } catch (e) {
      if (!(e instanceof XmlError)) throw e;
    }
  }

  type Model = { root: XmlElement; objects: Map<string | undefined, XmlElement>; groups: Map<string | undefined, (string | null)[]> };
  const models = new Map<string, Model>();
  const load = (mpath: string): Model => {
    const key = mpath.replace(/^\/+/, '').toLowerCase();
    const cached = models.get(key);
    if (cached) return cached;
    if (!names.has(key)) throw new FormaError(`'${name}' refers to '${mpath}', which is missing from the archive`, pos);
    let root: XmlElement;
    try {
      root = parseXml(decodeUtf8(readEntry(names.get(key)!)));
    } catch (e: any) {
      if (e instanceof FormaError) throw e;
      throw new FormaError(`'${name}': broken XML in ${mpath} (${e?.message ?? e})`, pos);
    }
    const objects = new Map<string | undefined, XmlElement>();
    const groups = new Map<string | undefined, (string | null)[]>();
    for (const el of iterElements(root)) {
      if (el.tag === 'object') {
        objects.set(el.attrs.get('id'), el);
      } else if (el.tag === 'basematerials' || el.tag === 'colorgroup') {
        const cols = el.children.map((c) => {
          const col = ((el.tag === 'basematerials' ? c.attrs.get('displaycolor') : c.attrs.get('color')) || '')
            .trim().toLowerCase();
          return /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(col) ? col : null;
        });
        groups.set(el.attrs.get('id'), cols);
      }
    }
    const model = { root, objects, groups };
    models.set(key, model);
    return model;
  };

  const colorOf = (groups: Model['groups'], pid: string | undefined, idx: string | undefined): string | null => {
    if (!groups.has(pid) || idx === undefined) return null;
    const t = idx.trim();
    if (!/^[+-]?\d+$/.test(t)) return null;
    const list = groups.get(pid)!;
    let i = parseInt(t, 10);
    if (i < 0) i += list.length;
    return i >= 0 && i < list.length ? list[i] : null;
  };

  const mesh = (mkey: string, oid: string | undefined, m: M43, depth: number, out: Poly[][]) => {
    if (depth > 32) throw new FormaError(`'${name}': components are nested too deeply (a loop?)`, pos);
    const { objects, groups } = load(mkey);
    const obj = objects.get(oid);
    if (!obj) throw new FormaError(`'${name}': object id ${oid ?? 'None'} is missing in ${mkey}`, pos);
    const opid = obj.attrs.get('pid'), oidx = obj.attrs.get('pindex') ?? '0';
    for (const child of obj.children) {
      if (child.tag === 'mesh') {
        const partPolys: Poly[] = [];
        out.push(partPolys);
        let verts: Vec3[] = [];
        let tris: XmlElement[] = [];
        for (const part of child.children) {
          if (part.tag === 'vertices') {
            try {
              verts = part.children.map((v) =>
                tfApply(m, [pyFloat(v.attrs.get('x')), pyFloat(v.attrs.get('y')), pyFloat(v.attrs.get('z'))]));
            } catch {
              throw new FormaError(`'${name}': a vertex has a broken coordinate`, pos);
            }
          } else if (part.tag === 'triangles') {
            tris = part.children;
          }
        }
        for (const tri of tris) {
          let pts: Vec3[];
          try {
            pts = ['v1', 'v2', 'v3'].map((k) => {
              let i = pyInt(tri.attrs.get(k));
              if (i < 0) i += verts.length;
              if (!(i >= 0 && i < verts.length)) throw new RangeError('index');
              return verts[i];
            });
          } catch {
            throw new FormaError(`'${name}': a triangle uses a vertex that doesn't exist`, pos);
          }
          const col = colorOf(groups, tri.attrs.get('pid') ?? opid, tri.attrs.get('p1') ?? oidx);
          const q = makePoly(pts, col);
          if (q) partPolys.push(q);
        }
      } else if (child.tag === 'components') {
        for (const comp of child.children) {
          const sub = attrLocal(comp, 'path');
          mesh(sub ? sub : mkey, comp.attrs.get('objectid'), tfMul(tf3mf(comp.attrs.get('transform')), m), depth + 1, out);
        }
      }
    }
  };

  const { root } = load(rootPath);
  const unit = UNIT_3MF[root.attrs.get('unit') ?? 'millimeter'] ?? 1.0;
  const items = [...iterElements(root)].filter((el) => el.tag === 'item');
  const available: string[] = [];
  const sets: Poly[][] = [];
  for (const item of items) {
    const sub = attrLocal(item, 'path');
    const mkey = sub ? sub : rootPath;
    const oid = item.attrs.get('objectid');
    const obj = load(mkey).objects.get(oid);
    const oname = (obj ? obj.attrs.get('name') : undefined) || `object ${oid ?? 'None'}`;
    available.push(oname);
    if (only !== null && oname !== only) continue;
    const parts: Poly[][] = [];
    mesh(mkey, oid, tf3mf(item.attrs.get('transform')), 0, parts);
    for (let polys of parts) {
      if (unit !== 1.0) {
        polys = keep(polys.map((p) => makePoly(p.v.map(([x, y, z]) => [x * unit, y * unit, z * unit] as Vec3), p.c)));
      }
      sets.push(polys);
    }
  }
  if (only !== null && !sets.length) {
    throw new FormaError(`'${name}' has no object named '${only}'${suggest(only, available)}. `
      + `Objects: ${available.join(', ') || 'none'}`, pos);
  }
  if (!sets.some((s) => s.length)) throw new FormaError(`'${name}' has no triangles`, pos);
  return [sets, available];
}

// ---- DXF (ASCII 2D CAD) ------------------------------------------------------------------------

const DXF_UNITS_MM: Record<number, number> = {
  1: 25.4,   // inches
  2: 304.8,  // feet
  4: 1,      // millimetres
  5: 10,     // centimetres
  6: 1000,   // metres
  14: 100,   // decimetres
};

function expandBulge(p1: Vec2, p2: Vec2, bulge: number): Vec2[] {
  if (Math.abs(bulge) < 1e-6) return [];
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return [];
  const theta = 4 * Math.atan(bulge);
  const r = d / (2 * Math.abs(Math.sin(theta / 2)));
  const h = (d / 2) * (1 - bulge * bulge) / (2 * bulge);
  const cx = (p1[0] + p2[0]) / 2 + (-dy / d) * h;
  const cy = (p1[1] + p2[1]) / 2 + (dx / d) * h;
  const a1 = Math.atan2(p1[1] - cy, p1[0] - cx);
  const steps = Math.max(4, Math.ceil(Math.abs(theta) / (Math.PI / 18)));
  const pts: Vec2[] = [];
  for (let k = 1; k < steps; k++) {
    const a = a1 + theta * (k / steps);
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function expandBulgePolyline(verts: { x: number; y: number; bulge: number }[], closed: boolean): Vec2[] {
  const out: Vec2[] = [];
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const cur = verts[i];
    out.push([cur.x, cur.y]);
    if (i + 1 < n || closed) {
      const next = verts[(i + 1) % n];
      if (Math.abs(cur.bulge) >= 1e-6) {
        out.push(...expandBulge([cur.x, cur.y], [next.x, next.y], cur.bulge));
      }
    }
  }
  return out;
}

function stitchOpenChains(chains: Vec2[][], tol = 1e-3): Vec2[][] {
  const closed: Vec2[][] = [];
  const pool = chains.filter((c) => c.length >= 2).map((c) => [...c]);
  const close2 = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  while (pool.length) {
    const cur = pool.pop()!;
    let grew = true;
    while (grew) {
      grew = false;
      if (cur.length >= 3 && close2(cur[0], cur[cur.length - 1])) break;
      const head = cur[0];
      const tail = cur[cur.length - 1];
      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        const ch = cand[0], ct = cand[cand.length - 1];
        if (close2(tail, ch)) {
          cur.push(...cand.slice(1));
          pool.splice(i, 1);
          grew = true;
          break;
        } else if (close2(tail, ct)) {
          cur.push(...cand.slice(0, -1).reverse());
          pool.splice(i, 1);
          grew = true;
          break;
        } else if (close2(head, ct)) {
          cur.unshift(...cand.slice(0, -1));
          pool.splice(i, 1);
          grew = true;
          break;
        } else if (close2(head, ch)) {
          cur.unshift(...cand.slice(1).reverse());
          pool.splice(i, 1);
          grew = true;
          break;
        }
      }
    }
    if (cur.length >= 3 && close2(cur[0], cur[cur.length - 1])) {
      cur.pop();
      if (cur.length >= 3) closed.push(cur);
    }
  }
  return closed;
}

export function readDxf(host: Host, path: string, pos: Pos): [string, Vec2[][]][] {
  const name = basename(path);
  const raw = host.readBytes(path);
  if (raw.length >= 22 && new TextDecoder().decode(raw.subarray(0, 18)) === 'AutoCAD Binary DXF') {
    throw new FormaError(`'${name}': binary DXF is not supported — re-save as ASCII DXF`, pos);
  }
  const text = new TextDecoder().decode(raw);
  const rawLines = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push([code, rawLines[i + 1].trim()]);
  }

  let unitScale = 1;
  let section = '';
  let inHeaderVar = '';
  const closedRings: Vec2[][] = [];
  const openChains: Vec2[][] = [];

  let i = 0;
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      i++;
      if (i < pairs.length && pairs[i][0] === 2) {
        section = pairs[i][1].toUpperCase();
        i++;
      }
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      section = '';
      inHeaderVar = '';
      i++;
      continue;
    }
    if (section === 'HEADER') {
      if (code === 9) inHeaderVar = val.toUpperCase();
      else if (inHeaderVar === '$INSUNITS' && code === 70) {
        const u = parseInt(val, 10);
        if (u in DXF_UNITS_MM) unitScale = DXF_UNITS_MM[u];
      }
      i++;
      continue;
    }
    if (section === 'ENTITIES' && code === 0) {
      const etype = val.toUpperCase();
      i++;
      const fields: [number, string][] = [];
      while (i < pairs.length && pairs[i][0] !== 0) {
        fields.push(pairs[i]);
        i++;
      }
      const num = (c: number, def = 0): number => {
        const f = fields.find(([fc]) => fc === c);
        if (!f) return def;
        const n = parseFloat(f[1]);
        return Number.isFinite(n) ? n : def;
      };

      if (etype === 'CIRCLE') {
        const cx = num(10), cy = num(20), r = num(40);
        if (r > 1e-6) {
          const segs = Math.max(24, Math.min(128, Math.ceil(r * unitScale * 2)));
          const ring: Vec2[] = [];
          for (let k = 0; k < segs; k++) {
            const a = (2 * Math.PI * k) / segs;
            ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
          }
          closedRings.push(ring);
        }
      } else if (etype === 'ELLIPSE') {
        const cx = num(10), cy = num(20);
        const mx = num(11), my = num(21);
        const ratio = num(40, 1);
        const startP = num(41, 0);
        let endP = num(42, Math.PI * 2);
        if (endP <= startP) endP += Math.PI * 2;
        const aLen = Math.hypot(mx, my);
        if (aLen > 1e-6 && ratio > 1e-6) {
          const minorX = -my * ratio, minorY = mx * ratio;
          const sweep = endP - startP;
          const full = Math.abs(sweep - Math.PI * 2) < 1e-3;
          const segs = Math.max(16, Math.ceil(Math.abs(sweep) / (Math.PI / 24)));
          const pts: Vec2[] = [];
          const count = full ? segs : segs + 1;
          for (let k = 0; k < count; k++) {
            const t = startP + (sweep * k) / segs;
            pts.push([cx + mx * Math.cos(t) + minorX * Math.sin(t), cy + my * Math.cos(t) + minorY * Math.sin(t)]);
          }
          if (full) closedRings.push(pts);
          else openChains.push(pts);
        }
      } else if (etype === 'LINE') {
        const p1: Vec2 = [num(10), num(20)];
        const p2: Vec2 = [num(11), num(21)];
        if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 1e-6) openChains.push([p1, p2]);
      } else if (etype === 'ARC') {
        const cx = num(10), cy = num(20), r = num(40);
        const a0 = num(50);
        let a1 = num(51);
        if (a1 <= a0) a1 += 360;
        if (r > 1e-6) {
          const sweep = ((a1 - a0) * Math.PI) / 180;
          const steps = Math.max(6, Math.ceil(sweep / (Math.PI / 24)));
          const pts: Vec2[] = [];
          for (let k = 0; k <= steps; k++) {
            const rad = (a0 * Math.PI) / 180 + (sweep * k) / steps;
            pts.push([cx + r * Math.cos(rad), cy + r * Math.sin(rad)]);
          }
          openChains.push(pts);
        }
      } else if (etype === 'LWPOLYLINE') {
        const flags = Math.round(num(70, 0));
        const isClosed = (flags & 1) !== 0;
        const verts: { x: number; y: number; bulge: number }[] = [];
        for (const [fc, fv] of fields) {
          if (fc === 10) verts.push({ x: parseFloat(fv) || 0, y: 0, bulge: 0 });
          else if (fc === 20 && verts.length) verts[verts.length - 1].y = parseFloat(fv) || 0;
          else if (fc === 42 && verts.length) verts[verts.length - 1].bulge = parseFloat(fv) || 0;
        }
        if (verts.length >= 2) {
          const pts = expandBulgePolyline(verts, isClosed);
          if (isClosed && pts.length >= 3) closedRings.push(pts);
          else openChains.push(pts);
        }
      } else if (etype === 'POLYLINE') {
        const flags = Math.round(num(70, 0));
        const isClosed = (flags & 1) !== 0;
        const verts: { x: number; y: number; bulge: number }[] = [];
        while (i < pairs.length) {
          if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'VERTEX') {
            i++;
            let vx = 0, vy = 0, vb = 0;
            while (i < pairs.length && pairs[i][0] !== 0) {
              const [vc, vv] = pairs[i];
              if (vc === 10) vx = parseFloat(vv) || 0;
              else if (vc === 20) vy = parseFloat(vv) || 0;
              else if (vc === 42) vb = parseFloat(vv) || 0;
              i++;
            }
            verts.push({ x: vx, y: vy, bulge: vb });
          } else if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'SEQEND') {
            i++;
            while (i < pairs.length && pairs[i][0] !== 0) i++;
            break;
          } else {
            break;
          }
        }
        if (verts.length >= 2) {
          const pts = expandBulgePolyline(verts, isClosed);
          if (isClosed && pts.length >= 3) closedRings.push(pts);
          else openChains.push(pts);
        }
      } else if (etype === 'SPLINE') {
        const flags = Math.round(num(70, 0));
        const isClosed = (flags & 1) !== 0;
        const fitPts: Vec2[] = [];
        const ctrlPts: Vec2[] = [];
        for (const [fc, fv] of fields) {
          if (fc === 11) fitPts.push([parseFloat(fv) || 0, 0]);
          else if (fc === 21 && fitPts.length) fitPts[fitPts.length - 1][1] = parseFloat(fv) || 0;
          else if (fc === 10) ctrlPts.push([parseFloat(fv) || 0, 0]);
          else if (fc === 20 && ctrlPts.length) ctrlPts[ctrlPts.length - 1][1] = parseFloat(fv) || 0;
        }
        const pts = fitPts.length >= 2 ? fitPts : ctrlPts;
        if (pts.length >= 2) {
          if (isClosed && pts.length >= 3) closedRings.push(pts);
          else openChains.push(pts);
        }
      }
      continue;
    }
    i++;
  }

  for (const stitched of stitchOpenChains(openChains)) closedRings.push(stitched);
  if (!closedRings.length) {
    throw new FormaError(`'${name}': no closed 2D outlines found (expected CIRCLE, closed POLYLINE/LWPOLYLINE, or connected LINE/ARC loops)`, pos);
  }
  const scaled = unitScale === 1
    ? closedRings
    : closedRings.map((ring) => ring.map(([x, y]) => [x * unitScale, y * unitScale] as Vec2));
  return [['dxf', scaled]];
}
