// 2D and 3D fillet and chamfer geometry (using Manifold for fast, watertight meshes).

import { FormaError, Pos } from './errors.js';
import { bboxOf, makePoly, Poly, prism2d, primBox, segmentsFor, Vec2, Vec3 } from './geometry.js';
import { manifoldChamfer2d, manifoldContours2d, manifoldDifference, manifoldFillet2d, manifoldHull3d } from './manifold.js';

export const EDGE_SELECTORS = [
  'all', 'top', 'bottom', 'vertical', 'horizontal',
  'x', 'y', 'z', 'front', 'back', 'left', 'right',
] as const;

export type EdgeSelector = typeof EDGE_SELECTORS[number];
export type BevelKind = 'fillet' | 'chamfer';

export interface CapBevel {
  kind: BevelKind;
  size: number;
  seg: number;
}

export type ShapeMeta =
  | {
      kind: 'box';
      sx: number; sy: number; sz: number; z0: number;
      vBevel?: CapBevel;
      topBevel?: CapBevel;
      bottomBevel?: CapBevel;
    }
  | {
      kind: 'cone';
      r1: number; r2: number; h: number; seg: number; z0: number;
      topBevel?: CapBevel;
      bottomBevel?: CapBevel;
    }
  | {
      kind: 'extrude';
      profilePolys: Poly[];
      h: number;
      z0: number;
    };

/** The 12 edges of an axis-aligned box, encoded as axis + sign bits (0 = min, 1 = max). */
type BoxEdgeId =
  | 'z00' | 'z10' | 'z11' | 'z01' // vertical (parallel to Z): (xBit, yBit)
  | 'x00' | 'x10' | 'x11' | 'x01' // parallel to X: (yBit, zBit)
  | 'y00' | 'y10' | 'y11' | 'y01'; // parallel to Y: (xBit, zBit)

const ALL_BOX_EDGES: BoxEdgeId[] = [
  'z00', 'z10', 'z11', 'z01',
  'x00', 'x10', 'x11', 'x01',
  'y00', 'y10', 'y11', 'y01',
];

function resolveBoxEdges(selectors: EdgeSelector[]): Set<BoxEdgeId> {
  const out = new Set<BoxEdgeId>();
  const add = (...ids: BoxEdgeId[]) => { for (const id of ids) out.add(id); };
  for (const s of selectors) {
    switch (s) {
      case 'all': add(...ALL_BOX_EDGES); break;
      case 'vertical':
      case 'z': add('z00', 'z10', 'z11', 'z01'); break;
      case 'x': add('x00', 'x10', 'x11', 'x01'); break;
      case 'y': add('y00', 'y10', 'y11', 'y01'); break;
      case 'horizontal': add('x00', 'x10', 'x11', 'x01', 'y00', 'y10', 'y11', 'y01'); break;
      case 'top': add('x01', 'x11', 'y01', 'y11'); break;
      case 'bottom': add('x00', 'x10', 'y00', 'y10'); break;
      case 'front': add('x00', 'x01', 'z00', 'z10'); break; // minY
      case 'back': add('x10', 'x11', 'z11', 'z01'); break;  // maxY
      case 'left': add('y00', 'y01', 'z00', 'z01'); break;  // minX
      case 'right': add('y10', 'y11', 'z10', 'z11'); break; // maxX
    }
  }
  return out;
}

/** 2D rounded or chamfered rectangle outline centered at (0, 0). */
function rectOutline2d(sx: number, sy: number, bevel?: CapBevel): Vec2[] {
  const hx = sx / 2, hy = sy / 2;
  if (!bevel || bevel.size <= 1e-9) {
    return [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
  }
  const s = Math.min(bevel.size, hx - 1e-6, hy - 1e-6);
  if (bevel.kind === 'chamfer') {
    return [
      [-hx + s, -hy], [hx - s, -hy], [hx, -hy + s], [hx, hy - s],
      [hx - s, hy], [-hx + s, hy], [-hx, hy - s], [-hx, -hy + s],
    ];
  }
  const steps = Math.max(2, Math.ceil(bevel.seg / 4));
  const corners: [number, number, number][] = [
    [hx - s, -hy + s, -Math.PI / 2],
    [hx - s, hy - s, 0],
    [-hx + s, hy - s, Math.PI / 2],
    [-hx + s, -hy + s, Math.PI],
  ];
  const pts: Vec2[] = [];
  for (const [cx, cy, a0] of corners) {
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (Math.PI / 2) * (k / steps);
      pts.push([cx + s * Math.cos(a), cy + s * Math.sin(a)]);
    }
  }
  return pts;
}

