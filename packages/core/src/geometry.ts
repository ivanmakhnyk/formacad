// Geometry kernel: polygons, BSP-tree booleans (after csg.js), primitives, 2D outlines,
// convex hulls and mesh utilities. A faithful port of the Python reference engine.

import { FormaError, Pos } from './errors.js';
import { manifoldDifference, manifoldIntersection, manifoldUnion } from './manifold.js';

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type Mat3 = [Vec3, Vec3, Vec3];

export const EPS = 1e-5;
const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

/** Python's round(x, nd) for keys: correctly rounded decimal, as a string (−0 folded into 0). */
export function roundKey(x: number, nd: number): string {
  const s = x.toFixed(nd);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

/** Python's round(x, nd) as a number. */
export function pyRoundTo(x: number, nd: number): number {
  return Number(x.toFixed(nd));
}

/** Python's round(x) for integers: halves go to the even neighbour. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// ---- polygons ----------------------------------------------------------------------

export function newell(v: Vec3[]): [Vec3 | null, number] {
  let nx = 0, ny = 0, nz = 0;
  const L = v.length;
  for (let i = 0; i < L; i++) {
    const [x1, y1, z1] = v[i];
    const [x2, y2, z2] = v[(i + 1) % L];
    nx += (y1 - y2) * (z1 + z2);
    ny += (z1 - z2) * (x1 + x2);
    nz += (x1 - x2) * (y1 + y2);
  }
  const ln = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (ln < 1e-12) return [null, 0];
  const n: Vec3 = [nx / ln, ny / ln, nz / ln];
  let cx = 0, cy = 0, cz = 0;
  for (const p of v) { cx += p[0]; cy += p[1]; cz += p[2]; }
  cx /= L; cy /= L; cz /= L;
  return [n, n[0] * cx + n[1] * cy + n[2] * cz];
}

export class Poly {
  v: Vec3[];
  n: Vec3;
  w: number;
  c: string | null;

  constructor(v: Vec3[], c: string | null = null, n: Vec3 | null = null, w = 0) {
    this.v = v;
    this.c = c;
    if (n === null) [n, w] = newell(v);
    this.n = n as Vec3;
    this.w = w;
  }

  flipped(): Poly {
    const n = this.n;
    return new Poly(this.v.slice().reverse(), this.c, [-n[0], -n[1], -n[2]], -this.w);
  }
}

export function makePoly(v: Vec3[], c: string | null = null): Poly | null {
  const clean: Vec3[] = [];
  for (const p of v) {
    const q = clean[clean.length - 1];
    if (!q || Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2])) > 1e-9) clean.push(p);
  }
  while (clean.length > 1) {
    const a = clean[0], b = clean[clean.length - 1];
    if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) <= 1e-9) clean.pop();
    else break;
  }
  if (clean.length < 3) return null;
  const p = new Poly(clean, c);
  return p.n !== null ? p : null;
}

function keep(list: (Poly | null)[]): Poly[] {
  return list.filter((p): p is Poly => p !== null);
}

export function split(n: Vec3, w: number, p: Poly, cf: Poly[], cb: Poly[], f: Poly[], b: Poly[]): void {
  const [nx, ny, nz] = n;
  const vs = p.v;
  const L = vs.length;
  const types = new Array<number>(L);
  let ptype = 0;
  for (let i = 0; i < L; i++) {
    const v = vs[i];
    const t = nx * v[0] + ny * v[1] + nz * v[2] - w;
    const ty = t < -EPS ? BACK : t > EPS ? FRONT : COPLANAR;
    ptype |= ty;
    types[i] = ty;
  }
  if (ptype === COPLANAR) {
    (nx * p.n[0] + ny * p.n[1] + nz * p.n[2] > 0 ? cf : cb).push(p);
  } else if (ptype === FRONT) {
    f.push(p);
  } else if (ptype === BACK) {
    b.push(p);
  } else {
    const fv: Vec3[] = [], bv: Vec3[] = [];
    for (let i = 0; i < L; i++) {
      const j = (i + 1) % L;
      const ti = types[i], tj = types[j];
      const vi = vs[i], vj = vs[j];
      if (ti !== BACK) fv.push(vi);
      if (ti !== FRONT) bv.push(vi);
      if ((ti | tj) === SPANNING) {
        const di = nx * vi[0] + ny * vi[1] + nz * vi[2];
        const dj = nx * vj[0] + ny * vj[1] + nz * vj[2];
        const t = (w - di) / (dj - di);
        const m: Vec3 = [vi[0] + (vj[0] - vi[0]) * t, vi[1] + (vj[1] - vi[1]) * t, vi[2] + (vj[2] - vi[2]) * t];
        fv.push(m);
        bv.push(m);
      }
    }
    if (fv.length >= 3) f.push(new Poly(fv, p.c, p.n, p.w));
    if (bv.length >= 3) b.push(new Poly(bv, p.c, p.n, p.w));
  }
}

// ---- BSP tree ------------------------------------------------------------------------

export class BspNode {
  n: Vec3 | null = null;
  w = 0;
  front: BspNode | null = null;
  back: BspNode | null = null;
  polys: Poly[] = [];

  constructor(polys?: Poly[]) {
    if (polys && polys.length) this.build(polys);
  }

  nodes(): BspNode[] {
    const out: BspNode[] = [];
    const stack: BspNode[] = [this];
    while (stack.length) {
      const nd = stack.pop()!;
      out.push(nd);
      if (nd.front) stack.push(nd.front);
      if (nd.back) stack.push(nd.back);
    }
    return out;
  }

  build(polys: Poly[]): void {
    const stack: [BspNode, Poly[]][] = [[this, polys]];
    while (stack.length) {
      const [nd, ps] = stack.pop()!;
      if (!ps.length) continue;
      if (nd.n === null) { nd.n = ps[0].n; nd.w = ps[0].w; }
      const f: Poly[] = [], b: Poly[] = [];
      for (const p of ps) split(nd.n, nd.w, p, nd.polys, nd.polys, f, b);
      if (f.length) {
        if (nd.front === null) nd.front = new BspNode();
        stack.push([nd.front, f]);
      }
      if (b.length) {
        if (nd.back === null) nd.back = new BspNode();
        stack.push([nd.back, b]);
      }
    }
  }

  clipPolygons(polys: Poly[]): Poly[] {
    if (this.n === null) return polys.slice();
    const out: Poly[] = [];
    const stack: [BspNode, Poly[]][] = [[this, polys]];
    while (stack.length) {
      const [nd, ps] = stack.pop()!;
      if (nd.n === null) { for (const p of ps) out.push(p); continue; }
      const f: Poly[] = [], b: Poly[] = [];
      for (const p of ps) split(nd.n, nd.w, p, f, b, f, b);
      if (f.length) {
        if (nd.front) stack.push([nd.front, f]);
        else for (const p of f) out.push(p);
      }
      if (b.length && nd.back) stack.push([nd.back, b]);
    }
    return out;
  }

  clipTo(bsp: BspNode): void {
    for (const nd of this.nodes()) nd.polys = bsp.clipPolygons(nd.polys);
  }

  invert(): void {
    for (const nd of this.nodes()) {
      nd.polys = nd.polys.map((p) => p.flipped());
      if (nd.n !== null) {
        nd.n = [-nd.n[0], -nd.n[1], -nd.n[2]];
        nd.w = -nd.w;
      }
      const t = nd.front;
      nd.front = nd.back;
      nd.back = t;
    }
  }

  allPolys(): Poly[] {
    const out: Poly[] = [];
    for (const nd of this.nodes()) for (const p of nd.polys) out.push(p);
    return out;
  }
}

export type BBox3 = [Vec3, Vec3];

export function bboxOf(polys: Poly[]): BBox3 | null {
  let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity;
  let any = false;
  for (const q of polys) {
    for (const p of q.v) {
      any = true;
      if (p[0] < lx) lx = p[0];
      if (p[1] < ly) ly = p[1];
      if (p[2] < lz) lz = p[2];
      if (p[0] > hx) hx = p[0];
      if (p[1] > hy) hy = p[1];
      if (p[2] > hz) hz = p[2];
    }
  }
  return any ? [[lx, ly, lz], [hx, hy, hz]] : null;
}

export function boxesOverlap(a: BBox3 | null, b: BBox3 | null): boolean {
  if (a === null || b === null) return false;
  for (let k = 0; k < 3; k++) {
    if (!(a[0][k] <= b[1][k] + 1e-6 && b[0][k] <= a[1][k] + 1e-6)) return false;
  }
  return true;
}

/** n-way union: uses Manifold WASM when possible, falling back to BSP for non-manifold inputs. */
export function csgUnion(input: Poly[][]): Poly[] {
  const sets = input.filter((s) => s.length);
  if (!sets.length) return [];
  if (sets.length === 1) return sets[0].slice();
  const m = manifoldUnion(sets);
  if (m !== null) return m;
  const boxes = sets.map(bboxOf);
  const bsps: (BspNode | null)[] = sets.map(() => null);
  const out: Poly[] = [];
  sets.forEach((s, k) => {
    let ps = s;
    for (let i = 0; i < sets.length; i++) {
      if (i === k || !boxesOverlap(boxes[i], boxes[k])) continue;
      if (bsps[i] === null) bsps[i] = new BspNode(sets[i].slice());
      const bsp = bsps[i]!;
      ps = bsp.clipPolygons(ps);
      if (i < k) { // drop faces coplanar with an earlier piece (avoids duplicates)
        ps = bsp.clipPolygons(ps.map((p) => p.flipped())).map((p) => p.flipped());
      }
      if (!ps.length) break;
    }
    for (const p of ps) out.push(p);
  });
  return out;
}

export function csgSubtract(A: Poly[], B: Poly[]): Poly[] {
  if (!A.length || !B.length || !boxesOverlap(bboxOf(A), bboxOf(B))) return A.slice();
  const m = manifoldDifference(A, [B]);
  if (m !== null) return m;
  const a = new BspNode(A.slice()), b = new BspNode(B.slice());
  a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert();
  a.build(b.allPolys()); a.invert();
  return a.allPolys();
}

/** Subtract multiple cutters from A in a single Manifold pass (skipping non-overlapping cutters). */
export function csgSubtractMany(A: Poly[], cutters: Poly[][]): Poly[] {
  if (!A.length) return [];
  const boxA = bboxOf(A);
  const active = cutters.filter((c) => c.length && boxesOverlap(boxA, bboxOf(c)));
  if (!active.length) return A.slice();
  const m = manifoldDifference(A, active);
  if (m !== null) return m;
  const combined = active.length === 1 ? active[0] : csgUnion(active);
  return csgSubtract(A, combined);
}

export function csgIntersect(A: Poly[], B: Poly[]): Poly[] {
  if (!A.length || !B.length || !boxesOverlap(bboxOf(A), bboxOf(B))) return [];
  const m = manifoldIntersection([A, B]);
  if (m !== null) return m;
  const a = new BspNode(A.slice()), b = new BspNode(B.slice());
  a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a);
  a.build(b.allPolys()); a.invert();
  return a.allPolys();
}

