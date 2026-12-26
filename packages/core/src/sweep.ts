// Param sweep: builds a model at many combinations of its param ranges and says where it breaks
// (MCP forma_check with sweep, CLI --sweep).
//
// * A param with a range, a list of choices or a true/false value is swept. Other params, and params set
//   with `defines`, keep their value.
// * Combinations that change the fewest params come first, so when a limit stops the sweep early the simplest
//   cases are already checked, and the first example of a problem is the easiest one to understand.
// * Every combination is built with the inspect checks. Findings that say the same thing at the same place are
//   grouped into one problem, with the param values at which it was seen.

import { build, BuildOptions, BuildResult } from './index.js';
import { ErrorKind, FormaError } from './errors.js';
import type { ParamDomain } from './interp.js';
import { Q, show, Value } from './values.js';

export interface SweepOptions {
  /** Most combinations to build, the default one included. */
  maxBuilds?: number;
  /** Do not start a build that would probably end after this many milliseconds. */
  budgetMs?: number;
  onProgress?: (done: number, planned: number) => void;
}

export interface SweepProblem {
  /** error: the model does not build or is not closed. warning: it builds, but an inspect check complains. */
  severity: 'error' | 'warning';
  kind: ErrorKind | 'not_closed' | 'floating' | 'collision' | 'touch_only' | 'gap' | 'missed_cut' | 'separate_bodies' | 'plate_contact' | 'below_plate';
  /** The message of the first (simplest) example; numbers in it may differ in the others. */
  message: string;
  /** Where the error is; warnings name the lines in their message. */
  line?: number;
  column?: number;
  file?: string;
  /** How many of the tested combinations have this problem. */
  count: number;
  /** True when the model already has this problem with its default values. */
  at_default: boolean;
  /** Tested values at which it was seen, only for params where other tested values were free of it. */
  when: Record<string, string>;
  /** Up to 3 combinations that show it, as defines. Only values that differ from the default are listed. */
  examples: Record<string, string>[];
}

export interface SweepReport {
  /** True when every tested combination builds a closed mesh (warnings do not count). */
  ok: boolean;
  /** Builds done, the default one included. */
  tested: number;
  /** Combinations of the values in `params`. */
  combinations: number;
  /** True when every value that the ranges and steps allow was tested in every combination. */
  exhaustive: boolean;
  /** Why some combinations were not built. */
  stopped?: 'limit' | 'time';
  /** The values used for every swept param. */
  params: Record<string, string[]>;
  /** Tested combinations with at least one error / at least one warning. */
  with_errors: number;
  with_warnings: number;
  problems: SweepProblem[];
  /** Problems left out of the list because it was too long. */
  more_problems?: number;
  /** Combinations where inspect ran out of time and skipped some checks. */
  partly_inspected?: number;
  note?: string;
  seconds: number;
}

export const DEFAULT_SWEEP_BUILDS = 200;
export const MAX_SWEEP_BUILDS = 5000;
const MAX_PROBLEMS = 20;
/** A range without a step has endless values: this many evenly spaced ones are enough. */
const MAX_UNSTEPPED = 9;

interface Axis {
  name: string;
  /** In the order they are tried: the default first, then the ends, then ever finer steps in between. */
  values: Value[];
  /** Position of each of `values` on the range (or in the list of choices). */
  rank: number[];
  isRange: boolean;
  /** False when the range allows more values than these. */
  full: boolean;
}

/** One combination: an index into `values` for every axis (0 = default). */
type Combo = number[];

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Indexes 0..n-1 ordered ends first, then midpoints, so that any prefix covers the whole range. */
function coarseToFine(n: number): number[] {
  if (n <= 2) return n === 2 ? [0, 1] : [0];
  const out = [0, n - 1];
  let gaps: [number, number][] = [[0, n - 1]];
  while (gaps.length) {
    const next: [number, number][] = [];
    for (const [a, b] of gaps) {
      if (b - a < 2) continue;
      const m = (a + b) >> 1;
      out.push(m);
      next.push([a, m], [m, b]);
    }
    gaps = next;
  }
  return out;
}