/** Exact convex box with optional vertical + top + bottom fillets/chamfers via Manifold 3D Hull. */
function buildConvexBeveledBox(
  sx: number, sy: number, sz: number, z0: number,
  vBevel?: CapBevel, topBevel?: CapBevel, bottomBevel?: CapBevel,
): Poly[] | null {
  const z1 = z0 + sz;
  const layers: { z: number; inset: number }[] = [];

  if (bottomBevel && bottomBevel.size > 1e-9) {
    const b = bottomBevel.size;
    if (bottomBevel.kind === 'chamfer') {
      layers.push({ z: z0, inset: b }, { z: z0 + b, inset: 0 });
    } else {
      const steps = Math.max(2, Math.ceil(bottomBevel.seg / 4));
      for (let k = 0; k <= steps; k++) {
        const th = (Math.PI / 2) * (k / steps);
        layers.push({ z: z0 + b * (1 - Math.cos(th)), inset: b * (1 - Math.sin(th)) });
      }
    }
  } else {
    layers.push({ z: z0, inset: 0 });
  }

  if (topBevel && topBevel.size > 1e-9) {
    const t = topBevel.size;
    if (topBevel.kind === 'chamfer') {
      layers.push({ z: z1 - t, inset: 0 }, { z: z1, inset: t });
    } else {
      const steps = Math.max(2, Math.ceil(topBevel.seg / 4));
      for (let k = 0; k <= steps; k++) {
        const th = (Math.PI / 2) * (k / steps);
        layers.push({ z: z1 - t * (1 - Math.sin(th)), inset: t * (1 - Math.cos(th)) });
      }
    }
  } else {
    layers.push({ z: z1, inset: 0 });
  }

  const pts: Vec3[] = [];
  for (const { z, inset } of layers) {
    const wx = sx - 2 * inset;
    const wy = sy - 2 * inset;
    if (wx <= 1e-6 || wy <= 1e-6) continue;
    const vb: CapBevel | undefined = vBevel
      ? { ...vBevel, size: Math.max(0, vBevel.size - inset) }
      : undefined;
    const ring = rectOutline2d(wx, wy, vb);
    for (const [x, y] of ring) pts.push([x, y, z]);
  }
  return manifoldHull3d(pts);
}