/** N-way intersection in a single Manifold pass. */
export function csgIntersectMany(sets: Poly[][]): Poly[] {
  if (!sets.length) return [];
  if (sets.length === 1) return sets[0].slice();
  let accBox = bboxOf(sets[0]);
  if (!accBox) return [];
  for (let i = 1; i < sets.length; i++) {
    const b = bboxOf(sets[i]);
    if (!boxesOverlap(accBox, b)) return [];
    accBox = [
      [Math.max(accBox[0][0], b![0][0]), Math.max(accBox[0][1], b![0][1]), Math.max(accBox[0][2], b![0][2])],
      [Math.min(accBox[1][0], b![1][0]), Math.min(accBox[1][1], b![1][1]), Math.min(accBox[1][2], b![1][2])],
    ];
  }
  const m = manifoldIntersection(sets);
  if (m !== null) return m;
  let acc = sets[0];
  for (let i = 1; i < sets.length; i++) {
    acc = csgIntersect(acc, sets[i]);
    if (!acc.length) break;
  }
  return acc;
}

// ---- quality and primitives -----------------------------------------------------------

export type QualityName = 'draft' | 'normal' | 'fine';
export const QUALITY: Record<QualityName, [number, number, number]> = {
  draft: [3.0, 8, 24], normal: [1.5, 12, 40], fine: [0.6, 16, 96],
};
export const quality = { name: 'normal' as QualityName, fs: 1.5, lo: 12, hi: 40 };