/** The values of a param when a range gets about `levels` evenly spaced ones (the default is always there). */
function makeAxis(name: string, dom: ParamDomain, levels: number): Axis {
  if (dom.kind === 'options') {
    const def = dom.options.findIndex((o) => show(o) === show(dom.value));
    const order = [def, ...dom.options.map((_, i) => i).filter((i) => i !== def)];
    return { name, values: order.map((i) => dom.options[i]), rank: order, isRange: false, full: true };
  }
  const { value, min, max } = dom;
  const whole = value.dim === null && [value.v, min.v, max.v].every(Number.isInteger);
  const step = dom.step?.v ?? (whole ? 1 : null);
  // steps count from min; max is allowed even when it is not on a step
  const steps = step === null ? Infinity : Math.floor((max.v - min.v) / step + 1e-9);
  const count = step === null ? Infinity : steps + 1 + (near(min.v + steps * step, max.v) ? 0 : 1);
  const n = Math.min(levels, count, step === null ? MAX_UNSTEPPED : Infinity);
  const at = (i: number): number => {
    if (i === 0) return min.v;
    if (i === n - 1) return max.v;
    const v = step === null
      ? min.v + ((max.v - min.v) * i) / (n - 1)
      : min.v + Math.round((i * (count - 1)) / (n - 1)) * step;
    return Number(v.toPrecision(12)); // 1.6 + 2 × 0.2 is 2, not 2.0000000000000004
  };
  const nums = [value.v];
  for (const i of coarseToFine(n)) {
    const v = at(i);
    if (!nums.some((x) => near(x, v))) nums.push(v);
  }
  const sorted = [...nums].sort((a, b) => a - b);
  return {
    name, values: nums.map((v) => (v === value.v ? value : new Q(v, value.dim))), rank: nums.map((v) => sorted.indexOf(v)),
    isRange: true, full: n === count,
  };
}

const gridSize = (axes: Axis[]) => axes.reduce((n, a) => n * a.values.length, 1);

/** Spreads the allowed number of builds over the ranges: every step when that fits, otherwise evenly spaced values. */
function planAxes(domains: [string, ParamDomain][], maxBuilds: number): Axis[] {
  const plan = (levels: number) => domains.map(([name, d]) => makeAxis(name, d, levels));
  let best = plan(2); // min, default and max are always worth trying
  for (let levels = 3; levels <= maxBuilds; levels++) {
    const next = plan(levels);
    if (gridSize(next) > maxBuilds) break;
    best = next;
    if (next.every((a) => a.full || (a.isRange && levels >= MAX_UNSTEPPED))) break;
  }
  return best;
}

/** Every way to pick `k` of the indexes 0..n-1. */
function* subsets(n: number, k: number, from = 0): Generator<number[]> {
  if (k === 0) { yield []; return; }
  for (let i = from; i <= n - k; i++) for (const rest of subsets(n, k - 1, i + 1)) yield [i, ...rest];
}

/** Combinations where exactly the axes in `changed` differ from the default. */
function* changesOf(axes: Axis[], changed: number[], combo: Combo, at = 0): Generator<Combo> {
  if (at === changed.length) { yield [...combo]; return; }
  const k = changed[at];
  for (let i = 1; i < axes[k].values.length; i++) {
    combo[k] = i;
    yield* changesOf(axes, changed, combo, at + 1);
  }
}

/** All combinations except the default: one param changed, then two, ... Params take turns, so a limit is fair to all. */
function* combosOf(axes: Axis[]): Generator<Combo> {
  for (let k = 1; k <= axes.length; k++) {
    let turns = [...subsets(axes.length, k)].map((s) => changesOf(axes, s, axes.map(() => 0)));
    while (turns.length) {
      const alive: typeof turns = [];
      for (const t of turns) {
        const r = t.next();
        if (r.done) continue;
        yield r.value;
        alive.push(t);
      }
      turns = alive;
    }
  }
}

type Finding = Pick<SweepProblem, 'severity' | 'kind' | 'message' | 'line' | 'column' | 'file'> & { key: string };