/** Build a single edge-cutter solid for one edge of box [x0..x1] x [y0..y1] x [z0..z1]. */
function buildBoxEdgeCutter(
  edge: BoxEdgeId, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number,
  kind: BevelKind, size: number, seg: number,
): Poly[] {
  const pad = Math.max(size * 0.5, 0.5);
  const eps = Math.max(size * 0.25, 0.2);

  // Build 2D cutter cross-section in local (u, v) where corner is at (0, 0) and box interior is u < 0, v < 0.
  // Cutter covers the corner region outside the fillet arc / chamfer line, extending +eps outside.
  const profile2d = (): Vec2[] => {
    if (kind === 'chamfer') {
      return [[eps, eps], [-size, eps], [-size, 0], [0, -size], [eps, -size]];
    }
    const steps = Math.max(2, Math.ceil(seg / 4));
    const pts: Vec2[] = [[eps, eps], [-size, eps]];
    // Quarter-circle arc centered at (-size, -size) from angle PI/2 (-size, 0) to 0 (0, -size)
    for (let k = 0; k <= steps; k++) {
      const a = (Math.PI / 2) * (1 - k / steps);
      pts.push([-size + size * Math.cos(a), -size + size * Math.sin(a)]);
    }
    pts.push([eps, -size]);
    return pts;
  };

  // Orient (u, v) for corner signs (su, sv) in {-1, +1} where +1 means max face, -1 means min face.
  const base2d = profile2d();
  const orient = (su: number, sv: number, cu: number, cv: number): Vec2[] => {
    const pts = base2d.map(([u, v]): Vec2 => [cu + su * u, cv + sv * v]);
    if (su * sv < 0) pts.reverse();
    return pts;
  };

  const axis = edge[0];
  const b0 = edge[1] === '1' ? 1 : -1;
  const b1 = edge[2] === '1' ? 1 : -1;

  if (axis === 'z') {
    const cx = b0 > 0 ? x1 : x0;
    const cy = b1 > 0 ? y1 : y0;
    const prism = prism2d(orient(b0, b1, cx, cy), 'bevel', null);
    const len = (z1 - z0) + 2 * pad;
    return prism.map((p) => makePoly(p.v.map(([x, y, z]): Vec3 => [x, y, z0 - pad + z * len]))!).filter(Boolean);
  }
  if (axis === 'x') {
    // 2D plane is (y, z), extruded along X from x0 - pad to x1 + pad
    const cy = b0 > 0 ? y1 : y0;
    const cz = b1 > 0 ? z1 : z0;
    const prism = prism2d(orient(b0, b1, cy, cz), 'bevel', null);
    const len = (x1 - x0) + 2 * pad;
    return prism.map((p) => makePoly(p.v.map(([y, z, t]): Vec3 => [x0 - pad + t * len, y, z]))!).filter(Boolean);
  }
  // axis === 'y': 2D plane is (x, z), extruded along Y from y0 - pad to y1 + pad
  const cx = b0 > 0 ? x1 : x0;
  const cz = b1 > 0 ? z1 : z0;
  const prism = prism2d(orient(b0, b1, cx, cz), 'bevel', null);
  const len = (y1 - y0) + 2 * pad;
  // Map (x, z, t) -> (x, y0 - pad + t * len, z); determinant is -1 so reverse vertex order!
  return prism.map((p) => makePoly(p.v.map(([x, z, t]): Vec3 => [x, y0 - pad + t * len, z]).reverse())!).filter(Boolean);
}