export function setQuality(name: QualityName): void {
  const [fs, lo, hi] = QUALITY[name];
  Object.assign(quality, { name, fs, lo, hi });
}

export function segmentsFor(r: number, override: number | null = null): number {
  if (override !== null) return Math.max(3, Math.trunc(override));
  let s = Math.ceil((2 * Math.PI * r) / quality.fs);
  s = Math.max(quality.lo, Math.min(quality.hi, s));
  return s + (s % 2);
}

export function primSphere(r: number, seg: number): Poly[] {
  const rings = Math.max(Math.floor(seg / 2), 2);
  const pt = (i: number, j: number): Vec3 => {
    const phi = (Math.PI * i) / rings;
    const th = (2 * Math.PI * (j % seg)) / seg;
    return [r * Math.sin(phi) * Math.cos(th), r * Math.sin(phi) * Math.sin(th), r * Math.cos(phi)];
  };
  const out: Poly[] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const p = makePoly([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]);
      if (p) out.push(p);
    }
  }
  return out;
}

export function primCone(r1: number, r2: number, h: number, seg: number, z0 = 0): Poly[] {
  const ring = (r: number, z: number): Vec3[] => {
    const out: Vec3[] = [];
    for (let j = 0; j < seg; j++) {
      out.push([r * Math.cos((2 * Math.PI * j) / seg), r * Math.sin((2 * Math.PI * j) / seg), z]);
    }
    return out;
  };
  const bot = ring(r1, z0), top = ring(r2, z0 + h);
  const out: (Poly | null)[] = [];
  if (r1 > EPS) out.push(makePoly(bot.slice().reverse()));
  if (r2 > EPS) out.push(makePoly(top));
  for (let j = 0; j < seg; j++) {
    const k = (j + 1) % seg;
    out.push(makePoly([bot[j], bot[k], top[k], top[j]]));
  }
  return keep(out);
}

