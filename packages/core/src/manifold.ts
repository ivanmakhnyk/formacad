// Manifold WASM geometry backend for fast, guaranteed-manifold 3D booleans and convex hulls.
// Loads `manifold-3d` in Node.js or from `../../vendor/manifold-3d/` in browsers / Web Workers.
// Falls back cleanly to null (letting geometry.ts use the pure-JS BSP kernel) if WASM is unavailable
// or if an input mesh is non-manifold (e.g., an unclosed imported STL/OBJ).

import type { CrossSection, JoinType, Manifold, ManifoldToplevel } from 'manifold-3d';
import { Poly, Vec2, Vec3 } from './geometry.js';

let wasm: ManifoldToplevel | null = null;
const colorToId = new Map<string | null, number>();
const idToColor = new Map<number, string | null>();

async function loadManifold(): Promise<ManifoldToplevel | null> {
  try {
    let factory: any;
    let wasmUrl: string | undefined;
    const isNode = Boolean((globalThis as any).process?.versions?.node);
    if (isNode) {
      try {
        const mod = await import('manifold-3d');
        factory = mod.default;
      } catch {
        const jsUrl = new URL('../../vendor/manifold-3d/manifold.js', import.meta.url);
        const wasmFileUrl = new URL('../../vendor/manifold-3d/manifold.wasm', import.meta.url);
        const proc: any = (globalThis as any).process;
        const urlMod = typeof proc?.getBuiltinModule === 'function' ? proc.getBuiltinModule('url') : null;
        wasmUrl = urlMod ? urlMod.fileURLToPath(wasmFileUrl) : decodeURIComponent(wasmFileUrl.pathname).replace(/^\/([A-Za-z]:)/, '$1');
        const mod = await import(/* @vite-ignore */ jsUrl.href);
        factory = mod.default;
      }
    } else {
      const jsUrl = new URL('../../vendor/manifold-3d/manifold.js', import.meta.url).href;
      wasmUrl = new URL('../../vendor/manifold-3d/manifold.wasm', import.meta.url).href;
      const mod = await import(/* @vite-ignore */ jsUrl);
      factory = mod.default;
    }
    const inst: ManifoldToplevel = await factory(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
    inst.setup();
    return inst;
  } catch {
    return null;
  }
}

// Top-level await ensures Manifold is ready before any synchronous `build()` call in ESM.
wasm = await loadManifold();

export function isManifoldReady(): boolean {
  return wasm !== null;
}

/** The loaded Manifold module (null when WASM is unavailable), for analysis code such as inspect.ts. */
export function manifoldApi(): ManifoldToplevel | null {
  return wasm;
}

/**
 * Cuts a closed mesh with a plane and keeps the half where dot(normal, p) >= offset.
 * The cut face is a real, watertight cap; its triangles get `capColor`. Returns null if the mesh is not manifold.
 */
export function manifoldTrimByPlane(polys: Poly[], normal: Vec3, offset: number, capColor: string): Poly[] | null {
  const m = polysToManifold(polys);
  if (!m) return null;
  let t: Manifold | null = null;
  try {
    t = m.trimByPlane(normal, offset);
    const out = manifoldToPolys(t);
    const tol = 1e-4 * Math.max(1, Math.abs(offset));
    for (let i = 0; i < out.length; i++) {
      const p = out[i];
      const onPlane = p.v.every((v) => Math.abs(normal[0] * v[0] + normal[1] * v[1] + normal[2] * v[2] - offset) <= tol);
      const facesOut = p.n[0] * normal[0] + p.n[1] * normal[1] + p.n[2] * normal[2] < -0.999;
      if (onPlane && facesOut) out[i] = new Poly(p.v, capColor, p.n, p.w);
    }
    return out;
  } catch {
    return null;
  } finally {
    disposeAll(t ? [m, t] : [m]);
  }
}

function getColorId(color: string | null): number {
  let id = colorToId.get(color);
  if (id === undefined) {
    id = wasm!.Manifold.reserveIDs(1);
    colorToId.set(color, id);
    idToColor.set(id, color);
  }
  return id;
}

/** Convert Forma Poly[] to a Manifold, preserving per-polygon colors via originalID runs. */
export function polysToManifold(polys: Poly[]): Manifold | null {
  if (!wasm || !polys.length) return null;

  // Deduplicate vertices at float32 precision and group triangles by color.
  const vertMap = new Map<string, number>();
  const verts: number[] = [];
  const byColor = new Map<string | null, number[]>();

  const addVert = (v: Vec3): number => {
    const x = Math.fround(v[0]) || 0;
    const y = Math.fround(v[1]) || 0;
    const z = Math.fround(v[2]) || 0;
    const key = x + ',' + y + ',' + z;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = verts.length / 3;
      vertMap.set(key, idx);
      verts.push(x, y, z);
    }
    return idx;
  };

  let totalTriIndices = 0;
  for (let pi = 0; pi < polys.length; pi++) {
    const p = polys[pi];
    const vs = p.v;
    const len = vs.length;
    if (len < 3) continue;
    let bucket = byColor.get(p.c);
    if (!bucket) {
      bucket = [];
      byColor.set(p.c, bucket);
    }
    const i0 = addVert(vs[0]);
    for (let i = 1; i < len - 1; i++) {
      const i1 = addVert(vs[i]);
      const i2 = addVert(vs[i + 1]);
      if (i0 !== i1 && i1 !== i2 && i2 !== i0) {
        bucket.push(i0, i1, i2);
        totalTriIndices += 3;
      }
    }
  }

  if (totalTriIndices === 0) return null;

  const vertProperties = new Float32Array(verts);
  const triVerts = new Uint32Array(totalTriIndices);
  const runCount = byColor.size;
  const runIndex = new Uint32Array(runCount + 1);
  const runOriginalID = new Uint32Array(runCount);

  let offset = 0;
  let r = 0;
  for (const [color, tris] of byColor) {
    runIndex[r] = offset;
    runOriginalID[r] = getColorId(color);
    triVerts.set(tris, offset);
    offset += tris.length;
    r++;
  }
  runIndex[runCount] = offset;

  const mesh = new wasm.Mesh({
    numProp: 3,
    vertProperties,
    triVerts,
    runIndex,
    runOriginalID,
  });
  mesh.merge();

  let m: Manifold;
  try {
    m = wasm.Manifold.ofMesh(mesh);
  } catch {
    return null;
  }
  if (m.status() !== 'NoError') {
    m.delete();
    return null;
  }
  return m;
}