/** Build a Cylinder/Cone with optional top and/or bottom fillet/chamfer via exact profile revolution. */
function buildBeveledCone(
  r1: number, r2: number, h: number, seg: number, z0: number,
  topBevel?: CapBevel, bottomBevel?: CapBevel,
): Poly[] {
  const z1 = z0 + h;
  const profile: Vec2[] = [[0, z0]];

  // Bottom outer corner at (r1, z0)
  if (r1 > 1e-6) {
    if (bottomBevel && bottomBevel.size > 1e-9) {
      const b = bottomBevel.size;
      const dx = r2 - r1, dy = h;
      const sideLen = Math.hypot(dx, dy);
      const sx = dx / sideLen, sy = dy / sideLen; // unit vector along side wall upward
      if (bottomBevel.kind === 'chamfer') {
        profile.push([Math.max(0, r1 - b), z0]);
        profile.push([Math.max(0, r1 + sx * b), z0 + sy * b]);
      } else {
        const steps = Math.max(2, Math.ceil(bottomBevel.seg / 4));
        // Fillet tangent to horizontal bottom (normal 0,-1) and side wall (outward normal sy,-sx)
        const nOutX = sy, nOutY = -sx;
        const bisX = nOutX, bisY = nOutY - 1;
        const sinHalf = Math.hypot(bisX, bisY) / 2;
        const tDist = b / Math.max(Math.sqrt(1 - sinHalf * sinHalf) / Math.max(sinHalf, 1e-6), 1e-6);
        // Tangent points along bottom (-1, 0) and side (+sx, +sy)
        const pStart: Vec2 = [r1 - tDist, z0];
        const cx = pStart[0], cy = z0 + b;
        const a0 = -Math.PI / 2;
        const a1 = Math.atan2(nOutY, nOutX);
        for (let k = 0; k <= steps; k++) {
          const a = a0 + (a1 - a0) * (k / steps);
          profile.push([Math.max(0, cx + b * Math.cos(a)), cy + b * Math.sin(a)]);
        }
      }
    } else {
      profile.push([r1, z0]);
    }
  }

  // Top outer corner at (r2, z1)
  if (r2 > 1e-6) {
    if (topBevel && topBevel.size > 1e-9) {
      const t = topBevel.size;
      const dx = r1 - r2, dy = -h;
      const sideLen = Math.hypot(dx, dy);
      const sx = dx / sideLen, sy = dy / sideLen; // unit vector along side wall downward
      if (topBevel.kind === 'chamfer') {
        profile.push([Math.max(0, r2 + sx * t), z1 + sy * t]);
        profile.push([Math.max(0, r2 - t), z1]);
      } else {
        const steps = Math.max(2, Math.ceil(topBevel.seg / 4));
        const nOutX = -sy, nOutY = sx;
        const bisX = nOutX, bisY = nOutY + 1;
        const sinHalf = Math.hypot(bisX, bisY) / 2;
        const tDist = t / Math.max(Math.sqrt(1 - sinHalf * sinHalf) / Math.max(sinHalf, 1e-6), 1e-6);
        const pEnd: Vec2 = [r2 - tDist, z1];
        const cx = pEnd[0], cy = z1 - t;
        const a0 = Math.atan2(nOutY, nOutX);
        const a1 = Math.PI / 2;
        for (let k = 0; k <= steps; k++) {
          const a = a0 + (a1 - a0) * (k / steps);
          profile.push([Math.max(0, cx + t * Math.cos(a)), cy + t * Math.sin(a)]);
        }
      }
    } else {
      profile.push([r2, z1]);
    }
  }

  profile.push([0, z1]);

  // Revolve profile around Z axis with `seg` segments
  const out: Poly[] = [];
  const pt = (p: Vec2, j: number): Vec3 => {
    const th = (2 * Math.PI * (j % seg)) / seg;
    return [p[0] * Math.cos(th), p[0] * Math.sin(th), p[1]];
  };
  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i], b = profile[i + 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) continue;
    for (let j = 0; j < seg; j++) {
      const p = makePoly([pt(a, j), pt(a, j + 1), pt(b, j + 1), pt(b, j)]);
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * Build contour-following 3D bevel cutters for every edge (at any angle, including curves and holes)
 * of a 2D extrusion along its top (z = z1) and/or bottom (z = z0) cap.
 */
function buildExtrudeEdgeCutters(
  rings: Vec2[][], z0: number, z1: number,
  wantsTop: boolean, wantsBot: boolean,
  kind: BevelKind, size: number, seg: number,
): Poly[][] {
  const eps = Math.max(size * 0.25, 0.15);
  const steps = kind === 'fillet' ? Math.max(2, Math.min(4, Math.ceil(seg / 4))) : 1;

  // Cross-section profile in (d, z) for a cap at zCap with sign sz (+1 for top, -1 for bottom):
  // d < 0 is inside the solid, d > 0 is outside the solid.
  // IMPORTANT: pts[0] = [eps, zCap + sz * eps] is ALWAYS kept at index 0 because it is the
  // star-center of this concave L-shaped polygon (fan triangulation from pts[0] never crosses the arc).
  const makeProfile = (zCap: number, sz: 1 | -1): [number, number][] => {
    const rest: [number, number][] = [[-size, zCap + sz * eps]];
    if (kind === 'chamfer') {
      rest.push([-size, zCap], [0, zCap - sz * size]);
    } else {
      for (let k = 0; k <= steps; k++) {
        const a = (Math.PI / 2) * (1 - k / steps); // PI/2 -> 0
        rest.push([-size + size * Math.cos(a), zCap - sz * (size - size * Math.sin(a))]);
      }
    }
    rest.push([eps, zCap - sz * size]);
    if (sz < 0) rest.reverse();
    return [[eps, zCap + sz * eps], ...rest];
  };

  const capProfiles: [number, number][][] = [];
  if (wantsTop) capProfiles.push(makeProfile(z1, 1));
  if (wantsBot) capProfiles.push(makeProfile(z0, -1));

  const cutters: Poly[][] = [];

  for (const ring of rings) {
    const n = ring.length;
    if (n < 3) continue;

    // Outward unit normal for each edge (works for both CCW outer contours and CW holes)
    const normals: Vec2[] = new Array(n);
    const lengths: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      lengths[i] = len;
      normals[i] = len > 1e-9 ? [dy / len, -dx / len] : [0, 0];
    }

    // Separate inward (exact offset intersection, up to 6x for acute concave corners like M/R/A)
    // and outward (clamped to 2x to prevent spikes) miter vectors so ridges stay parallel to every edge.
    const mitersIn: Vec2[] = new Array(n);
    const mitersOut: Vec2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const n0 = normals[(i - 1 + n) % n];
      const n1 = normals[i];
      const bx = n0[0] + n1[0], by = n0[1] + n1[1];
      const blen = Math.hypot(bx, by);
      if (blen < 1e-6) {
        mitersIn[i] = n1;
        mitersOut[i] = n1;
      } else {
        const dot = (bx * n1[0] + by * n1[1]) / blen;
        const sIn = Math.min(6.0, 1 / Math.max(dot, 0.16));
        const sOut = Math.min(2.0, 1 / Math.max(dot, 0.5));
        mitersIn[i] = [(bx / blen) * sIn, (by / blen) * sIn];
        mitersOut[i] = [(bx / blen) * sOut, (by / blen) * sOut];
      }
    }

    // Check if every edge in this ring can use mitered cross-sections without inverting
    let allMiterValid = true;
    const edgeMiterOk: boolean[] = new Array(n);
    for (let i = 0; i < n; i++) {
      if (lengths[i] < 1e-6) { edgeMiterOk[i] = false; allMiterValid = false; continue; }
      const a = ring[i], b = ring[(i + 1) % n];
      const maIn = mitersIn[i], mbIn = mitersIn[(i + 1) % n];
      const maOut = mitersOut[i], mbOut = mitersOut[(i + 1) % n];
      const tx = (b[0] - a[0]) / lengths[i], ty = (b[1] - a[1]) / lengths[i];
      const inProj = (b[0] - size * mbIn[0] - (a[0] - size * maIn[0])) * tx
        + (b[1] - size * mbIn[1] - (a[1] - size * maIn[1])) * ty;
      const outProj = (b[0] + eps * mbOut[0] - (a[0] + eps * maOut[0])) * tx
        + (b[1] + eps * mbOut[1] - (a[1] + eps * maOut[1])) * ty;
      const ok = inProj > lengths[i] * 0.05 && outProj > lengths[i] * 0.05;
      edgeMiterOk[i] = ok;
      if (!ok) allMiterValid = false;
    }

    const evalPoint = (pt: Vec2, vIn: Vec2, vOut: Vec2, d: number, z: number): Vec3 => {
      const v = d < 0 ? vIn : vOut;
      return [pt[0] + d * v[0], pt[1] + d * v[1], z];
    };

    for (const prof of capProfiles) {
      const m = prof.length;
      if (allMiterValid) {
        // Seamless closed tubular ring: zero internal end-caps, exact shared vertices!
        const loops: Vec3[][] = ring.map((pt, i) =>
          prof.map(([d, z]) => evalPoint(pt, mitersIn[i], mitersOut[i], d, z)));
        const ringPolys: Poly[] = [];
        for (let i = 0; i < n; i++) {
          const loopA = loops[i];
          const loopB = loops[(i + 1) % n];
          for (let k = 0; k < m; k++) {
            const kn = (k + 1) % m;
            const t1 = makePoly([loopA[k], loopB[k], loopB[kn]]);
            const t2 = makePoly([loopA[k], loopB[kn], loopA[kn]]);
            if (t1) ringPolys.push(t1);
            if (t2) ringPolys.push(t2);
          }
        }
        if (ringPolys.length >= 4) cutters.push(ringPolys);
        continue;
      }

      // Per-edge capped prisms (with explicit star-center fan triangles from loop[0] so concave caps never self-intersect)
      for (let i = 0; i < n; i++) {
        if (lengths[i] < 1e-6) continue;
        const a = ring[i], b = ring[(i + 1) % n];
        const vaIn = edgeMiterOk[i] ? mitersIn[i] : normals[i];
        const vbIn = edgeMiterOk[i] ? mitersIn[(i + 1) % n] : normals[i];
        const vaOut = edgeMiterOk[i] ? mitersOut[i] : normals[i];
        const vbOut = edgeMiterOk[i] ? mitersOut[(i + 1) % n] : normals[i];

        const loopA: Vec3[] = prof.map(([d, z]) => evalPoint(a, vaIn, vaOut, d, z));
        const loopB: Vec3[] = prof.map(([d, z]) => evalPoint(b, vbIn, vbOut, d, z));

        const edgePolys: Poly[] = [];
        for (let k = 1; k < m - 1; k++) {
          const ca = makePoly([loopA[0], loopA[k], loopA[k + 1]]);
          const cb = makePoly([loopB[0], loopB[k + 1], loopB[k]]);
          if (ca) edgePolys.push(ca);
          if (cb) edgePolys.push(cb);
        }
        for (let k = 0; k < m; k++) {
          const kn = (k + 1) % m;
          const t1 = makePoly([loopA[k], loopB[k], loopB[kn]]);
          const t2 = makePoly([loopA[k], loopB[kn], loopA[kn]]);
          if (t1) edgePolys.push(t1);
          if (t2) edgePolys.push(t2);
        }
        if (edgePolys.length >= 4) cutters.push(edgePolys);
      }
    }
  }
  return cutters;
}

