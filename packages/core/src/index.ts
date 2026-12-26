// Public API of the Forma engine.
//
//   import { build, MemoryHost } from '@forma/core';
//   const result = build({ host: new MemoryHost({ '/main.forma': 'Sphere(r: 10mm)' }), file: '/main.forma' });
//   if (result.ok) download(stlBytes(result.polys));

import { errorExcerpt, errorHint, errorKind, ErrorKind, FormaError } from './errors.js';
import { lex } from './lexer.js';
import { Parser } from './parser.js';
import { Interp, LogEntry, ParamDomain, ParamMeta, AnimateMeta, AnimateLoop, AnimateEase } from './interp.js';
import { bboxOf, csgUnion, fixTJunctions, openEdges, Poly, pyRoundTo, QualityName, setQuality, triangleCount, volume } from './geometry.js';
import { Host, readText } from './host.js';
import { BUILTIN_LAYERS, LayerValue, show, Value } from './values.js';
import { suggest } from './difflib.js';
import { inspectModel, InspectReport, InspectVisuals } from './inspect.js';

export { FormaError } from './errors.js';
export type { Pos, ErrorKind } from './errors.js';
export { errorKind, errorHint, errorExcerpt } from './errors.js';
export { lex, Tok } from './lexer.js';
export { Parser } from './parser.js';
export { Interp, COLORS, SHAPE_METHODS } from './interp.js';
export type { LogEntry, ParamMeta, AnimateMeta, AnimateLoop, AnimateEase } from './interp.js';
export { Shape, FontValue, LayerValue, RangeValue, RandomValue, StructType, StructInstance, BUILTIN_LAYERS, Q, show, typename } from './values.js';
export { Poly, stlBytes, volume, openEdges, fixTJunctions, bboxOf, setQuality } from './geometry.js';
export { threeMfBytes } from './threemf.js';
export { glbBytes, gltfBytes, gltfText } from './gltf.js';
export { svgText, svgBytes, dxfText, dxfBytes, pdfText, pdfBytes } from './export2d.js';
export { isManifoldReady, manifoldTrimByPlane } from './manifold.js';
export { inspectModel } from './inspect.js';
export type { InspectReport, InspectVisuals, InspectBody, InspectIntersection, InspectUnionIssue, InspectNoopDifference, InspectLayer } from './inspect.js';
export { sweepParams, DEFAULT_SWEEP_BUILDS, MAX_SWEEP_BUILDS } from './sweep.js';
export type { SweepOptions, SweepProblem, SweepReport } from './sweep.js';
export { getStdSource, listStdModules } from './std.js';
export type { Vec3, QualityName } from './geometry.js';
export { MemoryHost, normalize, join, dirname, basename, relative, isAbsolute } from './host.js';
export type { Host } from './host.js';
export { convertScad } from './scad/convert.js';
export type { ScadConvertOptions, ScadConvertResult, ScadIssue, ScadUnits } from './scad/convert.js';
export {
  normalizeModelLink, fetchFailureReason, looksLikeHtml, includeCandidates, scanIncludes, libraryOf, KNOWN_LIBRARIES,
} from './scad/sources.js';
export { ZipReader } from './inflate.js';

export const VERSION = '0.3.0';

export interface BuildOptions {
  host: Host;
  /** Absolute path of the main .forma file (also used for relative imports). */
  file: string | null;
  /** Source code; read from `file` when omitted. */
  source?: string;
  /** Param overrides as written on the command line: { height: "120mm" }. */
  defines?: Record<string, string>;
  /** Param overrides that are already Forma values (the param sweep uses them to avoid rounding). `defines` win. */
  values?: Map<string, Value>;
  quality?: QualityName;
  /** Allow flat 2D results (e.g. when exporting to SVG or DXF). */
  allow2d?: boolean;
  /** Export only the named layer (e.g. CLI --layer Lid). */
  layer?: string | null;
  /** Also run the geometry checks (bodies, floating parts, collisions, Union contacts, missed cuts, overhangs). */
  inspect?: boolean;
}

export interface LayerInfo {
  name: string;
  export: boolean;
  visible: boolean;
  opacity: number;
  color: string | null;
  overlay: boolean;
  triangles: number;
}

export interface LayerMesh extends LayerInfo {
  polys: Poly[];
}

export interface BuildError {
  message: string;
  line: number | null;
  column: number | null;
  file: string | null;
  /** syntax | name | unit | type | geometry | io | timeout | error */
  kind?: ErrorKind;
  /** The fix suggestion on its own, e.g. "did you mean 'Sphere'?" (also kept inside `message`). */
  hint?: string | null;
  /** The source line with a caret under the column. */
  excerpt?: string | null;
}

/** Builds the structured error for a message at a position, reading the source line when it can. */
export function makeBuildError(message: string, line: number | null, column: number | null, file: string | null,
  sourceOf?: (file: string | null) => string | null): BuildError {
  let src: string | null = null;
  try { src = sourceOf ? sourceOf(file) : null; } catch { src = null; }
  return { message, line, column, file, kind: errorKind(message), hint: errorHint(message), excerpt: errorExcerpt(src, line, column) };
}