/** Convert a Manifold back to Forma Poly[], restoring per-triangle colors from runOriginalID. */
export function manifoldToPolys(m: Manifold): Poly[] {
  if (m.isEmpty()) return [];
  const mesh = m.getMesh();
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const stride = mesh.numProp;
  const out: Poly[] = [];

  const pushRange = (start: number, end: number, color: string | null) => {
    for (let t = start; t < end; t += 3) {
      const a0 = tv[t] * stride;
      const b0 = tv[t + 1] * stride;
      const c0 = tv[t + 2] * stride;
      const ax = vp[a0], ay = vp[a0 + 1], az = vp[a0 + 2];
      const bx = vp[b0], by = vp[b0 + 1], bz = vp[b0 + 2];
      const cx = vp[c0], cy = vp[c0 + 1], cz = vp[c0 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const ln = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (ln < 1e-12) continue;
      const inv = 1 / ln;
      const nnx = nx * inv, nny = ny * inv, nnz = nz * inv;
      const w = nnx * ax + nny * ay + nnz * az;
      out.push(new Poly([[ax, ay, az], [bx, by, bz], [cx, cy, cz]], color, [nnx, nny, nnz], w));
    }
  };

  if (mesh.runOriginalID && mesh.runOriginalID.length > 0 && mesh.runIndex && mesh.runIndex.length > mesh.runOriginalID.length) {
    for (let r = 0; r < mesh.runOriginalID.length; r++) {
      const color = idToColor.get(mesh.runOriginalID[r]) ?? null;
      pushRange(mesh.runIndex[r], mesh.runIndex[r + 1], color);
    }
  } else {
    pushRange(0, tv.length, null);
  }
  return out;
}

function disposeAll(list: Manifold[]): void {
  for (const m of list) {
    try { m.delete(); } catch { /* already deleted */ }
  }
}

/** N-way boolean union using Manifold. Returns null if Manifold is unavailable or any input is non-manifold. */
export function manifoldUnion(sets: Poly[][]): Poly[] | null {
  if (!wasm) return null;
  const allocated: Manifold[] = [];
  try {
    const inputs: Manifold[] = [];
    for (const s of sets) {
      if (!s.length) continue;
      const m = polysToManifold(s);
      if (!m) return null;
      allocated.push(m);
      inputs.push(m);
    }
    if (!inputs.length) return [];
    if (inputs.length === 1) return sets.find((s) => s.length)!.slice();
    const res = wasm.Manifold.union(inputs);
    allocated.push(res);
    if (res.status() !== 'NoError') return null;
    return manifoldToPolys(res);
  } finally {
    disposeAll(allocated);
  }
}

/** N-way boolean difference (base minus all cutters) in one Manifold pass. */
export function manifoldDifference(base: Poly[], cutters: Poly[][]): Poly[] | null {
  if (!wasm) return null;
  const allocated: Manifold[] = [];
  try {
    const mBase = polysToManifold(base);
    if (!mBase) return null;
    allocated.push(mBase);
    const list: Manifold[] = [mBase];
    for (const c of cutters) {
      if (!c.length) continue;
      const mc = polysToManifold(c);
      if (!mc) return null;
      allocated.push(mc);
      list.push(mc);
    }
    if (list.length === 1) return base.slice();
    const res = wasm.Manifold.difference(list);
    allocated.push(res);
    if (res.status() !== 'NoError') return null;
    return manifoldToPolys(res);
  } finally {
    disposeAll(allocated);
  }
}

/** N-way boolean intersection in one Manifold pass. */
export function manifoldIntersection(sets: Poly[][]): Poly[] | null {
  if (!wasm) return null;
  const allocated: Manifold[] = [];
  try {
    const inputs: Manifold[] = [];
    for (const s of sets) {
      if (!s.length) return [];
      const m = polysToManifold(s);
      if (!m) return null;
      allocated.push(m);
      inputs.push(m);
    }
    if (!inputs.length) return [];
    if (inputs.length === 1) return sets[0].slice();
    const res = wasm.Manifold.intersection(inputs);
    allocated.push(res);
    if (res.status() !== 'NoError') return null;
    return manifoldToPolys(res);
  } finally {
    disposeAll(allocated);
  }
}

/** 3D convex hull of a point cloud using Manifold's C++ Quickhull. Returns null if flat or unavailable. */
export function manifoldHull3d(points: Vec3[]): Poly[] | null {
  if (!wasm || points.length < 4) return null;
  let m: Manifold | null = null;
  try {
    m = wasm.Manifold.hull(points);
    if (m.status() !== 'NoError' || m.isEmpty()) return null;
    return manifoldToPolys(m);
  } catch {
    return null;
  } finally {
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** Helper: convert a Manifold CrossSection to Forma's 2D thin prism (z = 0..1). */
function crossSectionToPrism(cs: CrossSection, color: string | null): Poly[] {
  if (cs.isEmpty()) return [];
  let extruded: Manifold | null = null;
  try {
    extruded = cs.extrude(1);
    if (extruded.status() !== 'NoError' || extruded.isEmpty()) return [];
    const polys = manifoldToPolys(extruded);
    if (color !== null) for (const p of polys) p.c = color;
    return polys;
  } finally {
    if (extruded) try { extruded.delete(); } catch { /* ignore */ }
  }
}

function uniformColor(polys: Poly[]): string | null {
  if (!polys.length) return null;
  const c = polys[0].c;
  if (c === null) return null;
  for (let i = 1; i < polys.length; i++) if (polys[i].c !== c) return null;
  return c;
}

/** 2D offset (grow/shrink) of a Forma 2D shape (z = 0..1 prism) via Manifold CrossSection (Clipper2). */
export function manifoldOffset2d(
  polys: Poly[],
  delta: number,
  join: 'round' | 'miter' | 'square',
  miterLimit: number,
  circularSegments: number,
): Poly[] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  if (Math.abs(delta) < 1e-12) return polys.slice();
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  let off: CrossSection | null = null;
  let simp: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = m.slice(0.5);
    if (cs.isEmpty()) return [];
    const joinType: JoinType = join === 'miter' ? 'Miter' : join === 'square' ? 'Square' : 'Round';
    off = cs.offset(delta, joinType, miterLimit, circularSegments);
    simp = off.simplify(1e-6);
    return crossSectionToPrism(simp, uniformColor(polys));
  } catch {
    return null;
  } finally {
    if (simp) try { simp.delete(); } catch { /* ignore */ }
    if (off) try { off.delete(); } catch { /* ignore */ }
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** 3D -> 2D horizontal cross-section slice at height z. Returns a Forma 2D prism (z = 0..1). */
export function manifoldSlice(polys: Poly[], z: number): Poly[] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = m.slice(z);
    return crossSectionToPrism(cs, uniformColor(polys));
  } catch {
    return null;
  } finally {
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** 3D -> 2D silhouette projection onto the XY plane. Returns a Forma 2D prism (z = 0..1). */
export function manifoldProject(polys: Poly[]): Poly[] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = m.project();
    return crossSectionToPrism(cs, uniformColor(polys));
  } catch {
    return null;
  } finally {
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** Minkowski sum of 2 or more shapes (3D or 2D thin prisms). */
export function manifoldMinkowski(sets: Poly[][], is2d: boolean): Poly[] | null {
  if (!wasm) return null;
  const nonEmpty = sets.filter((s) => s.length > 0);
  if (!nonEmpty.length) return [];
  if (nonEmpty.length === 1) return nonEmpty[0].slice();
  const allocated: Manifold[] = [];
  let cs: CrossSection | null = null;
  try {
    const first = polysToManifold(nonEmpty[0]);
    if (!first) return null;
    let acc: Manifold = first;
    allocated.push(acc);
    for (let i = 1; i < nonEmpty.length; i++) {
      const next = polysToManifold(nonEmpty[i]);
      if (!next) return null;
      allocated.push(next);
      const sum = acc.minkowskiSum(next);
      allocated.push(sum);
      if (sum.status() !== 'NoError') return null;
      acc = sum;
    }
    const color = uniformColor(nonEmpty[0]);
    if (is2d) {
      // N prisms of z = 0..1 summed have z = 0..N; slice at N/2 to recover exact 2D Minkowski sum.
      cs = acc.slice(nonEmpty.length / 2);
      return crossSectionToPrism(cs, color);
    }
    const out = manifoldToPolys(acc);
    if (color !== null) for (const p of out) p.c = color;
    return out;
  } catch {
    return null;
  } finally {
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    disposeAll(allocated);
  }
}

/** Extract 2D contours (Vec2[][], outer CCW / hole CW) from a 2D prism or 3D projection. */
export function manifoldContours2d(polys: Poly[], is2d: boolean): Vec2[][] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = is2d ? m.slice(0.5) : m.project();
    if (cs.isEmpty()) return [];
    return cs.toPolygons() as Vec2[][];
  } catch {
    return null;
  } finally {
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** 2D corner fillet on any Forma 2D shape via Manifold CrossSection inward-miter + outward-round offset. */
export function manifoldFillet2d(polys: Poly[], r: number, circularSegments: number): Poly[] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  let shrunk: CrossSection | null = null;
  let shrunkSimp: CrossSection | null = null;
  let grown: CrossSection | null = null;
  let finalCs: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = m.slice(0.5);
    if (cs.isEmpty()) return [];
    shrunk = cs.offset(-r, 'Miter', 2, circularSegments);
    if (shrunk.isEmpty()) return [];
    shrunkSimp = shrunk.simplify(1e-6);
    grown = shrunkSimp.offset(r, 'Round', 2, circularSegments);
    finalCs = grown.simplify(1e-6);
    return crossSectionToPrism(finalCs, uniformColor(polys));
  } catch {
    return null;
  } finally {
    if (finalCs) try { finalCs.delete(); } catch { /* ignore */ }
    if (grown) try { grown.delete(); } catch { /* ignore */ }
    if (shrunkSimp) try { shrunkSimp.delete(); } catch { /* ignore */ }
    if (shrunk) try { shrunk.delete(); } catch { /* ignore */ }
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** 2D corner chamfer on any Forma 2D shape: bevels sharp corners (> 25 deg turn) by `size` along each adjacent edge. */
export function manifoldChamfer2d(polys: Poly[], size: number): Poly[] | null {
  if (!wasm) return null;
  if (!polys.length) return [];
  let m: Manifold | null = null;
  let cs: CrossSection | null = null;
  let outCs: CrossSection | null = null;
  try {
    m = polysToManifold(polys);
    if (!m) return null;
    cs = m.slice(0.5);
    if (cs.isEmpty()) return [];
    const rings = cs.toPolygons() as Vec2[][];
    const newRings: Vec2[][] = [];
    for (const ring of rings) {
      const n = ring.length;
      if (n < 3) continue;
      const out: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const prev = ring[(i - 1 + n) % n];
        const cur = ring[i];
        const next = ring[(i + 1) % n];
        const ux = prev[0] - cur[0], uy = prev[1] - cur[1];
        const vx = next[0] - cur[0], vy = next[1] - cur[1];
        const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < 1e-9 || lv < 1e-9) continue;
        const dot = (ux * vx + uy * vy) / (lu * lv);
        if (dot > -0.906) {
          const d = Math.min(size, lu * 0.499, lv * 0.499);
          out.push([cur[0] + (ux / lu) * d, cur[1] + (uy / lu) * d]);
          out.push([cur[0] + (vx / lv) * d, cur[1] + (vy / lv) * d]);
        } else {
          out.push(cur);
        }
      }
      if (out.length >= 3) newRings.push(out);
    }
    if (!newRings.length) return [];
    outCs = wasm.CrossSection.ofPolygons(newRings, 'EvenOdd');
    return crossSectionToPrism(outCs, uniformColor(polys));
  } catch {
    return null;
  } finally {
    if (outCs) try { outCs.delete(); } catch { /* ignore */ }
    if (cs) try { cs.delete(); } catch { /* ignore */ }
    if (m) try { m.delete(); } catch { /* ignore */ }
  }
}

/** Convert 2D polygon contours (e.g. from TrueType glyphs) into a Forma 2D prism (z = 0..1) via Clipper2. */
export function manifoldContoursToPrism(contours: Vec2[][], fillRule: 'NonZero' | 'EvenOdd' = 'NonZero'): Poly[] | null {
  if (!wasm) return null;
  if (!contours.length) return [];
  let cs: CrossSection | null = null;
  let simp: CrossSection | null = null;
  try {
    cs = wasm.CrossSection.ofPolygons(contours, fillRule);
    if (cs.isEmpty()) return [];
    simp = cs.simplify(1e-5);
    return crossSectionToPrism(simp, null);
  } catch {
    return null;
  } finally {
    if (simp) try { simp.delete(); } catch { /* ignore */ }
    if (cs) try { cs.delete(); } catch { /* ignore */ }
  }
}