/** Apply 2D fillet or chamfer to a 2D shape. */
export function applyBevel2d(polys: Poly[], kind: BevelKind, size: number, segOverride: number | null, pos: Pos): Poly[] {
  const seg = segmentsFor(Math.max(size, 1), segOverride);
  const res = kind === 'fillet' ? manifoldFillet2d(polys, size, seg) : manifoldChamfer2d(polys, size);
  if (res === null) throw new FormaError(`${kind} failed — check that the 2D shape is valid`, pos);
  if (!res.length) throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for this 2D shape`, pos);
  return res;
}

/** Apply 3D fillet or chamfer to a shape (with exact fast paths for Box & Cylinder/Cone, and cutter fallback for any solid). */
export function applyBevel3d(
  polys: Poly[],
  meta: ShapeMeta | null,
  kind: BevelKind,
  size: number,
  selectors: EdgeSelector[],
  segOverride: number | null,
  pos: Pos,
): { polys: Poly[]; meta: ShapeMeta | null } {
  const seg = segmentsFor(Math.max(size, 1), segOverride);
  const cap: CapBevel = { kind, size, seg };

  // ---- Cylinder / Cone exact path ----
  if (meta?.kind === 'cone') {
    const wantsTop = selectors.some((s) => s === 'all' || s === 'horizontal' || s === 'top');
    const wantsBot = selectors.some((s) => s === 'all' || s === 'horizontal' || s === 'bottom');
    const invalid = selectors.filter((s) => !['all', 'horizontal', 'top', 'bottom'].includes(s));
    if (invalid.length && !wantsTop && !wantsBot) {
      throw new FormaError(`${kind}: a Cylinder/Cone only has .top and .bottom edges (or .all / .horizontal), not .${invalid[0]}`, pos);
    }
    const maxR = Math.max(meta.r1, meta.r2);
    if (size >= meta.h / (wantsTop && wantsBot ? 2 : 1) - 1e-6 || size >= maxR - 1e-6) {
      throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for this Cylinder/Cone`, pos);
    }
    const nextMeta: ShapeMeta = {
      ...meta,
      topBevel: wantsTop ? cap : meta.topBevel,
      bottomBevel: wantsBot ? cap : meta.bottomBevel,
    };
    return {
      polys: buildBeveledCone(meta.r1, meta.r2, meta.h, meta.seg, meta.z0, nextMeta.topBevel, nextMeta.bottomBevel),
      meta: nextMeta,
    };
  }

  // ---- Box exact path ----
  if (meta?.kind === 'box') {
    const { sx, sy, sz, z0 } = meta;
    const edges = resolveBoxEdges(selectors);
    const isAll = edges.size === 12;
    const isOnlyVertical = edges.size === 4 && ['z00', 'z10', 'z11', 'z01'].every((e) => edges.has(e as BoxEdgeId));
    const isOnlyTop = edges.size === 4 && ['x01', 'x11', 'y01', 'y11'].every((e) => edges.has(e as BoxEdgeId));
    const isOnlyBot = edges.size === 4 && ['x00', 'x10', 'y00', 'y10'].every((e) => edges.has(e as BoxEdgeId));
    const isOnlyHoriz = edges.size === 8 && ['x00', 'x10', 'x11', 'x01', 'y00', 'y10', 'y11', 'y01'].every((e) => edges.has(e as BoxEdgeId));

    if (isAll || isOnlyVertical || isOnlyTop || isOnlyBot || isOnlyHoriz) {
      const nextMeta: ShapeMeta = {
        ...meta,
        vBevel: (isAll || isOnlyVertical) ? cap : meta.vBevel,
        topBevel: (isAll || isOnlyTop || isOnlyHoriz) ? cap : meta.topBevel,
        bottomBevel: (isAll || isOnlyBot || isOnlyHoriz) ? cap : meta.bottomBevel,
      };
      const vSum = (nextMeta.topBevel?.size ?? 0) + (nextMeta.bottomBevel?.size ?? 0);
      const hMax = Math.max(nextMeta.vBevel?.size ?? 0, nextMeta.topBevel?.size ?? 0, nextMeta.bottomBevel?.size ?? 0);
      if (vSum >= sz - 1e-6 || hMax * 2 >= Math.min(sx, sy) - 1e-6) {
        throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for this Box`, pos);
      }
      const res = buildConvexBeveledBox(sx, sy, sz, z0, nextMeta.vBevel, nextMeta.topBevel, nextMeta.bottomBevel);
      if (res && res.length) return { polys: res, meta: nextMeta };
    }

    // General subset of the 12 box edges: subtract exact edge cutters in one Manifold pass
    const base = polys.length ? polys : primBox(sx, sy, sz, z0);
    const cutters = [...edges].map((e) => buildBoxEdgeCutter(e, -sx / 2, sx / 2, -sy / 2, sy / 2, z0, z0 + sz, kind, size, seg));
    const res = manifoldDifference(base, cutters);
    if (res === null) throw new FormaError(`${kind} failed on this Box`, pos);
    if (!res.length) throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for this Box`, pos);
    return { polys: res, meta: null };
  }

  // ---- Extruded 2D shape path (Text, Polygon, SVG, etc. — follows all edges at any angle!) ----
  if (meta?.kind === 'extrude') {
    const { profilePolys, h, z0 } = meta;
    const z1 = z0 + h;
    const wantsTop = selectors.some((s) => s === 'all' || s === 'horizontal' || s === 'top');
    const wantsBot = selectors.some((s) => s === 'all' || s === 'horizontal' || s === 'bottom');
    const onlyVertical = selectors.every((s) => s === 'vertical' || s === 'z');

    if (onlyVertical) {
      const beveled2d = applyBevel2d(profilePolys, kind, size, segOverride, pos);
      const extruded = beveled2d
        .map((p) => makePoly(p.v.map(([x, y, z]): Vec3 => [x, y, z * h + z0]), p.c))
        .filter((p): p is Poly => p !== null);
      return { polys: extruded, meta: { kind: 'extrude', profilePolys: beveled2d, h, z0 } };
    }

    if (wantsTop || wantsBot) {
      const maxH = wantsTop && wantsBot ? h / 2 : h;
      if (size > maxH + 1e-6) {
        throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for height ${h}mm`, pos);
      }
      const rings = manifoldContours2d(profilePolys, true);
      if (rings && rings.length) {
        const effSize = Math.min(size, maxH - 1e-4);
        const cutters = buildExtrudeEdgeCutters(rings, z0, z1, wantsTop, wantsBot, kind, effSize, seg);
        if (cutters.length) {
          const res = manifoldDifference(polys, cutters);
          if (res && res.length) return { polys: res, meta: null };
        }
      }
    }
  }

  // ---- Generic 3D solid fallback: bevel selected bounding-box edges ----
  const bb = bboxOf(polys);
  if (!bb) throw new FormaError(`${kind}: shape is empty`, pos);
  const [[x0, y0, z0], [x1, y1, z1]] = bb;
  const edges = resolveBoxEdges(selectors);
  const cutters = [...edges].map((e) => buildBoxEdgeCutter(e, x0, x1, y0, y1, z0, z1, kind, size, seg));
  const res = manifoldDifference(polys, cutters);
  if (res === null) throw new FormaError(`${kind} requires a closed (manifold) shape`, pos);
  if (!res.length) throw new FormaError(`${kind}: ${kind === 'fillet' ? 'r' : 'size'} (${size}mm) is too large for this shape`, pos);
  return { polys: res, meta: null };
}