export function primBox(sx: number, sy: number, sz: number, z0: number): Poly[] {
  const cx = 0, cy = 0, cz = z0 + sz / 2;
  const faces = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];
  const corner = (i: number): Vec3 => [
    cx + (sx / 2) * (i & 1 ? 1 : -1), cy + (sy / 2) * (i & 2 ? 1 : -1), cz + (sz / 2) * (i & 4 ? 1 : -1),
  ];
  return keep(faces.map((f) => makePoly(f.map(corner))));
}

export function primTorus(R: number, t: number, seg: number, tseg: number): Poly[] {
  const pt = (i: number, j: number): Vec3 => {
    const th = (2 * Math.PI * (i % seg)) / seg;
    const ph = (2 * Math.PI * (j % tseg)) / tseg;
    const rr = R + t * Math.cos(ph);
    return [rr * Math.cos(th), rr * Math.sin(th), t * Math.sin(ph)];
  };
  const out: Poly[] = [];
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < tseg; j++) {
      const p = makePoly([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]);
      if (p) out.push(p);
    }
  }
  return out;
}

// ---- matrices --------------------------------------------------------------------------

export const I3: Mat3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function matMul(a: Mat3, b: Mat3): Mat3 {
  const r = (i: number, j: number) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
  return [[r(0, 0), r(0, 1), r(0, 2)], [r(1, 0), r(1, 1), r(1, 2)], [r(2, 0), r(2, 1), r(2, 2)]];
}

