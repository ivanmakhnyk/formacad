// Geometric inspection of a built model for AI agents and the MCP server (build({ inspect: true })).
//
// It answers the questions "watertight: true" does not: how many separate bodies are there, does a part
// float above the build plate, do two parts collide, does a Union only touch at a face, did a Difference
// cutter miss the wall, how much overhang is there, and how much of the model sits on the plate.
//
// Rules that keep the report free of false alarms:
// * Overlap inside one Union { ... } (or one component body) is normal CSG practice, so it is never reported.
//   Inside a Union only face-only contact (touch_only) and parts that do not connect at all (gap) are issues.
// * Overlap between separate top-level shapes, or between shapes on different export layers, is a real
//   collision and is reported in `intersections`.
// * A Difference cutter is checked on its own against the original base, so one missed hole is found even
//   when the other holes of the same Difference cut fine.

import type { Manifold } from 'manifold-3d';
import { Pos } from './errors.js';
import { bboxOf, fixTJunctions, Poly, Vec3 } from './geometry.js';
import type { InspectLog } from './interp.js';
import { manifoldApi, manifoldToPolys, polysToManifold } from './manifold.js';
import { basename } from './host.js';
import type { Shape } from './values.js';

type BB = [Vec3, Vec3];
interface BBoxJson { min: [number, number, number]; max: [number, number, number] }

export interface InspectBody { id: number; volume_mm3: number; bbox_mm: BBoxJson; on_plate: boolean; source: string | null }
export interface InspectIntersection { a: string; b: string; context: string; overlap_mm3: number; bbox_mm: BBoxJson }
export interface InspectUnionIssue {
  union: string; what: string; kind: 'touch_only' | 'gap' | 'buried' | 'duplicate';
  a: string; b?: string; gap_mm?: number; volume_mm3?: number;
}
export interface InspectNoopDifference { source: string; cutter: string; overlap_with_base_mm3: number }
export interface InspectLayer { name: string; bbox_mm: BBoxJson | null; volume_mm3: number; bodies: number }

export interface InspectReport {
  bodies: InspectBody[];
  floating: { body: number; gap_to_nearest_mm: number | null; source: string | null }[];
  intersections: InspectIntersection[];
  union_issues: InspectUnionIssue[];
  noop_differences: InspectNoopDifference[];
  /** Area of downward faces more than 45° from vertical (-0.99 <= nz < -0.707) whose centre is above minZ + 0.1 mm; no bridges. */
  overhang_area_mm2: number;
  /** overhang_area_mm2 as a percentage of the whole surface area. */
  overhang_pct: number;
  /** Area of (almost) horizontal ceilings, nz < -0.99. Disjoint from overhang_area_mm2. */
  bridge_area_mm2: number;
  /** Area of downward faces that lie on the lowest Z (what touches the build plate). */
  plate_contact_mm2: number;
  /** How far the model reaches below Z = 0 (slicers drop it onto the plate, but it is usually a mistake). */
  below_plate_mm: number;
  layers: InspectLayer[];
  warnings: string[];
  /** True when a limit (part count or time budget) stopped some checks early. */
  truncated: boolean;
  seconds: number;
}

/** Shapes and boxes that a preview can draw to point at the problems. */
export interface InspectVisuals {
  floating: Poly[][];
  boxes: { bbox: BB; kind: 'intersection' | 'noop_cutter' | 'touch' }[];
}

export interface InspectInput {
  polys: Poly[];
  is2d: boolean;
  log: InspectLog | null;
  top: Shape[];
  srcPos: WeakMap<Shape, Pos>;
  mainFile: string | null;
  layers: { name: string; export: boolean; polys: Poly[] }[];
  budgetMs?: number;
}

const EPS_VOL = 1e-3;
const TOUCH_MM = 0.02;
const MAX_PARTS = 60;
/** Overlap of same-layer top-level shapes thinner than this is treated as intentional. */
const SAME_LAYER_DEPTH_MM = 1;

