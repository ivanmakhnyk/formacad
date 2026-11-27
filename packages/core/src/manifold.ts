// Manifold WASM geometry backend for fast, guaranteed-manifold 3D booleans and convex hulls.
// Loads `manifold-3d` in Node.js or from `../../vendor/manifold-3d/` in browsers / Web Workers.
// Falls back cleanly to null (letting geometry.ts use the pure-JS BSP kernel) if WASM is unavailable
// or if an input mesh is non-manifold (e.g., an unclosed imported STL/OBJ).

import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { Poly, Vec3 } from './geometry.js';

let wasm: ManifoldToplevel | null = null;
const colorToId = new Map<string | null, number>();
const idToColor = new Map<number, string | null>();

async function loadManifold(): Promise<ManifoldToplevel | null> {
  try {
    let factory: any;
    let wasmUrl: string | undefined;
    const isNode = Boolean((globalThis as any).process?.versions?.node);
    if (isNode) {
      const mod = await import('manifold-3d');
      factory = mod.default;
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
function polysToManifold(polys: Poly[]): Manifold | null {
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
function manifoldToPolys(m: Manifold): Poly[] {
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