export function matDet(m: Mat3): number {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

export function rotX(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [[1, 0, 0], [0, c, -s], [0, s, c]];
}

export function rotY(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}

export function rotZ(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

export function rotAxis(axis: Vec3, ang: number): Mat3 {
  let [x, y, z] = axis;
  const ln = Math.sqrt(x * x + y * y + z * z);
  x /= ln; y /= ln; z /= ln;
  const c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}

// ---- 2D outlines ---------------------------------------------------------------------------

/** 2D shapes are thin prisms (z = 0..1); cutters are stretched to z = -1..2 so caps never coincide. */
export function stretchZ(polys: Poly[]): Poly[] {
  return keep(polys.map((p) => makePoly(p.v.map(([x, y, z]) => [x, y, 3 * z - 1] as Vec3), p.c)));
}

export function cross2(o: Vec2, a: Vec2, b: Vec2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

const at = <T>(arr: T[], i: number): T => arr[i < 0 ? arr.length + i : i];

export function cleanOutline(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9) out.push(p);
  }
  if (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) <= 1e-9
      && Math.abs(out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  let changed = true;
  while (changed && out.length >= 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      if (Math.abs(cross2(at(out, i - 1), out[i], out[(i + 1) % out.length])) < 1e-12) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function pointInTri(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  return cross2(a, b, p) >= -1e-12 && cross2(b, c, p) >= -1e-12 && cross2(c, a, p) >= -1e-12;
}

export function earClip(pts: Vec2[]): Vec2[][] | null {
  const idx = pts.map((_, i) => i);
  const tris: Vec2[][] = [];
  while (idx.length > 3) {
    let found = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = at(idx, k - 1), ib = idx[k], ic = idx[(k + 1) % idx.length];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      if (cross2(a, b, c) <= 1e-12) continue;
      if (idx.some((j) => j !== ia && j !== ib && j !== ic && pointInTri(pts[j], a, b, c))) continue;
      tris.push([a, b, c]);
      idx.splice(k, 1);
      found = true;
      break;
    }
    if (!found) return null;
  }
  tris.push(idx.map((i) => pts[i]));
  return tris;
}

export function signedArea(o: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < o.length; i++) s += at(o, i - 1)[0] * o[i][1] - o[i][0] * at(o, i - 1)[1];
  return s / 2;
}

export function prism2d(input: Vec2[], what: string, pos: Pos | null): Poly[] {
  const pts = cleanOutline(input.map(([x, y]) => [x, y] as Vec2));
  if (pts.length < 3) throw new FormaError(`${what} needs at least 3 points that are not on one line`, pos);
  const area = signedArea(pts);
  if (Math.abs(area) < 1e-9) {
    throw new FormaError(`${what} has no area — are all points on one line, or does the outline cross itself?`, pos);
  }
  if (area < 0) pts.reverse();
  const n = pts.length;
  let convex = true;
  for (let i = 0; i < n; i++) if (cross2(at(pts, i - 1), pts[i], pts[(i + 1) % n]) < -1e-12) convex = false;
  const tris = convex ? [pts] : earClip(pts);
  if (tris === null) throw new FormaError(`${what}: the outline crosses itself — check the order of the points`, pos);
  const out: (Poly | null)[] = [];
  for (const t of tris) {
    out.push(makePoly(t.map(([x, y]) => [x, y, 1] as Vec3)));
    out.push(makePoly(t.slice().reverse().map(([x, y]) => [x, y, 0] as Vec3)));
  }
  for (let i = 0; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
    out.push(makePoly([[x1, y1, 0], [x2, y2, 0], [x2, y2, 1], [x1, y1, 1]]));
  }
  return keep(out);
}

export function sliceZ(polys: Poly[], n: number): Poly[] {
  const done: Poly[] = [];
  let cur = polys;
  for (let k = 1; k < n; k++) {
    const front: Poly[] = [];
    for (const p of cur) split([0, 0, 1], k / n, p, done, done, front, done);
    cur = front;
  }
  for (const p of cur) done.push(p);
  return done;
}

export function fan<T>(v: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 1; i < v.length - 1; i++) out.push([v[0], v[i], v[i + 1]]);
  return out;
}

export function pointInOutline(p: Vec2, poly: Vec2[]): boolean {
  const [x, y] = p;
  let inside = false;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = at(poly, i - 1), [x2, y2] = poly[i];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

// ---- convex hulls ----------------------------------------------------------------------------

interface HFace { v: [number, number, number]; n: Vec3; w: number; out: number[]; alive: boolean }

/** Quickhull. Returns outward triangles, or null if the points are flat. */
export function convexHull3d(points: Vec3[]): Vec3[][] | null {
  const seen = new Map<string, Vec3>();
  for (const [x, y, z] of points) {
    const p: Vec3 = [pyRoundTo(x, 9), pyRoundTo(y, 9), pyRoundTo(z, 9)];
    seen.set(p.join(','), p);
  }
  const pts = [...seen.values()];
  if (pts.length < 4) return null;
  let size = 0;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); }
    size = Math.max(size, hi - lo);
  }
  const eps = Math.max(size, 1e-6) * 1e-9;
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const crs = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const argmax = <T>(xs: T[], f: (x: T) => number): T => {
    let best = xs[0], bv = f(xs[0]);
    for (const x of xs) { const v = f(x); if (v > bv) { best = x; bv = v; } }
    return best;
  };
  const ext: Vec3[] = [];
  for (let k = 0; k < 3; k++) {
    ext.push(argmax(pts, (p) => -p[k]));
    ext.push(argmax(pts, (p) => p[k]));
  }
  const pairs: [Vec3, Vec3][] = [];
  for (const x of ext) for (const y of ext) pairs.push([x, y]);
  const [a, b] = argmax(pairs, ([x, y]) => dot(sub(x, y), sub(x, y)));
  const ab = sub(b, a);
  const c = argmax(pts, (p) => { const q = crs(ab, sub(p, a)); return dot(q, q); });
  const nrm = crs(ab, sub(c, a));
  const ln = Math.sqrt(dot(nrm, nrm));
  if (ln < eps * Math.max(size, 1e-6)) return null;
  const d = argmax(pts, (p) => Math.abs(dot(nrm, sub(p, a))));
  if (Math.abs(dot(nrm, sub(d, a))) / ln < eps * 10) return null;

  const edges = new Map<string, HFace>();
  const faces: HFace[] = [];
  const ek = (i: number, j: number) => i + ',' + j;
  const make = (i: number, j: number, k: number): HFace => {
    const n = crs(sub(pts[j], pts[i]), sub(pts[k], pts[i]));
    const l = Math.sqrt(dot(n, n)) || 1;
    const nn: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
    const f: HFace = { v: [i, j, k], n: nn, w: dot(nn, pts[i]), out: [], alive: true };
    edges.set(ek(i, j), f);
    edges.set(ek(j, k), f);
    edges.set(ek(k, i), f);
    faces.push(f);
    return f;
  };
  const dist = (f: HFace, p: Vec3) => dot(f.n, p) - f.w;

  const ia = pts.indexOf(a), ib = pts.indexOf(b), ic = pts.indexOf(c), id = pts.indexOf(d);
  const tet = [ia, ib, ic, id];
  const centroid: Vec3 = [0, 1, 2].map((k) => tet.reduce((s, i) => s + pts[i][k], 0) / 4) as Vec3;
  const start: HFace[] = [];
  for (let [i, j, k] of [[ia, ib, ic], [ia, ic, id], [ia, id, ib], [ib, id, ic]]) {
    const n = crs(sub(pts[j], pts[i]), sub(pts[k], pts[i]));
    if (dot(n, sub(centroid, pts[i])) > 0) [j, k] = [k, j];
    start.push(make(i, j, k));
  }
  for (let idx = 0; idx < pts.length; idx++) {
    if (tet.includes(idx)) continue;
    for (const f of start) {
      if (dist(f, pts[idx]) > eps) { f.out.push(idx); break; }
    }
  }
  const stack = start.filter((f) => f.out.length);
  while (stack.length) {
    const f = stack.pop()!;
    if (!f.alive || !f.out.length) continue;
    const pIdx = argmax(f.out, (i) => dist(f, pts[i]));
    const p = pts[pIdx];
    const visible = [f];
    const isVisible = new Set<HFace>([f]);
    for (let q = 0; q < visible.length; q++) {
      const [i, j, k] = visible[q].v;
      for (const [e0, e1] of [[i, j], [j, k], [k, i]]) {
        const h = edges.get(ek(e1, e0));
        if (h && h.alive && !isVisible.has(h) && dist(h, p) > eps) {
          isVisible.add(h);
          visible.push(h);
        }
      }
    }
    const horizon: [number, number][] = [];
    const orphans: number[] = [];
    for (const g of visible) {
      const [i, j, k] = g.v;
      for (const e of [[i, j], [j, k], [k, i]] as [number, number][]) {
        const h = edges.get(ek(e[1], e[0]));
        if (!h || !isVisible.has(h)) horizon.push(e);
      }
      for (const o of g.out) orphans.push(o);
    }
    for (const g of visible) {
      g.alive = false;
      const [i, j, k] = g.v;
      for (const [e0, e1] of [[i, j], [j, k], [k, i]]) {
        if (edges.get(ek(e0, e1)) === g) edges.delete(ek(e0, e1));
      }
    }
    const created = horizon.map(([i, j]) => make(i, j, pIdx));
    for (const idx of orphans) {
      if (idx === pIdx) continue;
      for (const nf of created) {
        if (dist(nf, pts[idx]) > eps) { nf.out.push(idx); break; }
      }
    }
    for (const nf of created) if (nf.out.length) stack.push(nf);
  }
  return faces.filter((f) => f.alive).map((f) => f.v.map((i) => pts[i]));
}