/** Everything that is wrong with one build. `baseBodies` is the number of separate solids with the default values. */
function findingsOf(res: BuildResult, baseBodies: number): Finding[] {
  const out: Finding[] = [];
  const add = (severity: Finding['severity'], kind: Finding['kind'], message: string, place = '', pos: Pick<Finding, 'line' | 'column' | 'file'> = {}) => {
    const key = `${severity}|${kind}|${place}`;
    if (out.some((f) => f.key === key)) return;
    out.push({ severity, kind, message, ...pos, key });
  };
  const r = res.report;
  if (!r.ok) {
    const e = r.error!;
    // the same error with other numbers in it is the same problem
    add('error', e.kind ?? 'error', e.message, `${e.file}:${e.line}:${e.column}|${e.message.replace(/-?\d+(\.\d+)?/g, '#')}`,
      { ...(e.line ? { line: e.line, column: e.column ?? 1 } : {}), ...(e.file ? { file: e.file } : {}) });
    return out;
  }
  if (!r.watertight) add('error', 'not_closed', `the mesh is not closed (${r.open_edges} open edges)`);
  const ins = r.inspect;
  if (!ins) return out;
  const line = (label: string | null | undefined) => (label ?? '').replace(/#\d+$/, ''); // "a.forma:4#2": the 2nd shape of a loop
  for (const f of ins.floating) {
    const src = line(f.source);
    add('warning', 'floating', `a body${src ? ` from ${src}` : ''} floats${f.gap_to_nearest_mm !== null ? `, ${f.gap_to_nearest_mm} mm from the rest` : ''}`, src);
  }
  if (!ins.floating.length && ins.bodies.length > baseBodies) {
    add('warning', 'separate_bodies', `the model is ${ins.bodies.length} separate bodies instead of ${baseBodies}`);
  }
  for (const x of ins.intersections) {
    add('warning', 'collision', `${line(x.a)} and ${line(x.b)} overlap (${x.overlap_mm3} mm³)`, `${line(x.a)}|${line(x.b)}`);
  }
  for (const x of ins.union_issues) {
    if (x.kind !== 'touch_only' && x.kind !== 'gap') continue; // buried and duplicate parts still print fine
    const [a, b] = [line(x.a), line(x.b)];
    add('warning', x.kind, x.kind === 'gap'
      ? `in the ${x.what} at ${x.union}, ${a} does not touch the rest${x.gap_mm !== undefined ? ` (gap ${x.gap_mm} mm)` : ''}`
      : `in the ${x.what} at ${x.union}, ${a} and ${b} only touch along an edge or at a point`, `${x.union}|${a}|${b}`);
  }
  for (const x of ins.noop_differences) {
    add('warning', 'missed_cut', `cutter ${line(x.cutter)} of the Difference at ${x.source} removes nothing`, `${x.source}|${line(x.cutter)}`);
  }
  const contact = ins.warnings.find((w) => w.includes('touches the build plate'));
  if (contact) add('warning', 'plate_contact', contact);
  if (ins.below_plate_mm > 0.01) add('warning', 'below_plate', `the model reaches ${ins.below_plate_mm} mm below Z = 0`);
  return out;
}

/** The part of an axis where a problem was seen: "28mm...30mm", ".hex", "2, 6", or null when it was seen everywhere. */
function whereSeen(axis: Axis, seen: Set<number>, tested: Set<number>): string | null {
  if (seen.size >= tested.size) return null;
  const byRank = (s: Set<number>) => [...s].sort((a, b) => axis.rank[a] - axis.rank[b]);
  const hit = byRank(seen);
  if (axis.isRange && hit.length > 1) {
    const all = byRank(tested);
    const from = all.indexOf(hit[0]);
    if (all[from + hit.length - 1] === hit[hit.length - 1]) return `${show(axis.values[hit[0]])}...${show(axis.values[hit[hit.length - 1]])}`;
  }
  return hit.map((i) => show(axis.values[i])).join(', ');
}

/**
 * Builds the model with its default values and then with combinations of its params.
 * Returns the default build; `sweep` is missing when that build fails, because there is nothing to compare with.
 */
export function sweepParams(opts: BuildOptions, sweep: SweepOptions = {}): BuildResult & { sweep?: SweepReport } {
  const t0 = Date.now();
  const maxBuilds = Math.max(1, Math.min(MAX_SWEEP_BUILDS, Math.floor(sweep.maxBuilds ?? DEFAULT_SWEEP_BUILDS)));
  const base = build({ ...opts, inspect: true });
  if (!base.report.ok) return base;
  let slowest = Date.now() - t0;

  const domains = [...(base.paramDomains ?? [])].filter(([name]) => !Object.hasOwn(opts.defines ?? {}, name));
  const axes = planAxes(domains, maxBuilds);
  const combinations = gridSize(axes);
  const baseBodies = base.report.inspect?.bodies.length ?? 1;
  const planned = Math.min(maxBuilds, combinations);

  const groups = new Map<string, { problem: SweepProblem; seen: Set<number>[] }>();
  const testedValues = axes.map(() => new Set<number>());
  let tested = 0, withErrors = 0, withWarnings = 0, partly = 0;
  let stopped: SweepReport['stopped'];

  const record = (combo: Combo, res: BuildResult) => {
    tested++;
    combo.forEach((i, k) => testedValues[k].add(i));
    if (res.report.inspect?.truncated) partly++;
    const found = findingsOf(res, baseBodies);
    if (found.some((f) => f.severity === 'error')) withErrors++;
    if (found.some((f) => f.severity === 'warning')) withWarnings++;
    for (const { key, ...f } of found) {
      let g = groups.get(key);
      if (!g) {
        g = { problem: { ...f, count: 0, at_default: tested === 1, when: {}, examples: [] }, seen: axes.map(() => new Set<number>()) };
        groups.set(key, g);
      }
      g.problem.count++;
      combo.forEach((i, k) => g!.seen[k].add(i));
      if (g.problem.examples.length < 3) {
        g.problem.examples.push(Object.fromEntries(axes.flatMap((a, k) => (combo[k] ? [[a.name, show(a.values[combo[k]])]] : []))));
      }
    }
    sweep.onProgress?.(tested, planned);
  };

  record(axes.map(() => 0), base);
  for (const combo of combosOf(axes)) {
    if (tested >= maxBuilds) { stopped = 'limit'; break; }
    if (sweep.budgetMs !== undefined && Date.now() - t0 + slowest * 1.5 > sweep.budgetMs) { stopped = 'time'; break; }
    const t = Date.now();
    const values = new Map(axes.map((a, k) => [a.name, a.values[combo[k]]]));
    record(combo, buildCombo({ ...opts, inspect: true, values }));
    slowest = Math.max(slowest, Date.now() - t);
  }

  const problems = [...groups.values()].map(({ problem, seen }) => {
    axes.forEach((a, k) => {
      const w = whereSeen(a, seen[k], testedValues[k]);
      if (w !== null) problem.when[a.name] = w;
    });
    return problem;
  }).sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning')
    || Number(a.at_default) - Number(b.at_default) || b.count - a.count);

  const report: SweepReport = {
    ok: withErrors === 0,
    tested,
    combinations,
    exhaustive: tested === combinations && axes.every((a) => a.full),
    ...(stopped ? { stopped } : {}),
    params: Object.fromEntries(axes.map((a) => [a.name, a.values.map((v, i) => [a.rank[i], show(v)] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1])])),
    with_errors: withErrors,
    with_warnings: withWarnings,
    problems: problems.slice(0, MAX_PROBLEMS),
    ...(problems.length > MAX_PROBLEMS ? { more_problems: problems.length - MAX_PROBLEMS } : {}),
    ...(partly ? { partly_inspected: partly } : {}),
    ...(axes.length ? {} : { note: "nothing to sweep — give a param a range or choices, like 'param wall = 2mm in 1mm...4mm, step: 0.5mm'" }),
    seconds: Math.round((Date.now() - t0) / 10) / 100,
  };
  return { ...base, sweep: report };
}

/** A crash inside the geometry kernel at one combination is a finding, not the end of the sweep. */
function buildCombo(opts: BuildOptions): BuildResult {
  try {
    return build(opts);
  } catch (e: any) {
    if (e instanceof FormaError) throw e;
    const message = `the geometry engine failed: ${e?.message ?? e}`;
    return { polys: null, report: { ok: false, error: { message, line: null, column: null, file: null, kind: 'geometry' } } };
  }
}