export interface BuildReport {
  ok: boolean;
  size_mm?: [number, number, number];
  bbox_mm?: { min: [number, number, number]; max: [number, number, number] };
  volume_mm3?: number;
  triangles?: number;
  watertight?: boolean;
  open_edges?: number;
  layers?: LayerInfo[];
  params?: Record<string, string>;
  param_meta?: Record<string, ParamMeta>;
  log?: LogEntry[];
  seconds?: number;
  error?: BuildError;
  inspect?: InspectReport;
}

export interface BuildResult {
  report: BuildReport;
  /** The finished mesh (T-junctions repaired), when ok. */
  polys: Poly[] | null;
  /** Per-layer meshes (when ok), for multi-layer WebGL preview and layer export. */
  layers?: LayerMesh[];
  /** True if the built result is a flat 2D shape (only when allow2d is true). */
  is2d?: boolean;
  /** With inspect: shapes and boxes that a preview can draw to show the problems. */
  inspectVisuals?: InspectVisuals;
  /** The exact values that each ranged, choice or true/false param accepts (when ok). */
  paramDomains?: Map<string, ParamDomain>;
}

function parseOverride(host: Host, name: string, text: string): Value {
  const p = new Parser(lex(text));
  const e = p.expr();
  if (p.peek().kind !== 'eof') throw new FormaError(`-D ${name}: can't read value '${text}'`);
  const interp = new Interp({ host });
  return interp.eval(e, interp.globals);
}

/** Splits "name=value" like the CLI's -D option. */
export function parseDefine(text: string): [string, string] {
  const i = text.indexOf('=');
  if (i < 0) throw new FormaError('-D needs name=value, like -D height=120mm');
  return [text.slice(0, i).trim(), text.slice(i + 1)];
}

export function build(opts: BuildOptions): BuildResult {
  const t0 = Date.now();
  setQuality(opts.quality ?? 'normal');
  let mainSource: string | null = opts.source ?? null;
  const sourceOf = (file: string | null): string | null => {
    if (file === null || file === opts.file) return mainSource;
    return readText(opts.host, file);
  };
  try {
    const source = opts.source ?? readText(opts.host, opts.file!);
    mainSource = source;
    const overrides = new Map<string, Value>(opts.values);
    const rawOverrides = new Map<string, string>();
    for (const [name, text] of Object.entries(opts.defines ?? {})) {
      try {
        overrides.set(name, parseOverride(opts.host, name, text));
      } catch {
        rawOverrides.set(name, text);
      }
    }
    const interp = new Interp({ host: opts.host, path: opts.file, overrides, rawOverrides });
    if (opts.inspect) interp.inspectLog = { unions: [], diffs: [], skipped: 0 };
    const shape = interp.run(new Parser(lex(source, opts.file)).program(), Boolean(opts.allow2d));

    // Assemble per-layer meshes (exportable custom layers + default + non-export/overlay layers)
    const layers: LayerMesh[] = [];
    const customExportNames = [...interp.exportLayerShapes.keys()].filter((n) => n !== 'default');
    const makeLayerMesh = (meta: LayerValue, rawPolys: Poly[]): LayerMesh => {
      let lp = rawPolys;
      if (openEdges(lp) > 0) lp = fixTJunctions(lp);
      return {
        name: meta.name,
        export: meta.exportable,
        visible: meta.visible,
        opacity: meta.opacity,
        color: meta.color,
        overlay: meta.overlay,
        triangles: triangleCount(lp),
        polys: lp,
      };
    };

    if (customExportNames.length > 0) {
      // Model uses named exportable layers: emit each exportable layer separately for instant UI toggling
      for (const [name, shapes] of interp.exportLayerShapes) {
        const meta = interp.layerMeta.get(name) ?? BUILTIN_LAYERS.default;
        const lp = shapes.length === 1 ? shapes[0].world() : csgUnion(shapes.map((s) => s.world()));
        if (lp.length) layers.push(makeLayerMesh(meta, lp));
      }
    } else {
      const defPolys = shape.world();
      if (defPolys.length) layers.push(makeLayerMesh(BUILTIN_LAYERS.default, defPolys));
    }

    for (const [name, shapes] of interp.layerEntries) {
      const meta = interp.layerMeta.get(name)!;
      const lp: Poly[] = [];
      for (const s of shapes) for (const p of s.world()) lp.push(p);
      if (lp.length) layers.push(makeLayerMesh(meta, lp));
    }

    let polys: Poly[];
    if (opts.layer) {
      const found = layers.find((l) => l.name === opts.layer);
      if (!found) {
        const avail = layers.map((l) => l.name);
        throw new FormaError(`layer '${opts.layer}' not found${suggest(opts.layer, avail)}. Available: ${avail.join(', ')}`);
      }
      polys = found.polys;
    } else {
      polys = shape.world();
    }

    const bb = bboxOf(polys);
    if (bb === null) throw new FormaError('the result is empty — check your Difference/Intersection');
    let holes = openEdges(polys);
    if (holes > 0) {
      polys = fixTJunctions(polys);
      holes = openEdges(polys);
    }
    const params: Record<string, string> = {};
    for (const [k, v] of interp.params) params[k] = show(v);
    const paramMeta: Record<string, ParamMeta> = {};
    for (const [k, m] of interp.paramMeta) paramMeta[k] = m;
    const layerInfos: LayerInfo[] = layers.map(({ polys: _p, ...info }) => info);
    let inspected: { report: InspectReport; visuals: InspectVisuals } | null = null;
    if (opts.inspect) {
      inspected = inspectModel({
        polys, is2d: shape.is2d, log: interp.inspectLog, top: opts.layer ? [] : interp.topShapes, srcPos: interp.srcPos,
        mainFile: opts.file, layers,
      });
    }
    return {
      polys,
      layers,
      is2d: shape.is2d,
      paramDomains: interp.paramDomains,
      ...(inspected ? { inspectVisuals: inspected.visuals } : {}),
      report: {
        ok: true,
        size_mm: [0, 1, 2].map((k) => pyRoundTo(bb[1][k] - bb[0][k], 3)) as [number, number, number],
        bbox_mm: {
          min: bb[0].map((c) => pyRoundTo(c, 3)) as [number, number, number],
          max: bb[1].map((c) => pyRoundTo(c, 3)) as [number, number, number],
        },
        volume_mm3: pyRoundTo(volume(polys), 1),
        triangles: triangleCount(polys),
        watertight: holes === 0,
        open_edges: holes,
        layers: layerInfos,
        params,
        ...(interp.paramMeta.size ? { param_meta: paramMeta } : {}),
        log: interp.log,
        seconds: pyRoundTo((Date.now() - t0) / 1000, 2),
        ...(inspected ? { inspect: inspected.report } : {}),
      },
    };
  } catch (e) {
    if (e instanceof FormaError) {
      return { polys: null, report: { ok: false, error: makeBuildError(e.msg, e.line, e.col, e.file, sourceOf) } };
    }
    if (e instanceof RangeError && /call stack/i.test(e.message)) {
      return { polys: null, report: { ok: false, error: makeBuildError('the model is nested too deeply (endless recursion?)', null, null, null) } };
    }
    throw e;
  } finally {
    setQuality('normal');
  }
}