const r2 = (x: number) => Math.round(x * 100) / 100;
const r1 = (x: number) => Math.round(x * 10) / 10;
const bbJson = (b: BB): BBoxJson => ({ min: b[0].map(r2) as [number, number, number], max: b[1].map(r2) as [number, number, number] });
const bbOverlap = (a: BB, b: BB, eps = 0) => [0, 1, 2].every((k) => a[0][k] <= b[1][k] + eps && b[0][k] <= a[1][k] + eps);

function mbb(m: Manifold): BB {
  const b = m.boundingBox();
  return [[b.min[0], b.min[1], b.min[2]], [b.max[0], b.max[1], b.max[2]]];
}

function toManifold(polys: Poly[]): Manifold | null {
  if (!polys.length) return null;
  return polysToManifold(polys) ?? polysToManifold(fixTJunctions(polys));
}

class Labeler {
  constructor(private srcPos: WeakMap<Shape, Pos>, private mainFile: string | null) {}
  pos(p: Pos | null | undefined): string {
    if (!p) return '?';
    const f = p[2] ?? this.mainFile;
    return `${f ? basename(f) : 'main'}:${p[0]}`;
  }
  shape(s: Shape, fallback: string): string {
    const p = this.srcPos.get(s);
    return p ? this.pos(p) : fallback;
  }
  /** Labels for a list of shapes; repeated labels (a loop writes many shapes from one line) get #2, #3 ... */
  many(shapes: Shape[], fallback: (i: number) => string): string[] {
    const raw = shapes.map((s, i) => this.shape(s, fallback(i)));
    const count = new Map<string, number>();
    for (const l of raw) count.set(l, (count.get(l) ?? 0) + 1);
    const seen = new Map<string, number>();
    return raw.map((l) => {
      if ((count.get(l) ?? 0) < 2) return l;
      const k = (seen.get(l) ?? 0) + 1;
      seen.set(l, k);
      return `${l}#${k}`;
    });
  }
}

interface Part { label: string; m: Manifold; bb: BB; vol: number; layer: string }

type Relation = { kind: 'apart' } | { kind: 'touch' } | { kind: 'overlap'; vol: number; bb: BB };

function relation(a: Part, b: Part): Relation {
  if (!bbOverlap(a.bb, b.bb, 0.06)) return { kind: 'apart' };
  if (bbOverlap(a.bb, b.bb, 0)) {
    const i = a.m.intersect(b.m);
    const vol = i.volume();
    const ibb = vol > EPS_VOL ? mbb(i) : null;
    i.delete();
    if (ibb) return { kind: 'overlap', vol, bb: ibb };
  }
  // a short search length keeps minGap cheap: only "touching or not" matters here
  return a.m.minGap(b.m, 0.1) < TOUCH_MM ? { kind: 'touch' } : { kind: 'apart' };
}

/** Distance between two boxes (0 when they overlap): a cheap lower bound for the real gap. */
function bbDistance(a: BB, b: BB): number {
  let d2 = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(0, a[0][k] - b[1][k], b[0][k] - a[1][k]);
    d2 += d * d;
  }
  return Math.sqrt(d2);
}

/** The real gap from `m` to the nearest of `others`, checking only the few closest by bounding box. */
function nearestGap(m: Manifold, bb: BB, others: { m: Manifold; bb: BB }[], search = 50): number {
  const cand = others.map((o) => ({ o, d: bbDistance(bb, o.bb) })).filter((c) => c.d < search).sort((x, y) => x.d - y.d).slice(0, 3);
  let best = Infinity;
  for (const c of cand) best = Math.min(best, m.minGap(c.o.m, Math.min(search, best)));
  return best;
}