export function convexHull2d(points: Vec2[]): Vec2[] {
  const seen = new Map<string, Vec2>();
  for (const [x, y] of points) {
    const p: Vec2 = [pyRoundTo(x, 9), pyRoundTo(y, 9)];
    seen.set(p.join(','), p);
  }
  const pts = [...seen.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const lower: Vec2[] = [], upper: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of pts.slice().reverse()) {
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// ---- mesh utilities ---------------------------------------------------------------------------

const vkey = (v: Vec3) => v[0] + ',' + v[1] + ',' + v[2];

/** How many edges have no matching opposite edge (0 for a closed, printable mesh). */
export function openEdges(polys: Poly[]): number {
  const key = (v: Vec3) => roundKey(v[0], 4) + ',' + roundKey(v[1], 4) + ',' + roundKey(v[2], 4);
  const edges = new Map<string, number>();
  for (const p of polys) {
    const vs = p.v.map(key);
    for (let i = 0; i < vs.length; i++) {
      const a = vs[i], b = vs[(i + 1) % vs.length];
      if (a !== b) edges.set(a + '|' + b, (edges.get(a + '|' + b) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, n] of edges) {
    const [a, b] = k.split('|');
    if ((edges.get(b + '|' + a) ?? 0) !== n) bad++;
  }
  return bad;
}

/**
 * After booleans a vertex of one face can sit in the middle of a neighbour's edge (a T-junction).
 * Every vertex lying on an edge is inserted into that edge; changed faces are re-triangulated
 * around their centre so no zero-area triangles appear.
 */
export function fixTJunctions(polys: Poly[]): Poly[] {
  const lineKey = (a: Vec3, b: Vec3): [string | null, Vec3 | null] => {
    let d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ln = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    if (ln < 1e-9) return [null, null];
    d = [d[0] / ln, d[1] / ln, d[2] / ln];
    for (const c of d) {
      if (Math.abs(c) > 1e-9) {
        if (c < 0) d = [-d[0], -d[1], -d[2]];
        break;
      }
    }
    const t = a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    const c: Vec3 = [a[0] - t * d[0], a[1] - t * d[1], a[2] - t * d[2]];
    return [[roundKey(d[0], 4), roundKey(d[1], 4), roundKey(d[2], 4),
      roundKey(c[0], 3), roundKey(c[1], 3), roundKey(c[2], 3)].join(','), d];
  };

  const lines = new Map<string, { d: Vec3; pts: Map<string, [Vec3, number]> }>();
  for (const p of polys) {
    const v = p.v;
    for (let i = 0; i < v.length; i++) {
      const a = v[i], b = v[(i + 1) % v.length];
      const [key, d] = lineKey(a, b);
      if (key === null) continue;
      let entry = lines.get(key);
      if (!entry) { entry = { d: d!, pts: new Map() }; lines.set(key, entry); }
      for (const q of [a, b]) {
        entry.pts.set(vkey(q), [q, q[0] * d![0] + q[1] * d![1] + q[2] * d![2]]);
      }
    }
  }
  const rows = new Map<string, { row: [Vec3, number][]; index: Map<string, number> }>();
  for (const [key, entry] of lines) {
    const row = [...entry.pts.values()].sort((x, y) => x[1] - y[1]);
    const index = new Map<string, number>();
    for (const [q, t] of row) if (!index.has(vkey(q))) index.set(vkey(q), t);
    rows.set(key, { row, index });
  }
  const out: Poly[] = [];
  for (const p of polys) {
    const v = p.v;
    const nv: Vec3[] = [];
    let changed = false;
    for (let i = 0; i < v.length; i++) {
      const a = v[i], b = v[(i + 1) % v.length];
      nv.push(a);
      const [key] = lineKey(a, b);
      if (key === null) continue;
      const { row, index } = rows.get(key)!;
      const ta = index.get(vkey(a))!, tb = index.get(vkey(b))!;
      const lo = Math.min(ta, tb), hi = Math.max(ta, tb);
      const mids = row.filter(([, t]) => lo + 1e-7 < t && t < hi - 1e-7).map(([q]) => q);
      if (mids.length) {
        if (ta > tb) mids.reverse();
        for (const m of mids) nv.push(m);
        changed = true;
      }
    }
    if (!changed) { out.push(p); continue; }
    let cx = 0, cy = 0, cz = 0;
    for (const q of nv) { cx += q[0]; cy += q[1]; cz += q[2]; }
    const centre: Vec3 = [cx / nv.length, cy / nv.length, cz / nv.length];
    for (let i = 0; i < nv.length; i++) out.push(new Poly([centre, nv[i], nv[(i + 1) % nv.length]], p.c, p.n, p.w));
  }
  return out;
}

export function volume(polys: Poly[]): number {
  let vol = 0;
  for (const p of polys) {
    const v = p.v;
    const a = v[0];
    for (let i = 1; i < v.length - 1; i++) {
      const b = v[i], c = v[i + 1];
      vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
  }
  return vol / 6;
}

export function triangleCount(polys: Poly[]): number {
  let n = 0;
  for (const p of polys) n += p.v.length - 2;
  return n;
}

/** Binary STL. */
export function stlBytes(polys: Poly[]): Uint8Array {
  const n = triangleCount(polys);
  const buf = new ArrayBuffer(84 + 50 * n);
  const bytes = new Uint8Array(buf);
  const header = 'Forma STL'.padEnd(80, ' ');
  for (let i = 0; i < 80; i++) bytes[i] = header.charCodeAt(i);
  const dv = new DataView(buf);
  dv.setUint32(80, n, true);
  let o = 84;
  for (const p of polys) {
    const v = p.v;
    const [nx, ny, nz] = p.n;
    const [x0, y0, z0] = v[0];
    for (let i = 1; i < v.length - 1; i++) {
      const [x1, y1, z1] = v[i];
      const [x2, y2, z2] = v[i + 1];
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
      dv.setFloat32(o + 12, x0, true); dv.setFloat32(o + 16, y0, true); dv.setFloat32(o + 20, z0, true);
      dv.setFloat32(o + 24, x1, true); dv.setFloat32(o + 28, y1, true); dv.setFloat32(o + 32, z1, true);
      dv.setFloat32(o + 36, x2, true); dv.setFloat32(o + 40, y2, true); dv.setFloat32(o + 44, z2, true);
      dv.setUint16(o + 48, 0, true);
      o += 50;
    }
  }
  return bytes;
}