/** Evaluates normalized animation progress u in [0, 1] with loop shaping and easing. */
export function evalAnimateProgress(u: number, loop: AnimateLoop, ease: AnimateEase): number {
  const clamped = Math.max(0, Math.min(1, u));
  const shaped = loop === 'bounce'
    ? (clamped <= 0.5 ? clamped * 2 : (1 - clamped) * 2)
    : clamped;
  if (ease === 'in') return shaped * shaped;
  if (ease === 'out') return 1 - (1 - shaped) * (1 - shaped);
  if (ease === 'inOut') return shaped < 0.5 ? 2 * shaped * shaped : 1 - 2 * (1 - shaped) * (1 - shaped);
  return shaped;
}

function parseQtyString(s: string): [number, string] | null {
  const m = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(s.trim());
  if (!m) return null;
  return [parseFloat(m[1]), m[2]];
}

/** Samples all animated params at normalized timeline progress u in [0, 1] as Forma define strings. */
export function sampleAnimatedParams(paramMeta: Record<string, ParamMeta> | undefined, u: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!paramMeta) return out;
  for (const [name, meta] of Object.entries(paramMeta)) {
    if (!meta.animate || meta.min === undefined || meta.max === undefined) continue;
    const lo = parseQtyString(meta.min);
    const hi = parseQtyString(meta.max);
    if (!lo || !hi) continue;
    const t = evalAnimateProgress(u, meta.animate.loop, meta.animate.ease);
    const v = lo[0] + (hi[0] - lo[0]) * t;
    const rounded = Number(v.toFixed(4));
    out[name] = `${Object.is(rounded, -0) ? 0 : rounded}${lo[1]}`;
  }
  return out;
}

/** Samples all animated params at a discrete frame index in [0, frameCount - 1]. */
export function sampleAnimatedFrame(
  paramMeta: Record<string, ParamMeta> | undefined,
  frameIndex: number,
  frameCount: number,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!paramMeta || frameCount <= 0) return out;
  for (const [name, meta] of Object.entries(paramMeta)) {
    if (!meta.animate || meta.min === undefined || meta.max === undefined) continue;
    const lo = parseQtyString(meta.min);
    const hi = parseQtyString(meta.max);
    if (!lo || !hi) continue;
    const u = meta.animate.loop === 'once'
      ? (frameCount > 1 ? frameIndex / (frameCount - 1) : 0)
      : (frameIndex / frameCount);
    const t = evalAnimateProgress(u, meta.animate.loop, meta.animate.ease);
    const v = lo[0] + (hi[0] - lo[0]) * t;
    const rounded = Number(v.toFixed(4));
    out[name] = `${Object.is(rounded, -0) ? 0 : rounded}${lo[1]}`;
  }
  return out;
}