function triArea(a: Vec3, b: Vec3, c: Vec3): number {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/** Print checks from one pass over the triangles. */
function surfaceChecks(polys: Poly[], minZ: number) {
  let total = 0, overhang = 0, bridge = 0, contact = 0;
  for (const p of polys) {
    const v = p.v;
    const nz = p.n[2];
    for (let i = 1; i < v.length - 1; i++) {
      const a = v[0], b = v[i], c = v[i + 1];
      const area = triArea(a, b, c);
      total += area;
      if (nz >= -0.707) continue;
      const hi = Math.max(a[2], b[2], c[2]);
      if (nz < -0.999 && hi <= minZ + 0.01) { contact += area; continue; }
      // faces whose centre lies on the first 0.1 mm rest on the plate
      if ((a[2] + b[2] + c[2]) / 3 <= minZ + 0.1) continue;
      if (nz < -0.99) bridge += area;
      else overhang += area;
    }
  }
  return { total, overhang, bridge, contact };
}

/** Runs every inspect check. Needs Manifold WASM; without it only the surface checks run. */
export function inspectModel(input: InspectInput): { report: InspectReport; visuals: InspectVisuals } {
  const t0 = Date.now();
  const budget = input.budgetMs ?? 2000;
  const overBudget = () => Date.now() - t0 > budget;
  const L = new Labeler(input.srcPos, input.mainFile);
  const warnings: string[] = [];
  const visuals: InspectVisuals = { floating: [], boxes: [] };
  const report: InspectReport = {
    bodies: [], floating: [], intersections: [], union_issues: [], noop_differences: [],
    overhang_area_mm2: 0, overhang_pct: 0, bridge_area_mm2: 0, plate_contact_mm2: 0, below_plate_mm: 0,
    layers: [], warnings, truncated: false, seconds: 0,
  };
  const finish = () => {
    report.seconds = r2((Date.now() - t0) / 1000);
    return { report, visuals };
  };
  const bb = bboxOf(input.polys);
  if (!bb) return finish();
  const minZ = bb[0][2];

  if (!input.is2d) {
    const sc = surfaceChecks(input.polys, minZ);
    report.overhang_area_mm2 = r1(sc.overhang);
    report.bridge_area_mm2 = r1(sc.bridge);
    report.overhang_pct = sc.total > 0 ? r1((sc.overhang / sc.total) * 100) : 0;
    report.plate_contact_mm2 = r1(sc.contact);
    report.below_plate_mm = r2(Math.max(0, -minZ));
    const footprint = (bb[1][0] - bb[0][0]) * (bb[1][1] - bb[0][1]);
    if (sc.contact < 10 || sc.contact < 0.05 * footprint) {
      warnings.push(`only ${r1(sc.contact)} mm² touches the build plate (footprint ${r1(footprint)} mm²) — the part may stand on an edge or a point; add a flat base or rotate it`);
    }
    if (report.overhang_pct > 0 && sc.overhang >= 25) {
      warnings.push(`${r1(sc.overhang)} mm² (${report.overhang_pct}%) of the surface overhangs more than 45° and may need supports`);
    }
    if (report.below_plate_mm > 0.01) warnings.push(`the model reaches ${report.below_plate_mm} mm below Z = 0`);
  }

  const api = manifoldApi();
  if (!api) {
    warnings.push('geometry checks skipped: Manifold WASM is not available');
    return finish();
  }

  const owned: Manifold[] = [];
  const own = (m: Manifold | null) => { if (m) owned.push(m); return m; };
  const partCache = new Map<Shape, Part | null>();
  const partOf = (s: Shape, label: string): Part | null => {
    if (partCache.has(s)) {
      const p = partCache.get(s)!;
      return p ? { ...p, label } : null;
    }
    const m = own(toManifold(s.world()));
    const p = m ? { label, m, bb: mbb(m), vol: m.volume(), layer: s.layer.name } : null;
    partCache.set(s, p);
    return p;
  };

  try {
    // ---- bodies and floating parts (3D only) ----
    const topActive = input.top.filter((s) => s.layer.exportable && !s.is2d);
    const topLabels = L.many(topActive, (i) => `top-level shape ${i + 1}`);
    const topParts: Part[] = [];
    if (topActive.length <= MAX_PARTS) {
      topActive.forEach((s, i) => { const p = partOf(s, topLabels[i]); if (p) topParts.push(p); });
    } else {
      report.truncated = true;
    }

    if (!input.is2d) {
      const whole = own(toManifold(input.polys));
      if (!whole) {
        warnings.push('the final mesh is not a closed solid, so bodies and floating parts were not checked');
      } else {
        const bodies = whole.decompose();
        for (const b of bodies) owned.push(b);
        const infos = bodies.map((b) => ({ m: b, bb: mbb(b), vol: b.volume() }));
        const sourceOf = (b: BB): string | null => {
          let best: Part | null = null, bestScore = -1;
          for (const p of topParts) {
            if (!bbOverlap(p.bb, b, 0.01)) continue;
            let s = 1;
            for (let k = 0; k < 3; k++) s *= Math.max(0, Math.min(p.bb[1][k], b[1][k]) - Math.max(p.bb[0][k], b[0][k]));
            if (s > bestScore) { bestScore = s; best = p; }
          }
          return best ? best.label : null;
        };
        infos.forEach((b, i) => {
          if (i < 50) {
            report.bodies.push({
              id: i, volume_mm3: r1(b.vol), bbox_mm: bbJson(b.bb),
              on_plate: b.bb[0][2] <= minZ + 0.05, source: infos.length > 1 ? sourceOf(b.bb) : null,
            });
          }
        });
        if (infos.length > 50) report.truncated = true;
        if (infos.length > 1) {
          infos.forEach((b, i) => {
            if (b.bb[0][2] <= minZ + 0.05 || report.floating.length >= 20) return;
            const gap = nearestGap(b.m, b.bb, infos.filter((_, j) => j !== i));
            report.floating.push({ body: i, gap_to_nearest_mm: Number.isFinite(gap) && gap < 50 ? r2(gap) : null, source: sourceOf(b.bb) });
            visuals.floating.push(manifoldToPolys(b.m));
          });
          if (report.floating.length) {
            warnings.push(`${report.floating.length} of ${infos.length} bodies do not reach the build plate (they float) — connect them or move them down`);
          } else {
            warnings.push(`the model is ${infos.length} separate bodies; if they should be one part, make them overlap`);
          }
        }
      }
    }

    // ---- collisions between separate top-level shapes / different export layers ----
    for (let a = 0; a < topParts.length && !overBudget(); a++) {
      for (let b = a + 1; b < topParts.length; b++) {
        const A = topParts[a], B = topParts[b];
        if (!bbOverlap(A.bb, B.bb, 0)) continue;
        const r = relation(A, B);
        if (r.kind !== 'overlap') continue;
        // Shapes in the same layer are exported as one solid, so a shallow overlap there is the usual CSG
        // practice (a faceplate sunk 0.02 mm into a body). Only a deep one is likely a mistake.
        const thinnest = Math.min(...[0, 1, 2].map((k) => r.bb[1][k] - r.bb[0][k]));
        if (A.layer === B.layer && thinnest <= SAME_LAYER_DEPTH_MM) continue;
        const context = A.layer !== B.layer ? `layers ${A.layer}/${B.layer}` : 'top-level';
        report.intersections.push({ a: A.label, b: B.label, context, overlap_mm3: r2(r.vol), bbox_mm: bbJson(r.bb) });
        visuals.boxes.push({ bbox: r.bb, kind: 'intersection' });
      }
    }
    if (overBudget()) report.truncated = true;
    if (report.intersections.length) {
      warnings.push(`${report.intersections.length} pair(s) of separate shapes overlap — wrap them in Union { } if that is meant, or move them apart`);
    }

    // ---- inside Unions and component bodies ----
    const seenUnion = new Map<string, number>();
    for (const u of input.log?.unions ?? []) {
      if (overBudget()) { report.truncated = true; break; }
      const where = L.pos(u.pos);
      const n = seenUnion.get(where) ?? 0;
      seenUnion.set(where, n + 1);
      if (n >= 2) continue; // a Union inside a loop: two instances are enough
      const kids = u.children.filter((s) => !s.is2d);
      if (kids.length < 2) continue;
      if (kids.length > MAX_PARTS) { report.truncated = true; continue; }
      const labels = L.many(kids, (i) => `${where} child ${i + 1}`);
      const parts: Part[] = [];
      kids.forEach((s, i) => { const p = partOf(s, labels[i]); if (p) parts.push(p); });
      const push = (issue: InspectUnionIssue) => {
        if (!report.union_issues.some((x) => x.kind === issue.kind && x.a === issue.a && x.b === issue.b)) report.union_issues.push(issue);
      };
      // connectivity: overlap joins parts for real; touch joins them only by a zero-thickness face
      const parentO = parts.map((_, i) => i), parentT = parts.map((_, i) => i);
      const find = (par: number[], i: number): number => (par[i] === i ? i : (par[i] = find(par, par[i])));
      const touches: [number, number][] = [];
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          const r = relation(parts[i], parts[j]);
          if (r.kind === 'overlap') { parentO[find(parentO, i)] = find(parentO, j); parentT[find(parentT, i)] = find(parentT, j); }
          else if (r.kind === 'touch') { touches.push([i, j]); parentT[find(parentT, i)] = find(parentT, j); }
        }
        if (overBudget()) { report.truncated = true; break; }
      }
      // A face contact fuses into one solid (Manifold merges the shared face), so it is fine.
      // Contact along an edge or at a point does not: the slicer sees two parts or a non-manifold seam.
      const realTouches: [number, number][] = [];
      for (const [i, j] of touches) {
        // the shared face disappears from the surface of the union: half the lost area is the contact area
        const un = api.Manifold.union(parts[i].m, parts[j].m);
        const contact = (parts[i].m.surfaceArea() + parts[j].m.surfaceArea() - un.surfaceArea()) / 2;
        un.delete();
        const fused = contact > 0.01;
        if (fused) parentO[find(parentO, i)] = find(parentO, j);
        else realTouches.push([i, j]);
      }
      for (const [i, j] of realTouches) {
        if (find(parentO, i) !== find(parentO, j)) {
          push({ union: where, what: u.what, kind: 'touch_only', a: parts[i].label, b: parts[j].label });
          // the contact is a point or an edge, so the box where the two boxes meet is flat: give it at least 1 mm
          const bbI = parts[i].bb, bbJ = parts[j].bb;
          const lo: Vec3 = [0, 0, 0], hi: Vec3 = [0, 0, 0];
          for (let k = 0; k < 3; k++) {
            const a = Math.max(bbI[0][k], bbJ[0][k]), b = Math.min(bbI[1][k], bbJ[1][k]);
            let mn = Math.min(a, b), mx = Math.max(a, b);
            if (mx - mn < 1) { const c = (mn + mx) / 2; mn = c - 0.5; mx = c + 0.5; }
            lo[k] = mn; hi[k] = mx;
          }
          visuals.boxes.push({ bbox: [lo, hi], kind: 'touch' });
        }
      }
      const groups = new Set(parts.map((_, i) => find(parentT, i)));
      if (groups.size > 1) {
        // Parts laid side by side on the same base level are a print plate, which is fine.
        // A group that starts above the Union's lowest point and connects to nothing hangs in the air.
        const unionMinZ = Math.min(...parts.map((p) => p.bb[0][2]));
        const groupMinZ = new Map<number, number>();
        parts.forEach((p, i) => { const g = find(parentT, i); groupMinZ.set(g, Math.min(groupMinZ.get(g) ?? Infinity, p.bb[0][2])); });
        for (const [g, gz] of groupMinZ) {
          if (gz <= unionMinZ + 0.05) continue;
          // the closest pair (by bounding box) between the hanging group and the rest
          let best: { i: number; j: number; d: number } | null = null;
          for (let i = 0; i < parts.length; i++) {
            if (find(parentT, i) !== g) continue;
            for (let j = 0; j < parts.length; j++) {
              if (find(parentT, j) === g) continue;
              const d = bbDistance(parts[i].bb, parts[j].bb);
              if (!best || d < best.d) best = { i, j, d };
            }
          }
          if (best) {
            const gap = parts[best.i].m.minGap(parts[best.j].m, 50);
            push({ union: where, what: u.what, kind: 'gap', a: parts[best.i].label, b: parts[best.j].label, gap_mm: gap < 50 ? r2(gap) : undefined });
          }
        }
      }
      // duplicates and buried children
      const seen = new Map<string, number>();
      parts.forEach((p, i) => {
        const key = p.bb.flat().map((x) => x.toFixed(3)).join() + '|' + p.vol.toFixed(2);
        const d = seen.get(key);
        if (d !== undefined) push({ union: where, what: u.what, kind: 'duplicate', a: parts[d].label, b: p.label });
        else seen.set(key, i);
      });
      if (parts.length <= 30) {
        for (let i = 0; i < parts.length; i++) {
          if (parts[i].vol < 1e-6) continue;
          const others = parts.filter((q, j) => j !== i && bbOverlap(parts[i].bb, q.bb)).map((q) => q.m);
          if (!others.length) continue;
          const un = api.Manifold.union(others);
          const d = parts[i].m.subtract(un);
          const left = d.volume();
          un.delete(); d.delete();
          if (left / parts[i].vol < 0.005) push({ union: where, what: u.what, kind: 'buried', a: parts[i].label, volume_mm3: r2(parts[i].vol) });
        }
      }
    }
    const nTouch = report.union_issues.filter((x) => x.kind === 'touch_only').length;
    const nGap = report.union_issues.filter((x) => x.kind === 'gap').length;
    if (nTouch) warnings.push(`${nTouch} pair(s) inside a Union only touch along an edge or at a point — overlap them by 0.1–1 mm so they print as one solid`);
    if (nGap) warnings.push(`${nGap} part(s) inside a Union hang in the air without touching the rest`);
    if ((input.log?.skipped ?? 0) > 0) report.truncated = true;

    // ---- Difference cutters that cut nothing ----
    const seenDiff = new Set<string>();
    for (const d of input.log?.diffs ?? []) {
      if (overBudget()) { report.truncated = true; break; }
      const where = L.pos(d.pos);
      const baseLabel = L.shape(d.base, where);
      const base = partOf(d.base, baseLabel);
      if (!base) continue;
      const labels = L.many(d.cutters, (i) => `${where} cutter ${i + 1}`);
      d.cutters.forEach((c, i) => {
        const key = `${where}|${labels[i]}`;
        if (seenDiff.has(key)) return;
        let overlap = 0;
        const cb = bboxOf(c.world());
        if (cb && bbOverlap(base.bb, cb, 0)) {
          const cp = partOf(c, labels[i]);
          if (!cp) return; // an open cutter mesh: cannot measure
          // 2D shapes are prisms z 0..1; Difference stretches 2D cutters to z -1..2, so do the same here
          const cutter = d.is2d ? cp.m.scale([1, 1, 3]).translate([0, 0, -1]) : cp.m;
          const x = base.m.intersect(cutter);
          overlap = x.volume();
          x.delete();
          if (cutter !== cp.m) cutter.delete();
        }
        if (overlap < EPS_VOL) {
          seenDiff.add(key);
          report.noop_differences.push({ source: where, cutter: labels[i], overlap_with_base_mm3: r2(overlap) });
          if (cb) visuals.boxes.push({ bbox: cb, kind: 'noop_cutter' });
        }
      });
    }
    if (report.noop_differences.length) {
      warnings.push(`${report.noop_differences.length} Difference cutter(s) remove nothing — the hole or cut misses the part`);
    }

    // ---- per-layer summary ----
    for (const l of input.layers) {
      if (!l.export) continue;
      const lbb = bboxOf(l.polys);
      const m = own(toManifold(l.polys));
      let bodies = 0, vol = 0;
      if (m) {
        vol = m.volume();
        const parts = m.decompose();
        bodies = parts.length;
        for (const p of parts) p.delete();
      }
      report.layers.push({ name: l.name, bbox_mm: lbb ? bbJson(lbb) : null, volume_mm3: r1(vol), bodies });
    }
  } finally {
    for (const m of owned) { try { m.delete(); } catch { /* already deleted */ } }
  }
  return finish();
}
