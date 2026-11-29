// High-level 3D modeling operations: .shell(wall:, open:), Loft, and .sweep(path:).

import { FormaError, Pos } from './errors.js';
import {
  bboxOf, csgSubtractMany, csgUnion, earClip, fan, makePoly, Poly, primBox, primCone,
  signedArea, triangleCount, Vec2, Vec3,
} from './geometry.js';
import { manifoldContours2d, manifoldOffset2d, manifoldUnion } from './manifold.js';
import type { ShapeMeta } from './bevel.js';

export const SHELL_FACES = ['none', 'top', 'bottom', 'front', 'back', 'left', 'right'] as const;
export type ShellFace = typeof SHELL_FACES[number];

const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vScale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vLen = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a: Vec3): Vec3 => {
  const l = vLen(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
};

function translatePolys(polys: Poly[], dx: number, dy: number, dz: number): Poly[] {
  const out: Poly[] = [];
  for (const p of polys) {
    const q = makePoly(p.v.map(([x, y, z]) => [x + dx, y + dy, z + dz] as Vec3), p.c);
    if (q) out.push(q);
  }
  return out;
}

function extrudeContoursSimple(contours: Vec2[][], z0: number, z1: number, pos: Pos): Poly[] {
  const outers: Vec2[][] = [];
  const holes: Vec2[][] = [];
  for (const r of contours) {
    if (r.length < 3) continue;
    if (signedArea(r) >= 0) outers.push(r);
    else holes.push([...r].reverse());
  }
  const buildSolid = (ring: Vec2[], za: number, zb: number): Poly[] => {
    const pts = signedArea(ring) < 0 ? [...ring].reverse() : ring;
    const tris: Poly[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const p1 = makePoly([[a[0], a[1], za], [b[0], b[1], za], [b[0], b[1], zb]]);
      const p2 = makePoly([[a[0], a[1], za], [b[0], b[1], zb], [a[0], a[1], zb]]);
      if (p1) tris.push(p1);
      if (p2) tris.push(p2);
    }
    const capTris = earClip(pts) ?? [];
    for (const [t0, t1, t2] of capTris) {
      const top = makePoly([[t0[0], t0[1], zb], [t1[0], t1[1], zb], [t2[0], t2[1], zb]]);
      const bot = makePoly([[t0[0], t0[1], za], [t2[0], t2[1], za], [t1[0], t1[1], za]]);
      if (top) tris.push(top);
      if (bot) tris.push(bot);
    }
    return tris;
  };
  const outerSolids = outers.map((r) => buildSolid(r, z0, z1));
  if (!outerSolids.length) return [];
  let base = outerSolids.length === 1 ? outerSolids[0] : csgUnion(outerSolids);
  if (holes.length) {
    const eps = 0.05;
    const holeSolids = holes.map((h) => buildSolid(h, z0 - eps, z1 + eps));
    base = csgSubtractMany(base, holeSolids);
  }
  return base;
}

// ---- .shell(wall:, open:) ----------------------------------------------------------------------

export function shell3d(
  polys: Poly[],
  wall: number,
  openFaces: Set<ShellFace>,
  meta: ShapeMeta | null,
  pos: Pos,
): Poly[] {
  if (wall <= 0) throw new FormaError('.shell: wall: must be greater than 0', pos);
  const eps = Math.max(0.2, wall * 0.25);

  // Fast-path 1: exact Box cavity
  if (meta && meta.kind === 'box') {
    const xMin = -meta.sx / 2 + (openFaces.has('left') ? -eps : wall);
    const xMax = meta.sx / 2 - (openFaces.has('right') ? -eps : wall);
    const yMin = -meta.sy / 2 + (openFaces.has('front') ? -eps : wall);
    const yMax = meta.sy / 2 - (openFaces.has('back') ? -eps : wall);
    const zMin = meta.z0 + (openFaces.has('bottom') ? -eps : wall);
    const zMax = meta.z0 + meta.sz - (openFaces.has('top') ? -eps : wall);
    if (xMax <= xMin + 1e-4 || yMax <= yMin + 1e-4 || zMax <= zMin + 1e-4) {
      throw new FormaError(`.shell: wall (${wall}mm) is too thick for this box`, pos);
    }
    const cavity = translatePolys(
      primBox(xMax - xMin, yMax - yMin, zMax - zMin, 0),
      (xMin + xMax) / 2,
      (yMin + yMax) / 2,
      zMin,
    );
    return csgSubtractMany(polys, [cavity]);
  }

  // Fast-path 2: exact Cylinder / Cone cavity (when only top/bottom or closed)
  const onlyTopBot = [...openFaces].every((f) => f === 'top' || f === 'bottom');
  if (meta && meta.kind === 'cone' && onlyTopBot) {
    const r1In = meta.r1 - wall;
    const r2In = meta.r2 - wall;
    const zMin = meta.z0 + (openFaces.has('bottom') ? -eps : wall);
    const zMax = meta.z0 + meta.h - (openFaces.has('top') ? -eps : wall);
    if (r1In <= 0.05 || r2In <= 0.05 || zMax <= zMin + 1e-4) {
      throw new FormaError(`.shell: wall (${wall}mm) is too thick for this cylinder/cone`, pos);
    }
    const cavity = translatePolys(primCone(r1In, r2In, zMax - zMin, meta.seg), 0, 0, zMin);
    return csgSubtractMany(polys, [cavity]);
  }

  // Fast-path 3: exact Extruded 2D profile cavity via Manifold 2D inward offset
  if (meta && meta.kind === 'extrude' && onlyTopBot) {
    const zMin = meta.z0 + (openFaces.has('bottom') ? -eps : wall);
    const zMax = meta.z0 + meta.h - (openFaces.has('top') ? -eps : wall);
    if (zMax <= zMin + 1e-4) {
      throw new FormaError(`.shell: wall (${wall}mm) is too thick for this extruded height`, pos);
    }
    const inner2d = manifoldOffset2d(meta.profilePolys, -wall, 'miter', 2, 16);
    if (inner2d && inner2d.length) {
      const contours = manifoldContours2d(inner2d, true);
      if (contours && contours.length) {
        const cavity = extrudeContoursSimple(contours, zMin, zMax, pos);
        if (cavity.length) return csgSubtractMany(polys, [cavity]);
      }
    }
    throw new FormaError(`.shell: wall (${wall}mm) is too thick for this extruded profile`, pos);
  }

  // General fallback: smooth inward vertex-normal offset + Manifold Difference
  const bb = bboxOf(polys);
  if (!bb) throw new FormaError('.shell: shape is empty', pos);
  const keyOf = (v: Vec3) => `${Math.round(v[0] * 1e5)},${Math.round(v[1] * 1e5)},${Math.round(v[2] * 1e5)}`;
  const normals = new Map<string, Vec3>();
  const triList: [Vec3, Vec3, Vec3][] = [];
  for (const p of polys) {
    for (const [a, b, c] of fan(p.v) as [Vec3, Vec3, Vec3][]) {
      triList.push([a, b, c]);
      const cr = vCross(vSub(b, a), vSub(c, a));
      for (const v of [a, b, c]) {
        const k = keyOf(v);
        const prev = normals.get(k);
        normals.set(k, prev ? vAdd(prev, cr) : cr);
      }
    }
  }
  const tol = 1e-2;
  const offsetVert = (v: Vec3): Vec3 => {
    const n = vNorm(normals.get(keyOf(v)) ?? [0, 0, 1]);
    let nx = v[0] - n[0] * wall;
    let ny = v[1] - n[1] * wall;
    let nz = v[2] - n[2] * wall;
    if (openFaces.has('left') && Math.abs(v[0] - bb[0][0]) <= tol) nx = bb[0][0] - eps;
    if (openFaces.has('right') && Math.abs(v[0] - bb[1][0]) <= tol) nx = bb[1][0] + eps;
    if (openFaces.has('front') && Math.abs(v[1] - bb[0][1]) <= tol) ny = bb[0][1] - eps;
    if (openFaces.has('back') && Math.abs(v[1] - bb[1][1]) <= tol) ny = bb[1][1] + eps;
    if (openFaces.has('bottom') && Math.abs(v[2] - bb[0][2]) <= tol) nz = bb[0][2] - eps;
    if (openFaces.has('top') && Math.abs(v[2] - bb[1][2]) <= tol) nz = bb[1][2] + eps;
    return [nx, ny, nz];
  };
  const innerPolys: Poly[] = [];
  for (const [a, b, c] of triList) {
    const q = makePoly([offsetVert(a), offsetVert(b), offsetVert(c)]);
    if (q) innerPolys.push(q);
  }
  if (!innerPolys.length) throw new FormaError(`.shell: wall (${wall}mm) is too thick for this shape`, pos);
  const res = csgSubtractMany(polys, [innerPolys]);
  if (!res.length || triangleCount(res) === 0) {
    throw new FormaError(`.shell: wall (${wall}mm) removed the entire shape`, pos);
  }
  return res;
}

// ---- Contour resampling & Catmull-Rom helpers --------------------------------------------------

function resampleRing(ring: Vec2[], count: number): Vec2[] {
  const pts = signedArea(ring) < 0 ? [...ring].reverse() : [...ring];
  const n = pts.length;
  const cum: number[] = [0];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  if (total < 1e-9) return Array.from({ length: count }, () => pts[0]);
  const out: Vec2[] = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / count;
    while (seg < n - 1 && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-12 ? (target - cum[seg]) / segLen : 0;
    const a = pts[seg], b = pts[(seg + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

function alignRingShift(prev: Vec2[], next: Vec2[]): Vec2[] {
  const n = next.length;
  let bestShift = 0;
  let bestCost = Infinity;
  for (let s = 0; s < n; s++) {
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const a = prev[i], b = next[(i + s) % n];
      const dx = a[0] - b[0], dy = a[1] - b[1];
      cost += dx * dx + dy * dy;
    }
    if (cost < bestCost) { bestCost = cost; bestShift = s; }
  }
  return bestShift === 0 ? next : [...next.slice(bestShift), ...next.slice(0, bestShift)];
}

function catmullRom1(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    (2 * p1)
    + (-p0 + p2) * t
    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function stitchRings3d(stations: Vec3[][], closed: boolean, pos: Pos): Poly[] {
  const m = stations.length;
  const n = stations[0].length;
  const polys: Poly[] = [];
  const segs = closed ? m : m - 1;
  for (let s = 0; s < segs; s++) {
    const r0 = stations[s];
    const r1 = stations[(s + 1) % m];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p1 = makePoly([r0[i], r0[j], r1[j]]);
      const p2 = makePoly([r0[i], r1[j], r1[i]]);
      if (p1) polys.push(p1);
      if (p2) polys.push(p2);
    }
  }
  if (!closed) {
    // Cap station 0 (normal pointing backward) and station m-1 (normal pointing forward)
    const cap = (ring3d: Vec3[], flip: boolean) => {
      // Project onto local 2D basis of the ring plane
      const origin = ring3d[0];
      let normal: Vec3 = [0, 0, 0];
      for (let i = 0; i < ring3d.length; i++) {
        const a = vSub(ring3d[i], origin);
        const b = vSub(ring3d[(i + 1) % ring3d.length], origin);
        normal = vAdd(normal, vCross(a, b));
      }
      const nz = vNorm(normal);
      const ref: Vec3 = Math.abs(nz[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const nx = vNorm(vCross(ref, nz));
      const ny = vCross(nz, nx);
      const pts2d: Vec2[] = ring3d.map((p) => {
        const d = vSub(p, origin);
        return [vDot(d, nx), vDot(d, ny)];
      });
      if (signedArea(pts2d) < 0) {
        pts2d.reverse();
        ring3d = [...ring3d].reverse();
      }
      const capTris = earClip(pts2d) ?? [];
      const to3d = (pt: Vec2): Vec3 => vAdd(origin, vAdd(vScale(nx, pt[0]), vScale(ny, pt[1])));
      for (const [t0, t1, t2] of capTris) {
        const p0 = to3d(t0), p1 = to3d(t1), p2 = to3d(t2);
        const tri = flip ? [p0, p2, p1] : [p0, p1, p2];
        const q = makePoly(tri);
        if (q) polys.push(q);
      }
    };
    cap(stations[0], true);
    cap(stations[m - 1], false);
  }
  return manifoldUnion([polys]) ?? polys;
}

// ---- Loft (linear + optional smooth Catmull-Rom) -----------------------------------------------

export interface LoftProfile {
  polys2d: Poly[];
  z: number;
}

export function loft3d(
  profiles: LoftProfile[],
  smooth: boolean,
  segments: number | null,
  pos: Pos,
): Poly[] {
  if (profiles.length < 2) throw new FormaError('Loft needs at least 2 2D profiles', pos);
  const sorted = [...profiles].sort((a, b) => a.z - b.z);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].z - sorted[i - 1].z < 1e-5) {
      throw new FormaError('Loft profiles must have distinct Z heights (use .at(z: ...) or Loft(height: ...))', pos);
    }
  }

  const parsed = sorted.map((pr, idx) => {
    const contours = manifoldContours2d(pr.polys2d, true);
    if (!contours || !contours.length) throw new FormaError(`Loft profile ${idx + 1} is empty`, pos);
    const outers = contours.filter((c) => c.length >= 3 && signedArea(c) > 0);
    const holes = contours.filter((c) => c.length >= 3 && signedArea(c) < 0).map((c) => [...c].reverse());
    if (outers.length !== 1) {
      throw new FormaError(`Loft profile ${idx + 1} must be a single connected 2D outline (got ${outers.length})`, pos);
    }
    return { outer: outers[0], holes, z: pr.z };
  });

  const holeCount = parsed[0].holes.length;
  const allMatchHoles = holeCount > 0 && parsed.every((p) => p.holes.length === holeCount);
  const maxVerts = Math.max(...parsed.map((p) => p.outer.length));
  const ringSegs = segments !== null ? Math.max(8, Math.round(segments)) : Math.max(32, Math.min(128, maxVerts));

  const buildLoftFromRings = (rings2d: Vec2[][], zs: number[], extendCaps = 0): Poly[] => {
    const resampled: Vec2[][] = [];
    for (let i = 0; i < rings2d.length; i++) {
      let r = resampleRing(rings2d[i], ringSegs);
      if (i > 0) r = alignRingShift(resampled[i - 1], r);
      resampled.push(r);
    }
    let stations: Vec3[][];
    if (smooth && resampled.length >= 3) {
      const sub = 6;
      stations = [];
      const m = resampled.length;
      for (let s = 0; s < m - 1; s++) {
        const i0 = Math.max(0, s - 1);
        const i1 = s;
        const i2 = s + 1;
        const i3 = Math.min(m - 1, s + 2);
        const steps = s === m - 2 ? sub + 1 : sub;
        for (let k = 0; k < steps; k++) {
          const t = k / sub;
          const z = catmullRom1(zs[i0], zs[i1], zs[i2], zs[i3], t);
          const ring: Vec3[] = [];
          for (let v = 0; v < ringSegs; v++) {
            const x = catmullRom1(resampled[i0][v][0], resampled[i1][v][0], resampled[i2][v][0], resampled[i3][v][0], t);
            const y = catmullRom1(resampled[i0][v][1], resampled[i1][v][1], resampled[i2][v][1], resampled[i3][v][1], t);
            ring.push([x, y, z]);
          }
          stations.push(ring);
        }
      }
    } else {
      stations = resampled.map((r, i) => r.map(([x, y]) => [x, y, zs[i]] as Vec3));
    }
    if (extendCaps > 0 && stations.length >= 2) {
      stations[0] = stations[0].map(([x, y, z]) => [x, y, z - extendCaps] as Vec3);
      stations[stations.length - 1] = stations[stations.length - 1].map(([x, y, z]) => [x, y, z + extendCaps] as Vec3);
    }
    return stitchRings3d(stations, false, pos);
  };

  const zs = parsed.map((p) => p.z);
  let solid = buildLoftFromRings(parsed.map((p) => p.outer), zs);
  if (allMatchHoles) {
    const holeSolids: Poly[][] = [];
    for (let h = 0; h < holeCount; h++) {
      holeSolids.push(buildLoftFromRings(parsed.map((p) => p.holes[h]), zs, 0.05));
    }
    solid = csgSubtractMany(solid, holeSolids);
  }
  return solid;
}

// ---- .sweep(path:) (parallel-transport frames) -------------------------------------------------

export interface SweepOptions {
  closed: boolean;
  twistRad: number;
  scaleEnd: [number, number];
  smooth: boolean;
}

function subdividePath(pts: Vec3[], closed: boolean, sub = 6): Vec3[] {
  const m = pts.length;
  if (m < 3) return pts;
  const out: Vec3[] = [];
  const segs = closed ? m : m - 1;
  for (let s = 0; s < segs; s++) {
    const p0 = closed ? pts[(s - 1 + m) % m] : pts[Math.max(0, s - 1)];
    const p1 = pts[s];
    const p2 = pts[(s + 1) % m];
    const p3 = closed ? pts[(s + 2) % m] : pts[Math.min(m - 1, s + 2)];
    const steps = !closed && s === segs - 1 ? sub + 1 : sub;
    for (let k = 0; k < steps; k++) {
      const t = k / sub;
      out.push([
        catmullRom1(p0[0], p1[0], p2[0], p3[0], t),
        catmullRom1(p0[1], p1[1], p2[1], p3[1], t),
        catmullRom1(p0[2], p1[2], p2[2], p3[2], t),
      ]);
    }
  }
  return out;
}

export function sweep3d(profilePolys: Poly[], rawPath: Vec3[], opts: SweepOptions, pos: Pos): Poly[] {
  if (rawPath.length < (opts.closed ? 3 : 2)) {
    throw new FormaError(`.sweep: path needs at least ${opts.closed ? 3 : 2} points`, pos);
  }
  const contours = manifoldContours2d(profilePolys, true);
  if (!contours || !contours.length) throw new FormaError('.sweep: 2D profile is empty', pos);
  const outers = contours.filter((c) => c.length >= 3 && signedArea(c) > 0);
  const holes = contours.filter((c) => c.length >= 3 && signedArea(c) < 0).map((c) => [...c].reverse());
  if (!outers.length) throw new FormaError('.sweep: 2D profile has no outer contour', pos);

  const path = opts.smooth ? subdividePath(rawPath, opts.closed) : rawPath;
  const m = path.length;

  // Compute tangents
  const tangents: Vec3[] = [];
  for (let i = 0; i < m; i++) {
    let dir: Vec3;
    if (opts.closed) {
      dir = vSub(path[(i + 1) % m], path[(i - 1 + m) % m]);
    } else if (i === 0) {
      dir = vSub(path[1], path[0]);
    } else if (i === m - 1) {
      dir = vSub(path[m - 1], path[m - 2]);
    } else {
      dir = vAdd(vNorm(vSub(path[i], path[i - 1])), vNorm(vSub(path[i + 1], path[i])));
    }
    if (vLen(dir) < 1e-9) throw new FormaError('.sweep: path contains duplicate or zero-length segments', pos);
    tangents.push(vNorm(dir));
  }

  // Parallel-transport (rotation-minimizing) frames
  const normals: Vec3[] = [];
  const binormals: Vec3[] = [];
  const ref0: Vec3 = Math.abs(tangents[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let n0 = vNorm(vCross(ref0, tangents[0]));
  let b0 = vCross(tangents[0], n0);
  normals.push(n0);
  binormals.push(b0);
  for (let i = 1; i < m; i++) {
    const prevN = normals[i - 1];
    const t = tangents[i];
    const proj = vSub(prevN, vScale(t, vDot(prevN, t)));
    const ni = vLen(proj) > 1e-9 ? vNorm(proj) : normals[i - 1];
    normals.push(ni);
    binormals.push(vCross(t, ni));
  }

  // Eliminate residual seam twist on closed paths
  let closureTwist = 0;
  if (opts.closed) {
    const lastN = normals[m - 1];
    const t0 = tangents[0];
    const proj = vNorm(vSub(lastN, vScale(t0, vDot(lastN, t0))));
    const cosA = Math.max(-1, Math.min(1, vDot(proj, normals[0])));
    const sinA = vDot(vCross(proj, normals[0]), t0);
    closureTwist = Math.atan2(sinA, cosA);
  }

  // Cumulative arc length for twist/scale interpolation
  const arc: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i < m; i++) {
    totalLen += vLen(vSub(path[i], path[i - 1]));
    arc.push(totalLen);
  }
  if (opts.closed) totalLen += vLen(vSub(path[0], path[m - 1]));
  if (totalLen < 1e-9) throw new FormaError('.sweep: path length is zero', pos);

  const sweepRing = (ring2d: Vec2[], extendEnds = 0): Poly[] => {
    const stations: Vec3[][] = [];
    for (let i = 0; i < m; i++) {
      const frac = arc[i] / totalLen;
      const ang = opts.twistRad * frac + (opts.closed ? closureTwist * (i / m) : 0);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const sx = 1 + (opts.scaleEnd[0] - 1) * frac;
      const sy = 1 + (opts.scaleEnd[1] - 1) * frac;
      const ni = normals[i], bi = binormals[i];
      const rx: Vec3 = vAdd(vScale(ni, ca), vScale(bi, sa));
      const ry: Vec3 = vAdd(vScale(ni, -sa), vScale(bi, ca));
      let center = path[i];
      if (!opts.closed && extendEnds > 0) {
        if (i === 0) center = vSub(center, vScale(tangents[0], extendEnds));
        else if (i === m - 1) center = vAdd(center, vScale(tangents[m - 1], extendEnds));
      }
      stations.push(ring2d.map(([x, y]) => vAdd(center, vAdd(vScale(rx, x * sx), vScale(ry, y * sy)))));
    }
    return stitchRings3d(stations, opts.closed, pos);
  };

  const outerSolids = outers.map((r) => sweepRing(r));
  let solid = outerSolids.length === 1 ? outerSolids[0] : csgUnion(outerSolids);
  if (holes.length) {
    const holeSolids = holes.map((h) => sweepRing(h, opts.closed ? 0 : 0.05));
    solid = csgSubtractMany(solid, holeSolids);
  }
  return solid;
}
