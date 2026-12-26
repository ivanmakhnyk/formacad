// The interpreter: runs a parsed program and produces a Shape. Ported from the Python reference engine;
// every message, label and check is kept identical so both engines pass the same tests.

import { FormaError, Pos } from './errors.js';
import { Dim, lex, UNITS } from './lexer.js';
import { Node, Parser } from './parser.js';
import { suggest } from './difflib.js';
import {
  bboxOf, convexHull2d, convexHull3d, csgIntersectMany, csgSubtract, csgSubtractMany, csgUnion, fan, makePoly, Mat3, matDet, matMul,
  fixTJunctions, openEdges, Poly, pointInOutline, prism2d, primBox, primCone, primSphere, primTorus, pyRound, quality,
  rotAxis, rotX, rotY, rotZ, segmentsFor, signedArea, sliceZ, stretchZ, cleanOutline, Vec2, Vec3, volume,
} from './geometry.js';
import { manifoldContoursToPrism, manifoldHull3d, manifoldMinkowski, manifoldOffset2d, manifoldProject, manifoldSlice } from './manifold.js';
import { applyBevel2d, applyBevel3d, BevelKind, EDGE_SELECTORS, EdgeSelector } from './bevel.js';
import { loft3d, SHELL_FACES, ShellFace, shell3d, sweep3d } from './modeling.js';
import { getBundledFont, layoutText, parseTtfBytes, TtfFont } from './ttf.js';
import { getStdSource, listStdModules } from './std.js';
import { basename, dirname, extname, Host, join, readText, stem } from './host.js';
import { read3mf, readDxf, readObj, readStl, readSvg } from './importers.js';
import {
  buildSurfaceMesh, decodePngGray, downsampleGrid,
  MAX_SURFACE_MESH_CELLS, MAX_SURFACE_MESH_RES, parseHeightText,
} from './surface.js';
import {
  Arg, BBox, BUILTIN_LAYERS, Builtin, Closure, Component, dimExp, Enum, Env, EXP_DIM, flattenShapes, FontValue,
  RandomValue, RangeValue, StructInstance, StructType,
  FunctionValue, LayerValue, Module, Q, Shape, show, typename, Value,
} from './values.js';

export const COLORS: Record<string, string> = {
  white: '#f4f6f8', black: '#1d1f22', red: '#d64541', orange: '#f08a24', yellow: '#f4d03f',
  green: '#3fa34d', blue: '#3a78c9', purple: '#8e5bc5', pink: '#f29bb8', brown: '#7b4a2e',
  gray: '#8a9099', grey: '#8a9099', silver: '#c4cad2', gold: '#d4a72c',
};

export const SHAPE_METHODS = ['at', 'move', 'rotate', 'scale', 'resize', 'mirror', 'transform', 'align', 'above', 'below', 'leftOf', 'rightOf', 'inFrontOf', 'behind', 'color', 'layer', 'extrude', 'revolve', 'offset', 'slice', 'project', 'fillet', 'chamfer', 'shell', 'sweep'];

const REQUIRED = Symbol('required');
type Def<T> = T | typeof REQUIRED;

const radians = (d: number) => (d * Math.PI) / 180;
const degrees = (r: number) => (r * 180) / Math.PI;
const isQ = (v: Value): v is Q => v instanceof Q;
const isList = (v: Value): v is Value[] => Array.isArray(v);
const isWhole = (x: number) => Number.isFinite(x) && x === Math.trunc(x);

class ReturnSignal {
  constructor(public value: Value) {}
}

export interface LogEntry { line: number; text: string; kind?: 'warning' }

/** Labelled and positional arguments of a call, with the checks shared by all builtins. */
class Args {
  vals = new Map<string, [Value, Pos]>();

  constructor(public f: string, args: Arg[], public pos: Pos, allowed: string[], positional: string[] = []) {
    let pi = 0;
    for (let [label, val, apos] of args) {
      if (label === null) {
        if (pi >= positional.length) {
          const hint = allowed.map((a) => a + ':').join(', ');
          throw new FormaError(`${f}: add a label to this value (${hint})`, apos);
        }
        label = positional[pi++];
      }
      if (!allowed.includes(label)) {
        throw new FormaError(`${f} has no parameter '${label}'${suggest(label, allowed)}. Available: ${allowed.join(', ')}`, apos);
      }
      if (this.vals.has(label)) throw new FormaError(`${f}: '${label}' is given twice`, apos);
      this.vals.set(label, [val, apos]);
    }
  }

  has(label: string): boolean {
    return this.vals.has(label);
  }

  at(label: string): Pos {
    return this.vals.get(label)![1];
  }

  raw<T = Value>(label: string, def: Def<T> = REQUIRED): Value | T {
    if (!this.vals.has(label)) {
      if (def === REQUIRED) throw new FormaError(`${this.f} needs '${label}:'`, this.pos);
      return def;
    }
    return this.vals.get(label)![0];
  }

  private q<T>(label: string, def: Def<T>, dim: Dim, what: string): number | T {
    if (!this.vals.has(label)) {
      if (def === REQUIRED) throw new FormaError(`${this.f} needs '${label}:' (${what})`, this.pos);
      return def;
    }
    const [v, apos] = this.vals.get(label)!;
    if (!isQ(v) || (v.dim !== null && v.dim !== dim)) {
      throw new FormaError(`${this.f}: ${label}: must be ${what}, got ${typename(v)} (${show(v)})`, apos);
    }
    return v.v;
  }

  length(label: string): number;
  length<T>(label: string, def: T): number | T;
  length(label: string, def: any = REQUIRED) { return this.q(label, def, 'len', 'a length like 10mm'); }

  angle(label: string): number;
  angle<T>(label: string, def: T): number | T;
  angle(label: string, def: any = REQUIRED) { return this.q(label, def, 'angle', 'an angle like 45deg'); }

  number(label: string): number;
  number<T>(label: string, def: T): number | T;
  number(label: string, def: any = REQUIRED) { return this.q(label, def, null, 'a plain number'); }

  flag(label: string, def = false): boolean {
    const v = this.raw(label, def);
    if (typeof v !== 'boolean') throw new FormaError(`${this.f}: ${label}: must be true or false`, this.at(label));
    return v;
  }

  positive(label: string, value: number): number {
    if (value <= 0) {
      throw new FormaError(`${this.f}: ${label} must be greater than 0`, this.has(label) ? this.at(label) : this.pos);
    }
    return value;
  }

  radius(r = 'r', d = 'd', def: Def<number> = REQUIRED): number {
    if (this.has(r) && this.has(d)) throw new FormaError(`${this.f}: give either ${r}: or ${d}:, not both`, this.pos);
    if (this.has(d)) return this.positive(d, this.length(d)) / 2;
    if (this.has(r) || def === REQUIRED) {
      if (!this.has(r)) throw new FormaError(`${this.f} needs a size: '${r}:' (radius) or '${d}:' (diameter)`, this.pos);
      return this.positive(r, this.length(r));
    }
    return def;
  }
}

function checkSameKind(shapes: Shape[], what: string, pos: Pos | null): boolean {
  const kinds = new Set(shapes.map((s) => s.is2d));
  if (kinds.size > 1) {
    throw new FormaError(`${what} mixes 2D and 3D shapes — turn the 2D ones into 3D first with .extrude(height:) or .revolve()`, pos);
  }
  return kinds.size ? [...kinds][0] : false;
}

/** Unions (and component bodies) and Differences recorded while building, for build({ inspect: true }). */
export interface InspectLog {
  unions: { what: string; pos: Pos; children: Shape[] }[];
  diffs: { pos: Pos; base: Shape; cutters: Shape[]; is2d: boolean }[];
  skipped: number;
}
const INSPECT_LOG_LIMIT = 400;

function combine(shapes: Shape[], what: string, pos: Pos | null): Shape {
  const active = shapes.filter((s) => s.layer.exportable || s.layer.overlay);
  if (!active.length) return new Shape([]);
  const is2d = checkSameKind(active, what, pos);
  if (active.length === 1) return active[0];
  return new Shape(csgUnion(active.map((s) => s.world())), undefined, undefined, null, is2d);
}

export function qArith(op: string, a: Q, b: Q, pos: Pos): Q {
  const da = a.dim, db = b.dim;
  if (op === '+' || op === '-' || op === '%') {
    if (da && db && da !== db) {
      const verb = ({ '+': 'add', '-': 'subtract', '%': 'take the remainder of' } as any)[op];
      throw new FormaError(`can't ${verb} ${typename(a)} (${a}) and ${typename(b)} (${b})`, pos);
    }
    if (op === '%') {
      if (b.v === 0) throw new FormaError('remainder by zero', pos);
      return new Q(a.v % b.v, da || db);
    }
    return new Q(op === '+' ? a.v + b.v : a.v - b.v, da || db);
  }
  if (op === '*') {
    if (da === 'angle' || db === 'angle') {
      if (da && db) throw new FormaError(`can't multiply ${a} by ${b}`, pos);
      return new Q(a.v * b.v, da || db);
    }
    const e = dimExp(da) + dimExp(db);
    if (e > 3) throw new FormaError(`${a} * ${b} would give mm${'⁴⁵⁶'[e - 4]} — Forma only knows mm, mm² and mm³`, pos);
    return new Q(a.v * b.v, EXP_DIM[e]);
  }
  if (op === '/') {
    if (b.v === 0) throw new FormaError('division by zero', pos);
    if (da === 'angle' || db === 'angle') {
      if (da === db) return new Q(a.v / b.v);
      if (db) throw new FormaError(`can't divide ${typename(a)} by ${typename(b)}`, pos);
      return new Q(a.v / b.v, da);
    }
    const e = dimExp(da) - dimExp(db);
    if (e < 0) throw new FormaError(`can't divide ${typename(a)} (${a}) by ${typename(b)} (${b})`, pos);
    return new Q(a.v / b.v, EXP_DIM[e]);
  }
  if (op === '^') {
    if (db) throw new FormaError(`the power must be a plain number, got ${typename(b)}`, pos);
    if (da === 'angle') throw new FormaError("can't raise an angle to a power", pos);
    let dim: Dim = null;
    if (da) {
      const e = dimExp(da) * b.v;
      if (!isWhole(e) || !(e >= 0 && e <= 3)) throw new FormaError(`${a} ^ ${b} doesn't give mm, mm² or mm³`, pos);
      dim = EXP_DIM[e];
    }
    if (a.v < 0 && !isWhole(b.v)) throw new FormaError("can't raise a negative number to a fractional power", pos);
    const r = a.v ** b.v;
    if (!Number.isFinite(r) && Number.isFinite(a.v) && Number.isFinite(b.v)) throw new FormaError('the number is too large', pos);
    return new Q(r, dim);
  }
  throw new FormaError(`unknown operator '${op}'`, pos);
}

export interface InterpOptions {
  host: Host;
  /** Absolute path of the main file (used for relative imports); null for unsaved code. */
  path?: string | null;
  overrides?: Map<string, Value>;
  /** Raw -D override strings (used when a string param is given an unquoted value like -D label=Hello). */
  rawOverrides?: Map<string, string>;
}

export type AnimateLoop = 'cycle' | 'bounce' | 'once';
export type AnimateEase = 'linear' | 'in' | 'out' | 'inOut';

export interface AnimateMeta {
  duration: number;
  frames: number;
  loop: AnimateLoop;
  ease: AnimateEase;
}

export interface ParamMeta {
  type?: 'string';
  min?: string;
  max?: string;
  step?: string;
  options?: string[];
  animate?: AnimateMeta;
}

/** The exact values that a param accepts, for the param sweep (ParamMeta holds rounded text for the UI). */
export type ParamDomain =
  | { kind: 'range'; value: Q; min: Q; max: Q; step: Q | null }
  | { kind: 'options'; value: Value; options: Value[] };

export class Interp {
  host: Host;
  overrides: Map<string, Value>;
  rawOverrides: Map<string, string>;
  modules = new Map<string, Module>();
  loading: string[] = [];
  moduleDepth = 0;
  callEnv: Env | null = null;
  params = new Map<string, Value>();
  paramMeta = new Map<string, ParamMeta>();
  /** Params with a range, a list of choices, or a true/false value. */
  paramDomains = new Map<string, ParamDomain>();
  log: LogEntry[] = [];
  exported: Shape | null = null;
  /** Where each shape was written: the statement that produced it (the outermost one wins). */
  srcPos = new WeakMap<Shape, Pos>();
  /** The shapes written at the top level of the main file (set by run()). */
  topShapes: Shape[] = [];
  /** Set by build({ inspect: true }) to record every Union / component body and Difference for inspect. */
  inspectLog: InspectLog | null = null;
  /** Shapes collected per layer for multi-layer preview and --layer export. */
  layerMeta = new Map<string, LayerValue>();
  layerEntries = new Map<string, Shape[]>();
  /** Top-level shapes grouped by exportable layer name (when multiple exportable layers are used). */
  exportLayerShapes = new Map<string, Shape[]>();
  funcDepth = 0;
  builtins = new Env();
  globals: Env;
  path: string | null;

  constructor(opts: InterpOptions) {
    this.host = opts.host;
    this.overrides = opts.overrides ?? new Map();
    this.rawOverrides = opts.rawOverrides ?? new Map();
    const table: Record<string, (argv: Arg[], clo: Closure | null, pos: Pos) => Value> = {
      Bezier: this.bBezier, Box: this.bBox, Circle: this.bCircle, Cone: this.bCone, Cylinder: this.bCylinder, Difference: this.bDifference,
      Extrude: this.bExtrude, Font: this.bFont, ForEach: this.bForEach, Helix: this.bHelix, Hull: this.bHull, Import: this.bImport,
      Intersection: this.bIntersection, Layer: this.bLayer, Loft: this.bLoft, Minkowski: this.bMinkowski, Offset: this.bOffset,
      Polygon: this.bPolygon, Polyhedron: this.bPolyhedron, Project: this.bProject,
      Random: this.bRandom, Rect: this.bRect, Revolve: this.bRevolve, Slice: this.bSlice,
      Sphere: this.bSphere, Spline: this.bSpline, Surface: this.bSurface, Text: this.bText, Torus: this.bTorus, Union: this.bUnion,
      abs: this.bAbs, acos: this.bAcos, asin: this.bAsin, assert: this.bAssert, atan: this.bAtan, atan2: this.bAtan2,
      ceil: this.bCeil, chr: this.bChr, concat: this.bConcat, cos: this.bCos, cross: this.bCross, dot: this.bDot, exp: this.bExp,
      floor: this.bFloor, isAngle: this.bIsAngle, isArea: this.bIsArea, isBool: this.bIsBool, isFunction: this.bIsFunction,
      isLength: this.bIsLength, isList: this.bIsList, isNumber: this.bIsNumber, isShape: this.bIsShape, isString: this.bIsString,
      isVolume: this.bIsVolume,
      log: this.bLog, log10: this.bLog10, max: this.bMax, min: this.bMin, norm: this.bNorm, ord: this.bOrd,
      pow: this.bPow, print: this.bPrint, round: this.bRound, sign: this.bSign, sin: this.bSin, sqrt: this.bSqrt,
      stride: this.bStride, tan: this.bTan, typeOf: this.bTypeOf,
    };
    for (const [name, fn] of Object.entries(table)) this.builtins.vars.set(name, new Builtin(name, fn.bind(this)));
    this.builtins.vars.set('Cube', this.builtins.vars.get('Box')!);
    this.builtins.vars.set('Group', this.builtins.vars.get('Union')!);
    this.builtins.vars.set('Square', this.builtins.vars.get('Rect')!);
    this.builtins.vars.set('pi', new Q(Math.PI));
    this.globals = new Env(this.builtins);
    this.path = opts.path ?? null;
    this.globals.vars.set(' dir', this.path ? dirname(this.path) : this.host.cwd());
  }

  // ---- running -------------------------------------------------------------------------

  run(prog: Node[], allow2d = false): Shape {
    const declared = prog.filter((st) => st[0] === 'param').map((st) => st[2]);
    for (const name of new Set([...this.overrides.keys(), ...this.rawOverrides.keys()])) {
      if (!declared.includes(name)) throw new FormaError(`-D ${name}: there is no 'param ${name}' in the file${suggest(name, declared)}`);
    }
    const top: Shape[] = [];
    for (const st of prog) this.exec(st, this.globals, top);
    this.topShapes = top;
    let result: Shape;
    if (this.exported !== null) {
      result = this.exported;
      if (result.layer.exportable) this.recordExportLayer(result.layer, result);
    } else if (!top.length) {
      throw new FormaError("the file doesn't create any shapes — write a shape like Sphere(r: 10mm), or use 'export'");
    } else {
      for (const s of top) {
        if (s.layer.exportable && s.layer.name === 'default') this.recordExportLayer(BUILTIN_LAYERS.default, s);
      }
      result = combine(top, 'the file', null);
    }
    if (result.is2d && !allow2d) {
      throw new FormaError('the result is a flat 2D shape, which cannot be printed — make it 3D with .extrude(height: 5mm) or .revolve()');
    }
    return result;
  }

  private recordLayerEntry(layer: LayerValue, shape: Shape): void {
    if (!this.layerMeta.has(layer.name)) this.layerMeta.set(layer.name, layer);
    let list = this.layerEntries.get(layer.name);
    if (!list) { list = []; this.layerEntries.set(layer.name, list); }
    const colored = layer.color && shape.color === null ? shape.derive({ color: layer.color }) : shape;
    list.push(colored);
  }

  private recordExportLayer(layer: LayerValue, shape: Shape): void {
    if (!this.layerMeta.has(layer.name)) this.layerMeta.set(layer.name, layer);
    let list = this.exportLayerShapes.get(layer.name);
    if (!list) { list = []; this.exportLayerShapes.set(layer.name, list); }
    list.push(shape);
  }

  private resolveColorArg(v: Value, apos: Pos): string {
    let cname = v instanceof Enum ? v.name : typeof v === 'string' ? v : null;
    if (cname === null) throw new FormaError('color must be a color name (like .blue) or "#rrggbb"', apos);
    if (!cname.startsWith('#')) {
      if (!(cname in COLORS)) {
        throw new FormaError(`unknown color '${cname}'${suggest(cname, Object.keys(COLORS))}. Available: ${Object.keys(COLORS).join(', ')}`, apos);
      }
      return COLORS[cname];
    }
    if (Array.from(cname).length !== 7 || !/^#[0-9a-fA-F]{6}$/.test(cname)) {
      throw new FormaError('colors in hex look like "#ff8800"', apos);
    }
    return cname;
  }

  private resolveLayerTarget(v: Value, pos: Pos): LayerValue {
    if (v instanceof LayerValue) return v;
    if (v instanceof Enum) {
      const builtins = Object.keys(BUILTIN_LAYERS);
      if (v.name in BUILTIN_LAYERS) return BUILTIN_LAYERS[v.name as keyof typeof BUILTIN_LAYERS];
      throw new FormaError(`unknown built-in layer '.${v.name}'${suggest(v.name, builtins)}. Available: ${builtins.map((b) => '.' + b).join(', ')}`, pos);
    }
    throw new FormaError('.layer needs a Layer(...) value or a built-in layer (.default, .debug, .reference, .hidden)', pos);
  }

  private applyLayerToShape(shape: Shape, layer: LayerValue): Shape {
    if (layer.overlay) {
      this.recordLayerEntry(layer, shape);
      // Overlay shapes (like .debug) still participate in booleans on .default
      return shape;
    }
    if (!layer.exportable) {
      this.recordLayerEntry(layer, shape);
      const colored = layer.color && shape.color === null ? shape.derive({ color: layer.color, layer }) : shape.derive({ layer });
      return colored;
    }
    const next = layer.color && shape.color === null ? shape.derive({ color: layer.color, layer }) : shape.derive({ layer });
    if (layer.name !== 'default') this.recordExportLayer(layer, next);
    return next;
  }

  private doImport(st: Node, env: Env): void {
    const [, pos, rel, alias] = st as [string, Pos, string, string | null];
    if (!env.vars.has(' dir')) throw new FormaError('import must be at the top of the file, not inside a block', pos);
    if (!rel.endsWith('.forma')) throw new FormaError(`import loads .forma files; for meshes use Import("${rel}") as a shape`, pos);
    let mod: Module;
    if (rel.startsWith('std/')) {
      const name = rel.slice(4);
      const src = getStdSource(name);
      if (src === null) {
        const avail = listStdModules();
        throw new FormaError(`unknown standard library 'std/${name}'${suggest(name, avail)}. Available: ${avail.map((f) => 'std/' + f).join(', ')}`, pos);
      }
      mod = this.loadModuleFromSource('std/' + name, src, pos);
    } else {
      const full = join(env.vars.get(' dir') as string, rel);
      if (!this.host.isFile(full)) throw new FormaError(`can't find '${rel}' (looked for ${full})`, pos);
      mod = this.loadModule(full, pos);
    }
    if (alias) {
      env.define(alias, mod, pos);
      return;
    }
    for (const name of mod.names()) {
      if (env.vars.has(name)) {
        const s = stem(basename(rel));
        throw new FormaError(`'${name}' from ${rel} clashes with a name defined here — use: import "${rel}" as ${s.replace(/-/g, '_')}`, pos);
      }
      env.vars.set(name, mod.env.vars.get(name)!);
    }
  }

  private loadModuleFromSource(key: string, source: string, pos: Pos): Module {
    if (this.modules.has(key)) return this.modules.get(key)!;
    if (this.loading.includes(key)) {
      const chain = this.loading.slice(this.loading.indexOf(key)).concat(key).map(basename).join(' → ');
      throw new FormaError(`circular import: ${chain}`, pos);
    }
    this.loading.push(key);
    this.moduleDepth++;
    try {
      const env = new Env(this.builtins);
      env.vars.set(' dir', dirname(key));
      for (const st of new Parser(lex(source, key)).program()) this.exec(st, env, []);
      const mod = new Module(stem(basename(key)), env, key);
      this.modules.set(key, mod);
      return mod;
    } finally {
      this.moduleDepth--;
      this.loading.pop();
    }
  }

  private loadModule(full: string, pos: Pos): Module {
    const cached = this.modules.get(full);
    if (cached) return cached;
    if (this.loading.includes(full) || full === this.path) {
      const chain = [...this.loading, full].map((p) => basename(p)).join(' → ');
      throw new FormaError(`import cycle: ${chain}`, pos);
    }
    const prog = new Parser(lex(readText(this.host, full), full)).program();
    const env = new Env(this.builtins);
    env.vars.set(' dir', dirname(full));
    this.loading.push(full);
    this.moduleDepth++;
    try {
      for (const st of prog) this.exec(st, env, []);
    } finally {
      this.moduleDepth--;
      this.loading.pop();
    }
    const mod = new Module(stem(basename(full)), env, full);
    this.modules.set(full, mod);
    return mod;
  }

  private runBlock(stmts: Node[], env: Env, collect: Shape[]): void {
    for (const st of stmts) this.exec(st, env, collect);
  }

  private exec(st: Node, env: Env, collect: Shape[]): void {
    const kind: string = st[0], pos: Pos = st[1];
    if (kind === 'expr') {
      const before = collect.length;
      flattenShapes(this.eval(st[2], env), collect);
      for (let i = before; i < collect.length; i++) this.srcPos.set(collect[i], pos);
    } else if (kind === 'let') {
      env.define(st[2], this.eval(st[3], env), pos);
    } else if (kind === 'param' && this.moduleDepth) {
      env.define(st[2], this.eval(st[3], env), pos); // params of a library are just constants
    } else if (kind === 'param') {
      const name = st[2];
      const defVal = this.eval(st[3], env);
      let val: Value;
      if (this.overrides.has(name)) {
        val = this.overrides.get(name)!;
      } else if (this.rawOverrides.has(name)) {
        if (typeof defVal === 'string') {
          val = this.rawOverrides.get(name)!;
        } else {
          throw new FormaError(`-D ${name}: can't read value '${this.rawOverrides.get(name)}'`, pos);
        }
      } else {
        val = defVal;
      }
      const constraint = st[4] ?? null;
      if (constraint) {
        if (constraint.kind === 'range') {
          const lo = this.eval(constraint.min, env);
          const hi = this.eval(constraint.max, env);
          if (!(val instanceof Q) || !(lo instanceof Q) || !(hi instanceof Q)) {
            throw new FormaError(`param '${name}' range bounds and value must be numbers or quantities`, pos);
          }
          if (val.dim !== lo.dim || lo.dim !== hi.dim) {
            throw new FormaError(`param '${name}' range units don't match: ${typename(val)} vs ${typename(lo)}...${typename(hi)}`, pos);
          }
          if (lo.v >= hi.v) {
            throw new FormaError(`param '${name}' min (${show(lo)}) must be less than max (${show(hi)})`, pos);
          }
          let stepStr: string | undefined;
          let stepQ: Q | null = null;
          if (constraint.step) {
            const stVal = this.eval(constraint.step, env);
            if (!(stVal instanceof Q) || stVal.dim !== val.dim || stVal.v <= 0) {
              throw new FormaError(`param '${name}' step must be a positive ${typename(val)}`, pos);
            }
            stepStr = show(stVal);
            stepQ = stVal;
          }
          if (val.v < lo.v || val.v > hi.v) {
            throw new FormaError(`param '${name}' = ${show(val)} is outside ${show(lo)}...${show(hi)}`, pos);
          }
          let animateMeta: AnimateMeta | undefined;
          if (constraint.animate) {
            const anim = constraint.animate as { pos: Pos; args: [string | null, Node, Pos][]; closure: Node | null };
            if (anim.closure) throw new FormaError(`param '${name}': .animate() does not take a block`, anim.pos);
            const allowed = ['duration', 'frames', 'loop', 'ease'];
            const seen = new Set<string>();
            let duration = 3;
            let frames = 24;
            let loop: AnimateLoop = 'cycle';
            let ease: AnimateEase = 'linear';
            for (const [lbl, expr, apos] of anim.args) {
              if (!lbl) throw new FormaError(`param '${name}': .animate() expects named arguments (duration:, frames:, loop:, ease:)`, apos);
              if (!allowed.includes(lbl)) {
                throw new FormaError(`param '${name}': unknown .animate() option '${lbl}'${suggest(lbl, allowed)}`, apos);
              }
              if (seen.has(lbl)) throw new FormaError(`param '${name}': duplicate .animate() option '${lbl}'`, apos);
              seen.add(lbl);
              const av = this.eval(expr, env);
              if (lbl === 'duration') {
                if (!(av instanceof Q) || av.dim !== null || av.v <= 0) {
                  throw new FormaError(`param '${name}': .animate(duration:) must be a positive number of seconds`, apos);
                }
                duration = av.v;
              } else if (lbl === 'frames') {
                if (!(av instanceof Q) || av.dim !== null || !Number.isInteger(av.v) || av.v < 2 || av.v > 600) {
                  throw new FormaError(`param '${name}': .animate(frames:) must be a whole number from 2 to 600`, apos);
                }
                frames = av.v;
              } else if (lbl === 'loop') {
                const loops: AnimateLoop[] = ['cycle', 'bounce', 'once'];
                if (!(av instanceof Enum) || !loops.includes(av.name as AnimateLoop)) {
                  const hint = av instanceof Enum ? suggest(av.name, loops) : '';
                  throw new FormaError(`param '${name}': .animate(loop:) must be .cycle, .bounce, or .once${hint}`, apos);
                }
                loop = av.name as AnimateLoop;
              } else if (lbl === 'ease') {
                const eases: AnimateEase[] = ['linear', 'in', 'out', 'inOut'];
                if (!(av instanceof Enum) || !eases.includes(av.name as AnimateEase)) {
                  const hint = av instanceof Enum ? suggest(av.name, eases) : '';
                  throw new FormaError(`param '${name}': .animate(ease:) must be .linear, .in, .out, or .inOut${hint}`, apos);
                }
                ease = av.name as AnimateEase;
              }
            }
            animateMeta = { duration, frames, loop, ease };
          }
          const meta: ParamMeta = { min: show(lo), max: show(hi) };
          if (stepStr) meta.step = stepStr;
          if (animateMeta) meta.animate = animateMeta;
          this.paramMeta.set(name, meta);
          this.paramDomains.set(name, { kind: 'range', value: val, min: lo, max: hi, step: stepQ });
        } else if (constraint.kind === 'options') {
          const opts = this.eval(constraint.expr, env);
          if (!isList(opts) || opts.length === 0) {
            throw new FormaError(`param '${name}' options after 'in' must be a non-empty list`, pos);
          }
          const eq = (a: Value, b: Value) =>
            (a instanceof Q && b instanceof Q && a.dim === b.dim && a.v === b.v)
            || (a instanceof Enum && b instanceof Enum && a.name === b.name)
            || pyEquals(a, b);
          if (!opts.some((o) => eq(val, o))) {
            throw new FormaError(`param '${name}' = ${show(val)} must be one of: ${opts.map(show).join(', ')}`, pos);
          }
          this.paramMeta.set(name, { options: opts.map(show) });
          this.paramDomains.set(name, { kind: 'options', value: val, options: opts });
        }
      } else if (typeof val === 'boolean') {
        this.paramDomains.set(name, { kind: 'options', value: val, options: [false, true] });
      }
      if (typeof defVal === 'string' || typeof val === 'string') {
        const existing = this.paramMeta.get(name) ?? {};
        this.paramMeta.set(name, { ...existing, type: 'string' });
      }
      this.params.set(name, val);
      env.define(name, val, pos);
    } else if (kind === 'component') {
      env.define(st[2], new Component(st[2], st[3], st[4], env, pos), pos);
    } else if (kind === 'func') {
      env.define(st[2], new FunctionValue(st[2], st[3], st[4], env, pos), pos);
    } else if (kind === 'struct') {
      const sname: string = st[2];
      const fields: [string, Node | null, Pos][] = st[3];
      const seen = new Set<string>();
      for (const [fname, , fpos] of fields) {
        if (seen.has(fname)) throw new FormaError(`struct '${sname}' already has a field '${fname}'`, fpos);
        seen.add(fname);
      }
      const methods = new Map<string, FunctionValue>();
      for (const m of st[4] as Node[]) {
        const mname: string = m[2];
        if (seen.has(mname) || methods.has(mname)) {
          throw new FormaError(`struct '${sname}' already has a member '${mname}'`, m[1]);
        }
        methods.set(mname, new FunctionValue(mname, m[3], m[4], env, m[1]));
      }
      env.define(sname, new StructType(sname, fields, methods, env, pos), pos);
    } else if (kind === 'return') {
      if (this.funcDepth === 0) throw new FormaError("'return' can only be used inside a func", pos);
      throw new ReturnSignal(this.eval(st[2], env));
    } else if (kind === 'import') {
      this.doImport(st, env);
    } else if (kind === 'export' && this.moduleDepth) {
      // a library's export is ignored when it is imported
    } else if (kind === 'export') {
      const v = this.eval(st[2], env);
      const shapes: Shape[] = [];
      flattenShapes(v, shapes);
      if (!shapes.length) throw new FormaError(`export needs a shape, got ${typename(v)}`, pos);
      this.exported = combine(shapes, 'export', pos);
    } else if (kind === 'for') {
      const seq = this.eval(st[3], env);
      if (seq instanceof RangeValue) {
        throw new FormaError(`'for' needs a whole-number range like 0..<4, or use stride(from: ${seq.lo}, to: ${seq.hi}, by: ...)`, pos);
      }
      if (!isList(seq)) throw new FormaError(`'for' needs a list or range like 0..<4, got ${typename(seq)}`, pos);
      for (const item of seq) {
        const inner = new Env(env);
        inner.define(st[2], item, pos);
        this.runBlock(st[4], inner, collect);
      }
    } else if (kind === 'if') {
      const c = this.eval(st[2], env);
      if (typeof c !== 'boolean') throw new FormaError(`'if' needs true/false, got ${typename(c)}`, pos);
      if (c) this.runBlock(st[3], new Env(env), collect);
      else if (st[4] !== null) this.runBlock(st[4], new Env(env), collect);
    }
  }

  // ---- expressions ---------------------------------------------------------------------

  eval(e: Node, env: Env): Value {
    const k: string = e[0], pos: Pos = e[1];
    switch (k) {
      case 'num': return new Q(e[2], e[3]);
      case 'str': case 'bool': return e[2];
      case 'fstr': return (e[2] as Node[]).map((part) => show(this.eval(part, env))).join('');
      case 'name': {
        if (env.has(e[2])) return env.lookup(e[2]);
        throw new FormaError(`unknown name '${e[2]}'${suggest(e[2], env.names())}`, pos);
      }
      case 'enum': return new Enum(e[2]);
      case 'ternary': {
        const c = this.eval(e[2], env);
        if (typeof c !== 'boolean') throw new FormaError(`the condition before '?' must be true/false, got ${typename(c)}`, pos);
        return this.eval(c ? e[3] : e[4], env);
      }
      case 'index': {
        const obj = this.eval(e[2], env), idx = this.eval(e[3], env);
        if (typeof obj === 'string') {
          if (!isQ(idx) || idx.dim !== null || !isWhole(idx.v)) {
            throw new FormaError(`a text index must be a whole number like [0], got ${show(idx)}`, pos);
          }
          const chars = Array.from(obj);
          const i = idx.v;
          if (!(i >= 0 && i < chars.length)) {
            throw new FormaError(`index ${i} is outside the text (it has ${chars.length} characters, so use 0...${Math.max(0, chars.length - 1)})`, pos);
          }
          return chars[i];
        }
        if (!isList(obj)) throw new FormaError(`only lists and text can be indexed with [ ], got ${typename(obj)}`, pos);
        if (!isQ(idx) || idx.dim !== null || !isWhole(idx.v)) {
          throw new FormaError(`a list index must be a whole number like [0], got ${show(idx)}`, pos);
        }
        const i = idx.v;
        if (!(i >= 0 && i < obj.length)) {
          throw new FormaError(`index ${i} is outside the list (it has ${obj.length} items, so use 0...${obj.length - 1})`, pos);
        }
        return obj[i];
      }
      case 'list': return (e[2] as Node[]).map((x) => this.eval(x, env));
      case 'neg': {
        const v = this.eval(e[2], env);
        if (isQ(v)) return new Q(-v.v, v.dim);
        if (isList(v)) return v.map((x) => this.arith('*', x, new Q(-1), pos));
        throw new FormaError(`can't negate ${typename(v)}`, pos);
      }
      case 'not': {
        const v = this.eval(e[2], env);
        if (typeof v !== 'boolean') throw new FormaError(`'!' needs true/false, got ${typename(v)}`, pos);
        return !v;
      }
      case 'range': {
        const lo = this.eval(e[2], env), hi = this.eval(e[3], env);
        if (!isQ(lo) || !isQ(hi)) throw new FormaError('ranges need numbers or quantities, like 0..<4 or 2mm...10mm', pos);
        if (lo.dim !== hi.dim) {
          throw new FormaError(`range bounds must have the same units: ${typename(lo)} (${lo}) vs ${typename(hi)} (${hi})`, pos);
        }
        if (lo.dim === null && isWhole(lo.v) && isWhole(hi.v)) {
          const out: Q[] = [];
          const end = hi.v + (e[4] ? 1 : 0);
          for (let i = lo.v; i < end; i++) out.push(new Q(i));
          return out;
        }
        return new RangeValue(lo, hi, Boolean(e[4]));
      }
      case 'bin': {
        const op: string = e[2];
        if (op === '&&' || op === '||') {
          const a = this.eval(e[3], env);
          if (typeof a !== 'boolean') throw new FormaError(`'${op}' needs true/false, got ${typename(a)}`, pos);
          if ((op === '&&' && !a) || (op === '||' && a)) return a;
          const b = this.eval(e[4], env);
          if (typeof b !== 'boolean') throw new FormaError(`'${op}' needs true/false, got ${typename(b)}`, pos);
          return b;
        }
        const a = this.eval(e[3], env), b = this.eval(e[4], env);
        if (['<', '<=', '>', '>=', '==', '!='].includes(op)) return this.compare(op, a, b, pos);
        return this.arith(op, a, b, pos);
      }
      case 'member': return this.getMember(this.eval(e[2], env), e[3], pos);
      case 'closure': return new Closure(e[2], e[3], env, pos);
      case 'call': {
        const callee: Node = e[2], args: [string | null, Node, Pos][] = e[3], closure: Node | null = e[4];
        const argv: Arg[] = args.map(([lbl, x, p]) => [lbl, this.eval(x, env), p]);
        const clo = closure ? new Closure(closure[2], closure[3], env, closure[1]) : null;
        if (callee[0] === 'member') {
          const obj = this.eval(callee[2], env);
          return this.callMethod(obj, callee[3], argv, clo, callee[1]);
        }
        const fn = this.eval(callee, env);
        this.callEnv = env;
        return this.call(fn, argv, clo, pos);
      }
    }
    throw new FormaError(`internal: unknown node ${k}`, pos);
  }

  arith(op: string, a: Value, b: Value, pos: Pos): Value {
    if (isQ(a) && isQ(b)) return qArith(op, a, b, pos);
    if (isList(a) && isList(b) && (op === '+' || op === '-')) {
      if (a.length !== b.length) throw new FormaError(`can't ${op} lists of different lengths (${a.length} and ${b.length})`, pos);
      return a.map((x, i) => this.arith(op, x, b[i], pos));
    }
    if (isList(a) && isQ(b) && (op === '*' || op === '/')) return a.map((x) => this.arith(op, x, b, pos));
    if (isQ(a) && isList(b) && op === '*') return b.map((x) => this.arith(op, a, x, pos));
    if (op === '+' && (typeof a === 'string' || typeof b === 'string')) return show(a) + show(b);
    throw new FormaError(`can't use '${op}' with ${typename(a)} and ${typename(b)}`, pos);
  }

  compare(op: string, a: Value, b: Value, pos: Pos): boolean {
    if (isQ(a) && isQ(b)) {
      if (a.dim && b.dim && a.dim !== b.dim) {
        throw new FormaError(`can't compare ${typename(a)} (${a}) with ${typename(b)} (${b})`, pos);
      }
      const x = a.v, y = b.v;
      switch (op) {
        case '<': return x < y - 1e-9;
        case '<=': return x <= y + 1e-9;
        case '>': return x > y + 1e-9;
        case '>=': return x >= y - 1e-9;
        case '==': return Math.abs(x - y) <= 1e-9;
        default: return Math.abs(x - y) > 1e-9;
      }
    }
    if (op === '==' || op === '!=') {
      let eq: boolean;
      if (a instanceof Enum && b instanceof Enum) eq = a.name === b.name;
      else eq = pyEquals(a, b);
      return op === '==' ? eq : !eq;
    }
    throw new FormaError(`can't compare ${typename(a)} with ${typename(b)} using '${op}'`, pos);
  }

  getMember(obj: Value, name: string, pos: Pos): Value {
    if (obj instanceof Module) {
      if (obj.env.vars.has(name) && !name.startsWith(' ')) return obj.env.vars.get(name)!;
      throw new FormaError(`${typename(obj)} has nothing called '${name}'${suggest(name, obj.names())}. It has: ${obj.names().join(', ') || 'nothing'}`, pos);
    }
    if (obj instanceof Shape) {
      if (name === 'bbox') {
        let bb = bboxOf(obj.world());
        if (bb === null) throw new FormaError('this shape is empty, so it has no bounding box', pos);
        if (obj.is2d) bb = [[bb[0][0], bb[0][1], 0], [bb[1][0], bb[1][1], 0]];
        return new BBox(bb[0], bb[1]);
      }
      if (name === 'width' || name === 'depth' || name === 'height') {
        return this.getMember(this.getMember(obj, 'bbox', pos), name, pos);
      }
      if (name === 'area') {
        if (!obj.is2d) throw new FormaError('.area is for 2D shapes; 3D shapes have .volume', pos);
        return new Q(volume(obj.world()), 'area');
      }
      if (name === 'volume') {
        if (obj.is2d) throw new FormaError('a 2D shape has no volume; use .area', pos);
        return new Q(volume(obj.world()), 'vol');
      }
      if (SHAPE_METHODS.includes(name)) throw new FormaError(`'${name}' is a method — call it like .${name}(...)`, pos);
      const props = ['bbox', 'width', 'depth', 'height', 'area', 'volume'];
      throw new FormaError(`a shape has no property '${name}'${suggest(name, [...props, ...SHAPE_METHODS])}. Try: ${props.join(', ')}`, pos);
    }
    if (obj instanceof BBox) return obj.get(name, pos);
    if (isList(obj)) {
      if (name === 'count') return new Q(obj.length);
      if (name === 'first' || name === 'last') {
        if (!obj.length) throw new FormaError('the list is empty', pos);
        return name === 'first' ? obj[0] : obj[obj.length - 1];
      }
      if (name === 'x' || name === 'y' || name === 'z') {
        const i = 'xyz'.indexOf(name);
        if (i >= obj.length) throw new FormaError(`this list has ${obj.length} items, so it has no .${name}`, pos);
        return obj[i];
      }
    }
    if (obj instanceof StructInstance) {
      if (obj.fields.has(name)) return obj.fields.get(name)!;
      const mnames = ['with', ...obj.type.methods.keys()];
      if (mnames.includes(name)) throw new FormaError(`'${name}' is a method — call it like .${name}(...)`, pos);
      const fnames = [...obj.fields.keys()];
      throw new FormaError(`${obj.type.name} has no field '${name}'${suggest(name, [...fnames, ...mnames])}. Fields: ${fnames.join(', ') || 'none'}`, pos);
    }
    if (obj instanceof RandomValue) {
      if (name === 'seed') return new Q(obj.seed);
      const rm = ['next', 'int', 'bool', 'pick', 'list'];
      if (rm.includes(name)) throw new FormaError(`'${name}' is a method — call it like .${name}(...)`, pos);
      throw new FormaError(`a random generator has no property '${name}'${suggest(name, ['seed', ...rm])}`, pos);
    }
    if (typeof obj === 'string') {
      const chars = Array.from(obj);
      if (name === 'count') return new Q(chars.length);
      if (name === 'first' || name === 'last') {
        if (!chars.length) throw new FormaError('the text is empty', pos);
        return name === 'first' ? chars[0] : chars[chars.length - 1];
      }
      const sm = ['upper', 'lower', 'trim', 'split', 'replace', 'chars', 'contains', 'startsWith', 'endsWith'];
      if (sm.includes(name)) throw new FormaError(`'${name}' is a method — call it like .${name}(...)`, pos);
      throw new FormaError(`text has no property '${name}'${suggest(name, ['count', 'first', 'last', ...sm])}`, pos);
    }
    if (isQ(obj) && name in UNITS && UNITS[name][1] === obj.dim) return new Q(obj.v / UNITS[name][0]); // size.mm
    throw new FormaError(`${typename(obj)} has no property '${name}'`, pos);
  }

  // ---- calls ----------------------------------------------------------------------------

  call(fn: Value, argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (fn instanceof Builtin) return fn.fn(argv, clo, pos);
    if (fn instanceof FunctionValue) return this.callFunction(fn, argv, clo, pos);
    if (fn instanceof Closure) {
      if (clo !== null) throw new FormaError("a closure doesn't take a { } block", pos);
      const a = new Args('closure', argv, pos, fn.params, fn.params);
      const vals = fn.params.map((pname) => a.raw(pname));
      return this.closureValue(fn, vals);
    }
    if (fn instanceof Component) return this.callComponent(fn, argv, clo, pos);
    if (fn instanceof StructType) return this.constructStruct(fn, argv, clo, pos);
    throw new FormaError(`${typename(fn)} can't be called like a function`, pos);
  }

  private constructStruct(st: StructType, argv: Arg[], clo: Closure | null, pos: Pos): StructInstance {
    if (clo !== null) throw new FormaError(`struct '${st.name}' doesn't take a { } block`, pos);
    const names = st.fields.map((f) => f[0]);
    const a = new Args(st.name, argv, pos, names, names);
    const evalEnv = new Env(st.env);
    const values = new Map<string, Value>();
    for (const [fname, def] of st.fields) {
      let val: Value;
      if (a.has(fname)) val = a.raw(fname);
      else if (def !== null) val = this.eval(def, evalEnv);
      else throw new FormaError(`${st.name} needs '${fname}:'`, pos);
      values.set(fname, val);
      evalEnv.define(fname, val, pos);
    }
    return new StructInstance(st, values);
  }

  private bindParams(comp: Component, argv: Arg[], pos: Pos): Env {
    const names = comp.params.map((p) => p[0]);
    const a = new Args(comp.name, argv, pos, names, names);
    const env = new Env(comp.env);
    for (const [pname, def] of comp.params) {
      let val: Value;
      if (a.has(pname)) val = a.raw(pname);
      else if (def !== null) val = this.eval(def, env);
      else throw new FormaError(`${comp.name} needs '${pname}:'`, pos);
      env.define(pname, val, pos);
    }
    return env;
  }

  private callFunction(fn: FunctionValue, argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo !== null) throw new FormaError(`function '${fn.name}' doesn't take a { } block`, pos);
    const env = this.bindParams(fn, argv, pos);
    const body = fn.body;
    if (body.length === 1 && body[0][0] === 'expr') return this.eval(body[0][2], env); // implicit return, like Swift
    this.funcDepth++;
    try {
      this.runBlock(body, env, []);
    } catch (r) {
      if (r instanceof ReturnSignal) return r.value;
      throw r;
    } finally {
      this.funcDepth--;
    }
    throw new FormaError(`function '${fn.name}' ended without 'return'`, fn.pos);
  }

  private callComponent(comp: Component, argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const env = this.bindParams(comp, argv, pos);
    env.define('children', clo ? this.runClosure(clo) : [], pos);
    const shapes: Shape[] = [];
    this.runBlock(comp.body, env, shapes);
    if (!shapes.length) throw new FormaError(`component '${comp.name}' didn't create any shapes`, pos);
    this.logUnion(comp.name, pos, shapes.filter((s) => s.layer.exportable || s.layer.overlay));
    return combine(shapes, comp.name, pos);
  }

  private runClosure(clo: Closure, values: Value[] = []): Shape[] {
    const env = new Env(clo.env);
    if (values.length !== clo.params.length) {
      throw new FormaError(`this block expects ${clo.params.length} value(s) (${clo.params.join(', ') || 'none'}) but gets ${values.length}`, clo.pos);
    }
    clo.params.forEach((name, i) => env.define(name, values[i], clo.pos));
    const shapes: Shape[] = [];
    this.runBlock(clo.body, env, shapes);
    return shapes;
  }

  private closureValue(clo: Closure, values: Value[]): Value {
    const env = new Env(clo.env);
    if (values.length !== clo.params.length) {
      throw new FormaError(`this block expects ${clo.params.length} value(s) but gets ${values.length} — write it like { item in ... }`, clo.pos);
    }
    clo.params.forEach((name, i) => env.define(name, values[i], clo.pos));
    if (clo.body.length === 1 && clo.body[0][0] === 'expr') return this.eval(clo.body[0][2], env);
    this.funcDepth++;
    try {
      this.runBlock(clo.body, env, []);
    } catch (r) {
      if (r instanceof ReturnSignal) return r.value;
      throw r;
    } finally {
      this.funcDepth--;
    }
    throw new FormaError("this block has several lines, so it needs 'return'", clo.pos);
  }

  private children(name: string, argv: Arg[], clo: Closure | null, pos: Pos): Shape[] {
    const shapes: Shape[] = [];
    for (const [label, v, apos] of argv) {
      if (label !== null) throw new FormaError(`${name} doesn't take '${label}:' — put shapes inside { }`, apos);
      flattenShapes(v, shapes);
    }
    if (clo) shapes.push(...this.runClosure(clo));
    return shapes;
  }

  // ---- builtins: shapes -------------------------------------------------------------------

  private lenOf(v: Value, what: string, pos: Pos): number {
    if (!isQ(v) || v.dim === 'angle') throw new FormaError(`${what}: expected a length, got ${typename(v)}`, pos);
    return v.v;
  }

  private bSphere(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Sphere', argv, pos, ['r', 'd', 'segments'], ['r']);
    const r = a.radius();
    return new Shape(primSphere(r, segmentsFor(r, a.number('segments', null))));
  }

  private bBox(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Box', argv, pos, ['size', 'width', 'depth', 'height', 'center'], ['size']);
    let sx: number, sy: number, sz: number;
    if (a.has('size')) {
      const v = a.raw('size');
      if (isList(v)) {
        if (v.length !== 3) throw new FormaError('Box: size: needs 3 values [width, depth, height]', a.at('size'));
        [sx, sy, sz] = v.map((x) => this.lenOf(x, 'Box size', a.at('size')));
      } else {
        sx = sy = sz = a.length('size');
      }
    } else {
      sx = a.length('width'); sy = a.length('depth'); sz = a.length('height');
    }
    for (const s of [sx, sy, sz]) if (s <= 0) throw new FormaError('Box: all sizes must be greater than 0', pos);
    const z0 = a.flag('center') ? -sz / 2 : 0;
    return new Shape(primBox(sx, sy, sz, z0), undefined, undefined, null, false, { kind: 'box', sx, sy, sz, z0 });
  }

  private bCylinder(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Cylinder', argv, pos, ['r', 'd', 'h', 'segments', 'center'], ['r']);
    const r = a.radius();
    const h = a.positive('h', a.length('h'));
    const seg = segmentsFor(r, a.number('segments', null));
    const z0 = a.flag('center') ? -h / 2 : 0;
    return new Shape(primCone(r, r, h, seg, z0), undefined, undefined, null, false, { kind: 'cone', r1: r, r2: r, h, seg, z0 });
  }

  private bCone(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Cone', argv, pos, ['r1', 'd1', 'r2', 'd2', 'h', 'segments', 'center'], []);
    const r1 = a.radius('r1', 'd1');
    if (a.has('r2') && a.has('d2')) throw new FormaError('Cone: give either r2: or d2:, not both', pos);
    const r2 = a.has('r2') ? a.length('r2') : a.has('d2') ? a.length('d2') / 2 : 0;
    if (r2 < 0) throw new FormaError('Cone: the top size must not be negative', pos);
    const h = a.positive('h', a.length('h'));
    const seg = segmentsFor(Math.max(r1, r2), a.number('segments', null));
    const z0 = a.flag('center') ? -h / 2 : 0;
    return new Shape(primCone(r1, r2, h, seg, z0), undefined, undefined, null, false, { kind: 'cone', r1, r2, h, seg, z0 });
  }

  private bTorus(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Torus', argv, pos, ['r', 'd', 'tube', 'segments'], ['r']);
    const R = a.radius();
    const t = a.positive('tube', a.length('tube'));
    if (t >= R) throw new FormaError('Torus: tube: must be smaller than r:', pos);
    const seg = segmentsFor(R + t, a.number('segments', null));
    return new Shape(primTorus(R, t, seg, Math.max(8, segmentsFor(t))));
  }

  private bPolyhedron(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Polyhedron', argv, pos, ['points', 'faces'], ['points', 'faces']);
    const rawPts = a.raw('points');
    const ptsPos = a.at('points');
    if (!isList(rawPts)) throw new FormaError('Polyhedron: points: must be a list like [[0mm, 0mm, 0mm], ...]', ptsPos);
    const pts: Vec3[] = rawPts.map((p, i) => {
      if (!(isList(p) && p.length === 3 && p.every((c) => isQ(c) && (c.dim === null || c.dim === 'len')))) {
        throw new FormaError(`Polyhedron: point ${i} must be [x, y, z] with three lengths, got ${show(p)}`, ptsPos);
      }
      return [(p[0] as Q).v, (p[1] as Q).v, (p[2] as Q).v] as Vec3;
    });
    if (pts.length < 4) throw new FormaError('Polyhedron needs at least 4 points', ptsPos);
    const rawFaces = a.raw('faces');
    const facesPos = a.at('faces');
    if (!isList(rawFaces)) throw new FormaError('Polyhedron: faces: must be a list of index lists like [[0, 1, 2], ...]', facesPos);
    if (rawFaces.length < 4) throw new FormaError('Polyhedron needs at least 4 faces', facesPos);
    let polys: Poly[] = [];
    rawFaces.forEach((f, fi) => {
      if (!isList(f) || f.length < 3) {
        throw new FormaError(`Polyhedron: face ${fi} must be a list of at least 3 point indices`, facesPos);
      }
      const verts: Vec3[] = f.map((idxVal) => {
        if (!isQ(idxVal) || idxVal.dim !== null || !isWhole(idxVal.v)) {
          throw new FormaError(`Polyhedron: face ${fi} indices must be whole numbers, got ${show(idxVal)}`, facesPos);
        }
        const idx = idxVal.v;
        if (idx < 0 || idx >= pts.length) {
          throw new FormaError(`Polyhedron: face ${fi} index ${idx} is out of range (0..${pts.length - 1})`, facesPos);
        }
        return pts[idx];
      });
      const poly = makePoly(verts);
      if (poly) polys.push(poly);
    });
    if (!polys.length) throw new FormaError('Polyhedron has no valid faces', pos);
    const holes = openEdges(polys);
    if (holes === 0 && volume(polys) < -1e-9) {
      polys = polys.map((p) => p.flipped());
    } else if (holes > 0) {
      this.log.push({
        line: pos[0], kind: 'warning',
        text: `Polyhedron is not a closed mesh (${holes} open edges) — Difference/Union with it may give wrong results`,
      });
    }
    return new Shape(polys);
  }

  // ---- builtins: combining -----------------------------------------------------------------

  private bRandom(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo !== null) throw new FormaError("Random doesn't take a { } block", pos);
    const a = new Args('Random', argv, pos, ['seed'], ['seed']);
    const seed = a.number('seed', 0);
    return new RandomValue(seed);
  }

  private randomBounds(method: string, argv: Arg[], pos: Pos, defLo = new Q(0), defHi = new Q(1)): [Q, Q] {
    const a = new Args(method, argv, pos, ['in', 'min', 'max'], ['in']);
    if (a.has('in')) {
      if (a.has('min') || a.has('max')) throw new FormaError(`${method}: use either in: or min:/max:, not both`, pos);
      const r = a.raw('in');
      const rpos = a.at('in');
      if (r instanceof RangeValue) {
        if (r.lo.v > r.hi.v) throw new FormaError(`${method}: range min (${r.lo}) must not exceed max (${r.hi})`, rpos);
        return [r.lo, r.hi];
      }
      if (isList(r) && r.length >= 2 && isQ(r[0]) && isQ(r[r.length - 1])) {
        const lo = r[0] as Q, hi = r[r.length - 1] as Q;
        if (lo.dim !== hi.dim) throw new FormaError(`${method}: range bounds must have matching units`, rpos);
        return [lo, hi];
      }
      throw new FormaError(`${method}: in: expects a range like 2mm...10mm or 1...6`, rpos);
    }
    if (a.has('min') || a.has('max')) {
      const lo = a.raw('min', defLo), hi = a.raw('max', defHi);
      if (!isQ(lo) || !isQ(hi) || lo.dim !== hi.dim) {
        throw new FormaError(`${method}: min: and max: must be numbers or quantities with matching units`, pos);
      }
      if (lo.v > hi.v) throw new FormaError(`${method}: min (${lo}) must not exceed max (${hi})`, pos);
      return [lo, hi];
    }
    return [defLo, defHi];
  }

  private bSurface(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const a = new Args(
      'Surface', argv, pos,
      ['file', 'heights', 'width', 'depth', 'height', 'base', 'cols', 'rows', 'invert', 'center', 'maxRes'],
      ['file'],
    );
    const base = a.length('base', 1);
    if (base < 0) throw new FormaError('Surface: base: must not be negative', a.at('base'));
    const center = a.flag('center', true);
    const invert = a.flag('invert', false);

    // Mode 1: math closure Surface(width:, depth:, cols:, rows:, base:) { x, y in ... }
    if (clo !== null) {
      if (a.has('file') || a.has('heights')) {
        throw new FormaError("Surface: don't pass file/heights when using a { x, y in ... } block", pos);
      }
      const width = a.positive('width', a.length('width', 50));
      const depth = a.positive('depth', a.length('depth', width));
      const cols = Math.trunc(a.number('cols', 32));
      const rows = Math.trunc(a.number('rows', cols));
      if (cols < 2 || rows < 2) throw new FormaError('Surface: cols: and rows: must be at least 2', pos);
      if (cols > MAX_SURFACE_MESH_RES || rows > MAX_SURFACE_MESH_RES || cols * rows > MAX_SURFACE_MESH_CELLS) {
        throw new FormaError(`Surface: mesh grid ${cols}x${rows} exceeds the ${MAX_SURFACE_MESH_CELLS.toLocaleString('en')} sample limit (max ${MAX_SURFACE_MESH_RES} per side)`, pos);
      }
      const x0 = center ? -width / 2 : 0;
      const y0 = center ? -depth / 2 : 0;
      const vals = new Float64Array(cols * rows);
      let maxV = -Infinity;
      for (let r = 0; r < rows; r++) {
        const y = y0 + (r / (rows - 1)) * depth;
        for (let c = 0; c < cols; c++) {
          const x = x0 + (c / (cols - 1)) * width;
          const v = this.lenOf(this.closureValue(clo, [new Q(x, 'len'), new Q(y, 'len')]), 'Surface', clo.pos);
          vals[r * cols + c] = v;
          if (v > maxV) maxV = v;
        }
      }
      const polys = buildSurfaceMesh(cols, rows, (c, r) => {
        const v = vals[r * cols + c];
        return base + (invert ? maxV - v : v);
      }, width, depth, center);
      return new Shape(polys);
    }

    // Mode 2: inline 2D heights: [[...], ...]
    if (a.has('heights')) {
      if (a.has('file')) throw new FormaError('Surface: pass either a file or heights:, not both', pos);
      const raw = a.raw('heights');
      const hpos = a.at('heights');
      if (!isList(raw) || raw.length < 2) throw new FormaError('Surface: heights: needs a 2D list of at least 2x2 values', hpos);
      const rows = raw.length;
      if (!isList(raw[0]) || raw[0].length < 2) throw new FormaError('Surface: each row in heights: needs at least 2 values', hpos);
      const cols = raw[0].length;
      const vals = new Float64Array(cols * rows);
      let maxV = -Infinity;
      for (let r = 0; r < rows; r++) {
        const row = raw[r];
        if (!isList(row) || row.length !== cols) {
          throw new FormaError(`Surface: heights: row ${r} has different length than row 0 (${cols})`, hpos);
        }
        for (let c = 0; c < cols; c++) {
          const v = this.lenOf(row[c], 'Surface heights', hpos);
          vals[r * cols + c] = v;
          if (v > maxV) maxV = v;
        }
      }
      const width = a.positive('width', a.length('width', (cols - 1) * 1));
      const depth = a.positive('depth', a.length('depth', (rows - 1) * 1));
      const polys = buildSurfaceMesh(cols, rows, (c, r) => {
        const v = vals[r * cols + c];
        return base + (invert ? maxV - v : v);
      }, width, depth, center);
      return new Shape(polys);
    }

    // Mode 3: PNG or DAT/CSV file
    const rel = a.raw('file');
    if (typeof rel !== 'string') {
      throw new FormaError('Surface needs a PNG/DAT file path, heights: [[...]], or a { x, y in ... } block', pos);
    }
    const dir = (this.callEnv && this.callEnv.vars.has(' dir') ? this.callEnv.vars.get(' dir') : this.globals.vars.get(' dir')) as string;
    const full = join(dir, rel);
    if (!this.host.isFile(full)) throw new FormaError(`Surface: can't find '${rel}' (looked for ${full})`, a.at('file'));
    const rawMaxRes = Math.trunc(a.number('maxRes', 160));
    if (rawMaxRes > MAX_SURFACE_MESH_RES) {
      throw new FormaError(`Surface: maxRes: ${rawMaxRes} exceeds the ${MAX_SURFACE_MESH_RES} limit`, a.at('maxRes'));
    }
    const maxRes = Math.max(8, rawMaxRes);
    const ext = extname(full).toLowerCase();

    if (ext === '.png') {
      const grid = downsampleGrid(decodePngGray(this.host.readBytes(full), pos), maxRes);
      const width = a.positive('width', a.length('width', grid.width));
      const depth = a.positive('depth', a.length('depth', width * (grid.height / grid.width)));
      const height = a.positive('height', a.length('height', 5));
      const polys = buildSurfaceMesh(grid.width, grid.height, (c, r) => {
        // Flip Y so row 0 (top of PNG) maps to +Y
        const lum = grid.data[(grid.height - 1 - r) * grid.width + c];
        return base + (invert ? 1 - lum : lum) * height;
      }, width, depth, center);
      return new Shape(polys);
    }

    const grid = downsampleGrid(parseHeightText(readText(this.host, full), pos), maxRes);
    const width = a.positive('width', a.length('width', grid.width));
    const depth = a.positive('depth', a.length('depth', grid.height));
    let minV = Infinity, maxV = -Infinity;
    for (let i = 0; i < grid.data.length; i++) {
      if (grid.data[i] < minV) minV = grid.data[i];
      if (grid.data[i] > maxV) maxV = grid.data[i];
    }
    const hasHeight = a.has('height');
    const targetH = hasHeight ? a.positive('height', a.length('height')) : 0;
    const span = maxV - minV;
    const polys = buildSurfaceMesh(grid.width, grid.height, (c, r) => {
      const rawV = grid.data[(grid.height - 1 - r) * grid.width + c];
      const norm = span > 1e-12 ? (rawV - minV) / span : 0;
      const h = hasHeight ? (invert ? 1 - norm : norm) * targetH : (invert ? maxV - rawV : rawV);
      return base + h;
    }, width, depth, center);
    return new Shape(polys);
  }

  private bUnion(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const shapes = this.children('Union', argv, clo, pos);
    const active = shapes.filter((s) => s.layer.exportable || s.layer.overlay);
    if (!active.length) return new Shape([]);
    const is2d = checkSameKind(active, 'Union', pos);
    this.logUnion('Union', pos, active);
    const hasCustomExport = active.some((s) => s.layer.exportable && s.layer.name !== 'default');
    if (hasCustomExport) {
      for (const s of active) {
        if (s.layer.exportable && s.layer.name === 'default') this.recordExportLayer(BUILTIN_LAYERS.default, s);
      }
      // Mark combined result with a sentinel so top-level run() doesn't re-record the merged union as 'default'
      return new Shape(csgUnion(active.map((s) => s.world())), undefined, undefined, null, is2d, null,
        new LayerValue('__merged__', null, 1, true, false, true));
    }
    return new Shape(csgUnion(active.map((s) => s.world())), undefined, undefined, null, is2d);
  }

  private logUnion(what: string, pos: Pos, children: Shape[]): void {
    if (!this.inspectLog || children.length < 2) return;
    if (this.inspectLog.unions.length < INSPECT_LOG_LIMIT) this.inspectLog.unions.push({ what, pos, children });
    else this.inspectLog.skipped++;
  }

  private bDifference(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const shapes = this.children('Difference', argv, clo, pos).filter((s) => s.layer.exportable || s.layer.overlay);
    if (!shapes.length) throw new FormaError('Difference needs at least one shape', pos);
    const is2d = checkSameKind(shapes, 'Difference', pos);
    const base = shapes[0].world();
    if (shapes.length === 1) return new Shape(base, undefined, undefined, null, is2d);
    if (this.inspectLog && this.inspectLog.diffs.length < INSPECT_LOG_LIMIT) {
      this.inspectLog.diffs.push({ pos, base: shapes[0], cutters: shapes.slice(1), is2d });
    }
    const cutters = shapes.slice(1).map((s) => (is2d ? stretchZ(s.world()) : s.world()));
    return new Shape(csgSubtractMany(base, cutters), undefined, undefined, null, is2d);
  }

  private bIntersection(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const shapes = this.children('Intersection', argv, clo, pos).filter((s) => s.layer.exportable || s.layer.overlay);
    if (!shapes.length) throw new FormaError('Intersection needs at least one shape', pos);
    const is2d = checkSameKind(shapes, 'Intersection', pos);
    const sets = shapes.map((s, i) => (is2d && i > 0 ? stretchZ(s.world()) : s.world()));
    return new Shape(csgIntersectMany(sets), undefined, undefined, null, is2d);
  }

  private bLayer(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const a = new Args('Layer', argv, pos, ['name', 'color', 'opacity', 'export', 'overlay', 'visible'], ['name']);
    let layer: LayerValue;
    const rawName = a.raw('name');
    const namePos = a.at('name');
    if (rawName instanceof LayerValue) {
      layer = rawName;
    } else if (rawName instanceof Enum) {
      layer = this.resolveLayerTarget(rawName, namePos);
    } else if (typeof rawName === 'string') {
      const name = rawName.trim();
      if (!name) throw new FormaError('Layer: name must not be empty', namePos);
      const color = a.has('color') ? this.resolveColorArg(a.raw('color'), a.at('color')) : null;
      const opacity = a.number('opacity', 1);
      if (!(opacity >= 0 && opacity <= 1)) throw new FormaError('Layer: opacity must be between 0 and 1', a.at('opacity'));
      const overlay = a.flag('overlay', false);
      const exportable = a.has('export') ? a.flag('export', true) : !overlay;
      const visible = a.flag('visible', true);
      layer = new LayerValue(name, color, opacity, exportable, overlay, visible);
    } else {
      throw new FormaError('Layer needs a name in quotes, like Layer("Lid", color: .blue)', namePos);
    }
    if (clo !== null) {
      const shapes = this.runClosure(clo);
      return shapes.map((s) => this.applyLayerToShape(s, layer));
    }
    return layer;
  }

  private bHelix(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo !== null) throw new FormaError("Helix doesn't take a { } block", pos);
    const a = new Args('Helix', argv, pos, ['r', 'd', 'pitch', 'turns', 'height', 'segments', 'leftHand']);
    const r = a.radius();
    if (r <= 0) throw new FormaError('Helix: radius must be greater than 0', pos);
    let pitch = a.has('pitch') ? a.length('pitch') : null;
    let turns = a.has('turns') ? a.number('turns') : null;
    const height = a.has('height') ? a.length('height') : null;
    if (pitch !== null && pitch <= 0) throw new FormaError('Helix: pitch: must be greater than 0', a.at('pitch'));
    if (turns !== null && turns <= 0) throw new FormaError('Helix: turns: must be greater than 0', a.at('turns'));
    if (height !== null && height <= 0) throw new FormaError('Helix: height: must be greater than 0', a.at('height'));
    if (pitch !== null && turns !== null) {
      // use both
    } else if (height !== null && turns !== null) {
      pitch = height / turns;
    } else if (height !== null && pitch !== null) {
      turns = height / pitch;
    } else if (pitch !== null) {
      turns = 1;
    } else if (height !== null) {
      turns = 1;
      pitch = height;
    } else {
      throw new FormaError('Helix needs pitch: and/or height: (for example Helix(r: 12mm, pitch: 5mm, turns: 4))', pos);
    }
    const segPerTurn = a.has('segments') ? Math.max(6, Math.round(a.number('segments'))) : segmentsFor(r);
    const totalSteps = Math.max(4, Math.round(segPerTurn * turns!));
    const dir = a.flag('leftHand', false) ? -1 : 1;
    const totalH = pitch! * turns!;
    const pts: Value[] = [];
    for (let i = 0; i <= totalSteps; i++) {
      const frac = i / totalSteps;
      const ang = dir * 2 * Math.PI * turns! * frac;
      pts.push([new Q(r * Math.cos(ang), 'len'), new Q(r * Math.sin(ang), 'len'), new Q(totalH * frac, 'len')]);
    }
    return pts;
  }

  private parseCurvePoints(raw: Value, name: string, pos: Pos): { pts: number[][]; dims: 2 | 3 } {
    if (!isList(raw) || raw.length < 2) {
      throw new FormaError(`${name}: points: needs a list of at least 2 points`, pos);
    }
    const first = raw[0];
    if (!isList(first) || (first.length !== 2 && first.length !== 3)) {
      throw new FormaError(`${name}: points must be [x, y] or [x, y, z]`, pos);
    }
    const dims = first.length as 2 | 3;
    const pts: number[][] = [];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      if (!isList(p) || p.length !== dims) {
        throw new FormaError(`${name}: point ${i} must have ${dims} coordinates`, pos);
      }
      const coords: number[] = [];
      for (let c = 0; c < dims; c++) {
        const v = p[c];
        if (!isQ(v) || (v.dim !== 'len' && v.dim !== null)) {
          throw new FormaError(`${name}: point ${i} coordinate must be a length, got ${typename(v)}`, pos);
        }
        coords.push(v.v);
      }
      pts.push(coords);
    }
    return { pts, dims };
  }

  private bBezier(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo !== null) throw new FormaError("Bezier doesn't take a { } block", pos);
    const a = new Args('Bezier', argv, pos, ['points', 'segments'], ['points', 'segments']);
    const { pts, dims } = this.parseCurvePoints(a.raw('points'), 'Bezier', a.at('points'));
    const segs = a.has('segments') ? Math.max(2, Math.round(a.number('segments'))) : 24;
    const out: Value[] = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      let cur = pts;
      while (cur.length > 1) {
        const next: number[][] = [];
        for (let i = 0; i < cur.length - 1; i++) {
          const p: number[] = [];
          for (let c = 0; c < dims; c++) p.push(cur[i][c] * (1 - t) + cur[i + 1][c] * t);
          next.push(p);
        }
        cur = next;
      }
      out.push(cur[0].map((v) => new Q(v, 'len')));
    }
    return out;
  }

  private bSpline(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo !== null) throw new FormaError("Spline doesn't take a { } block", pos);
    const a = new Args('Spline', argv, pos, ['points', 'segments', 'closed'], ['points', 'segments']);
    const { pts, dims } = this.parseCurvePoints(a.raw('points'), 'Spline', a.at('points'));
    const closed = a.flag('closed', false);
    const sub = a.has('segments') ? Math.max(2, Math.round(a.number('segments'))) : 8;
    const m = pts.length;
    if (closed && m < 3) throw new FormaError('Spline(closed: true) needs at least 3 points', pos);
    const cr = (p0: number, p1: number, p2: number, p3: number, t: number) => {
      const t2 = t * t, t3 = t2 * t;
      return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    };
    const out: Value[] = [];
    const spans = closed ? m : m - 1;
    for (let s = 0; s < spans; s++) {
      const p0 = closed ? pts[(s - 1 + m) % m] : pts[Math.max(0, s - 1)];
      const p1 = pts[s];
      const p2 = pts[(s + 1) % m];
      const p3 = closed ? pts[(s + 2) % m] : pts[Math.min(m - 1, s + 2)];
      const steps = !closed && s === spans - 1 ? sub + 1 : sub;
      for (let k = 0; k < steps; k++) {
        const t = k / sub;
        const coord: Value[] = [];
        for (let c = 0; c < dims; c++) coord.push(new Q(cr(p0[c], p1[c], p2[c], p3[c], t), 'len'));
        out.push(coord);
      }
    }
    return out;
  }

  private bLoft(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (clo === null) throw new FormaError('Loft needs a { } block with 2 or more 2D profiles', pos);
    const a = new Args('Loft', argv, pos, ['height', 'smooth', 'segments']);
    const smooth = a.flag('smooth', false);
    const segments = a.number('segments', null);
    const height = a.has('height') ? a.length('height') : null;
    if (height !== null && height <= 0) throw new FormaError('Loft: height: must be greater than 0', a.at('height'));
    const shapes = this.children('Loft', [], clo, pos);
    if (shapes.length < 2) throw new FormaError('Loft needs at least 2 2D profiles inside { }', pos);
    for (const s of shapes) {
      if (!s.is2d) throw new FormaError('Loft profiles must be 2D shapes (like Circle, Rect, or Polygon)', pos);
    }
    const allZeroZ = shapes.every((s) => Math.abs(s.pos[2]) < 1e-6);
    const profiles = shapes.map((s, idx) => {
      const z = height !== null && allZeroZ ? (height * idx) / (shapes.length - 1) : s.pos[2];
      const polys2d = s.derive({ pos: [s.pos[0], s.pos[1], 0] }).world();
      return { polys2d, z };
    });
    const polys = loft3d(profiles, smooth, segments, pos);
    return new Shape(polys, undefined, undefined, shapes[0].color ?? null);
  }

  private bHull(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const shapes = this.children('Hull', argv, clo, pos);
    if (!shapes.length) throw new FormaError('Hull needs at least one shape inside { }', pos);
    const is2d = checkSameKind(shapes, 'Hull', pos);
    const pts: Vec3[] = [];
    for (const sh of shapes) for (const p of sh.world()) for (const v of p.v) pts.push(v);
    if (is2d) {
      const outline = convexHull2d(pts.map(([x, y]) => [x, y] as Vec2));
      if (outline.length < 3) throw new FormaError('Hull: the shapes have no area', pos);
      return new Shape(prism2d(outline, 'Hull', pos), undefined, undefined, null, true);
    }
    let mPolys = manifoldHull3d(pts);
    // Manifold's hull can contain zero-area slivers that are dropped on conversion; repair the T-junctions they leave
    if (mPolys !== null && openEdges(mPolys) > 0) mPolys = fixTJunctions(mPolys);
    if (mPolys !== null) return new Shape(mPolys);
    const tris = convexHull3d(pts);
    if (tris === null) throw new FormaError('Hull: the shapes are flat — a 3D hull needs some thickness', pos);
    return new Shape(tris.map((t) => makePoly(t)).filter((p): p is Poly => p !== null));
  }

  private bMinkowski(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    const shapes = this.children('Minkowski', argv, clo, pos);
    if (!shapes.length) throw new FormaError('Minkowski needs at least one shape inside { }', pos);
    const is2d = checkSameKind(shapes, 'Minkowski', pos);
    if (shapes.length === 1) return shapes[0];
    const polys = manifoldMinkowski(shapes.map((s) => s.world()), is2d);
    if (polys === null) throw new FormaError('Minkowski requires closed (manifold) shapes', pos);
    return new Shape(polys, undefined, undefined, null, is2d);
  }

  private bForEach(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (argv.length !== 1 || argv[0][0] !== null || !isList(argv[0][1])) {
      throw new FormaError('ForEach needs one list, like ForEach([1, 2, 3]) { x in ... }', pos);
    }
    if (clo === null) throw new FormaError('ForEach needs a block: ForEach(list) { item in ... }', pos);
    const out: Shape[] = [];
    for (const item of argv[0][1] as Value[]) out.push(...this.runClosure(clo, [item]));
    return out;
  }

  // ---- builtins: helpers -----------------------------------------------------------------

  private bAssert(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (!argv.length || typeof argv[0][1] !== 'boolean') {
      throw new FormaError('assert needs a true/false check, like assert(part.height <= 200mm, "too tall")', pos);
    }
    if (!argv[0][1]) throw new FormaError('assertion failed: ' + (argv.length > 1 ? show(argv[1][1]) : 'check failed'), pos);
    return null;
  }

  private bPrint(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    this.log.push({ line: pos[0], text: argv.map(([, v]) => show(v)).join(' ') });
    return null;
  }

  private nums(name: string, argv: Arg[], pos: Pos): [Q[], Dim] {
    let vals: Value[] = argv.map(([, v]) => v);
    if (vals.length === 1 && isList(vals[0])) vals = vals[0] as Value[];
    if (!vals.length || !vals.every(isQ)) throw new FormaError(`${name} needs numbers`, pos);
    const dims = new Set((vals as Q[]).map((v) => v.dim).filter((d) => d !== null));
    if (dims.size > 1) throw new FormaError(`${name}: mixed lengths and angles`, pos);
    return [vals as Q[], dims.size ? [...dims][0] : null];
  }

  private bMin(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const [vals, dim] = this.nums('min', argv, pos);
    return new Q(Math.min(...vals.map((v) => v.v)), dim);
  }

  private bMax(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const [vals, dim] = this.nums('max', argv, pos);
    return new Q(Math.max(...vals.map((v) => v.v)), dim);
  }

  private bAbs(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const [vals, dim] = this.nums('abs', argv, pos);
    return new Q(Math.abs(vals[0].v), dim);
  }

  private trig(fn: (x: number) => number, name: string, argv: Arg[], pos: Pos): Value {
    const v = this.one(name, argv, pos, '30deg');
    if (v.dim !== 'angle') throw new FormaError(`${name} needs an angle — add deg or rad, like ${name}(30deg)`, pos);
    return new Q(fn(radians(v.v)));
  }

  private bSin(argv: Arg[], _c: Closure | null, pos: Pos) { return this.trig(Math.sin, 'sin', argv, pos); }
  private bCos(argv: Arg[], _c: Closure | null, pos: Pos) { return this.trig(Math.cos, 'cos', argv, pos); }
  private bTan(argv: Arg[], _c: Closure | null, pos: Pos) { return this.trig(Math.tan, 'tan', argv, pos); }

  // ---- 2D and extrusion --------------------------------------------------------------------

  private axisOf(v: Value, pos: Pos): Vec3 {
    if (v instanceof Enum && ['x', 'y', 'z'].includes(v.name)) {
      return [0, 1, 2].map((i) => ('xyz'.indexOf(v.name) === i ? 1 : 0)) as Vec3;
    }
    if (isList(v) && v.length === 3 && v.every((c) => isQ(c) && c.dim !== 'angle')) {
      const axis = (v as Q[]).map((c) => c.v) as Vec3;
      if (axis.every((c) => Math.abs(c) < 1e-12)) throw new FormaError('the axis [0, 0, 0] has no direction', pos);
      return axis;
    }
    throw new FormaError('an axis is .x, .y, .z or a direction like [1, 1, 0]', pos);
  }

  private points2d(v: Value, what: string, pos: Pos): Vec2[] {
    if (!isList(v)) throw new FormaError(`${what}: points: must be a list like [[0mm, 0mm], [10mm, 0mm], [0mm, 10mm]]`, pos);
    return v.map((p, i) => {
      if (!(isList(p) && p.length === 2 && p.every((c) => isQ(c) && (c.dim === null || c.dim === 'len')))) {
        throw new FormaError(`${what}: point ${i} must be [x, y] with two lengths, got ${show(p)}`, pos);
      }
      return [(p[0] as Q).v, (p[1] as Q).v] as Vec2;
    });
  }

  private regular(n: number, r: number): Vec2[] {
    const pts: Vec2[] = [];
    for (let i = 0; i < n; i++) pts.push([r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
    return pts;
  }

  private bCircle(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Circle', argv, pos, ['r', 'd', 'segments'], ['r']);
    const r = a.radius();
    const n = segmentsFor(r, a.number('segments', null));
    return new Shape(prism2d(this.regular(n, r), 'Circle', pos), undefined, undefined, null, true);
  }

  private bRect(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Rect', argv, pos, ['size', 'width', 'height'], ['size']);
    let w: number, h: number;
    if (a.has('size')) {
      const v = a.raw('size');
      if (isList(v)) {
        if (v.length !== 2) throw new FormaError('Rect: size: needs 2 values [width, height]', a.at('size'));
        [w, h] = v.map((x) => this.lenOf(x, 'Rect size', a.at('size')));
      } else {
        w = h = a.length('size');
      }
    } else {
      w = a.length('width'); h = a.length('height');
    }
    if (w <= 0 || h <= 0) throw new FormaError('Rect: sizes must be greater than 0', pos);
    const pts: Vec2[] = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
    return new Shape(prism2d(pts, 'Rect', pos), undefined, undefined, null, true);
  }

  private bPolygon(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Polygon', argv, pos, ['points', 'sides', 'r', 'd'], ['points']);
    let pts: Vec2[];
    if (a.has('points')) {
      if (a.has('sides') || a.has('r') || a.has('d')) throw new FormaError('Polygon: use either points: or sides: with r:/d:', pos);
      pts = this.points2d(a.raw('points'), 'Polygon', a.at('points'));
    } else {
      const n = a.number('sides');
      if (!isWhole(n) || n < 3) throw new FormaError('Polygon: sides: must be a whole number, 3 or more', a.at('sides'));
      pts = this.regular(n, a.radius());
    }
    return new Shape(prism2d(pts, 'Polygon', pos), undefined, undefined, null, true);
  }

  private parseEnumOption<T extends string>(v: Value, allowed: readonly T[], what: string, pos: Pos): T {
    if (!(v instanceof Enum) || !allowed.includes(v.name as T)) {
      const hint = v instanceof Enum ? suggest(v.name, [...allowed]) : '';
      throw new FormaError(`${what} must be ${allowed.map((x) => '.' + x).join(', ')}${hint}`, pos);
    }
    return v.name as T;
  }

  private bFont(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Font', argv, pos, ['file', 'size', 'weight', 'spacing', 'lineHeight', 'align', 'valign'], ['file']);
    let base = new FontValue();
    let file = base.file;
    let ttf: TtfFont | null = base.ttf;
    if (a.has('file')) {
      const f = a.raw('file');
      const fpos = a.at('file');
      if (f instanceof FontValue) {
        base = f;
        file = f.file;
        ttf = f.ttf;
      } else if (typeof f === 'string') {
        const env = this.callEnv;
        const dir = env ? (env.lookup(' dir') as string) : this.host.cwd();
        const full = join(dir, f);
        if (!this.host.isFile(full)) throw new FormaError(`Font: can't find '${f}' (looked for ${full})`, fpos);
        try {
          ttf = parseTtfBytes(this.host.readBytes(full));
        } catch (e: any) {
          throw new FormaError(`Font: can't read '${basename(f)}': ${e?.message ?? e}`, fpos);
        }
        file = basename(f);
      } else {
        throw new FormaError('Font: expected a .ttf file path in quotes or another Font', fpos);
      }
    }
    const size = a.has('size') ? a.positive('size', a.length('size')) : base.size;
    const weight = a.has('weight')
      ? this.parseEnumOption(a.raw('weight'), ['regular', 'bold'] as const, 'Font: weight:', a.at('weight'))
      : base.weight;
    const spacing = a.has('spacing') ? a.positive('spacing', a.number('spacing')) : base.spacing;
    const lineHeight = a.has('lineHeight') ? a.positive('lineHeight', a.number('lineHeight')) : base.lineHeight;
    const align = a.has('align')
      ? this.parseEnumOption(a.raw('align'), ['left', 'center', 'right'] as const, 'Font: align:', a.at('align'))
      : base.align;
    const valign = a.has('valign')
      ? this.parseEnumOption(a.raw('valign'), ['baseline', 'bottom', 'center', 'top'] as const, 'Font: valign:', a.at('valign'))
      : base.valign;
    return new FontValue(file, size, weight, spacing, lineHeight, align, valign, ttf);
  }

  private renderText(textVal: Value, textPos: Pos, fontVal: FontValue, size: number,
                     align: 'left' | 'center' | 'right', valign: 'baseline' | 'bottom' | 'center' | 'top',
                     segOverride: number | null, pos: Pos): Shape {
    if (typeof textVal !== 'string') {
      throw new FormaError(`Text needs text in quotes, like Text("Forma"), got ${typename(textVal)}`, textPos);
    }
    if (!textVal.trim()) throw new FormaError('Text: text must not be empty', textPos);
    const ttf = fontVal.ttf ?? getBundledFont(fontVal.weight);
    if (!ttf) throw new FormaError('Text: default Roboto font could not be loaded', pos);
    const defaultSteps = { draft: 4, normal: 6, fine: 10 }[quality.name];
    const curveSteps = segOverride !== null ? Math.max(2, Math.trunc(segOverride)) : defaultSteps;
    const contours = layoutText(ttf, textVal, {
      size,
      spacing: fontVal.spacing,
      lineHeight: fontVal.lineHeight,
      align,
      valign,
      curveSteps,
    });
    if (!contours.length) throw new FormaError(`Text: no printable glyphs found for "${textVal}"`, pos);
    const polys = manifoldContoursToPrism(contours, 'NonZero');
    if (!polys || !polys.length) throw new FormaError(`Text: failed to build 2D geometry for "${textVal}"`, pos);
    return new Shape(polys, undefined, undefined, null, true);
  }

  private bText(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Text', argv, pos, ['text', 'size', 'font', 'align', 'valign', 'segments'], ['text']);
    const textVal = a.raw('text');
    const textPos = a.at('text');
    let font = new FontValue();
    if (a.has('font')) {
      const fv = a.raw('font');
      if (!(fv instanceof FontValue)) {
        throw new FormaError(`Text: font: must be a Font (like Font(size: 12mm, weight: .bold)), got ${typename(fv)}`, a.at('font'));
      }
      font = fv;
    }
    const size = a.has('size') ? a.positive('size', a.length('size')) : font.size;
    const align = a.has('align')
      ? this.parseEnumOption(a.raw('align'), ['left', 'center', 'right'] as const, 'Text: align:', a.at('align'))
      : font.align;
    const valign = a.has('valign')
      ? this.parseEnumOption(a.raw('valign'), ['baseline', 'bottom', 'center', 'top'] as const, 'Text: valign:', a.at('valign'))
      : font.valign;
    const seg = a.number('segments', null);
    return this.renderText(textVal, textPos, font, size, align, valign, seg, pos);
  }

  private doExtrude(shape: Shape, argv: Arg[], pos: Pos): Shape {
    const a = new Args('extrude', argv, pos, ['height', 'twist', 'scale', 'slices', 'center'], ['height']);
    const h = a.positive('height', a.length('height'));
    const twist = radians(a.angle('twist', 0));
    const sc = a.raw('scale', null);
    let sx: number, sy: number;
    if (sc === null) sx = sy = 1;
    else if (isQ(sc) && sc.dim === null) sx = sy = sc.v;
    else if (isList(sc) && sc.length === 2 && sc.every((c) => isQ(c) && c.dim === null)) [sx, sy] = (sc as Q[]).map((c) => c.v);
    else throw new FormaError('extrude: scale: must be a plain number like 0.5 or [x, y]', a.at('scale'));
    if (sx < 0 || sy < 0) throw new FormaError('extrude: scale: must not be negative', a.at('scale'));
    const z0 = a.flag('center') ? -h / 2 : 0;
    const polys = shape.world();
    if (twist === 0 && sx === 1 && sy === 1) {
      const extruded = polys.map((p) => makePoly(p.v.map(([x, y, z]) => [x, y, z * h + z0] as Vec3), p.c))
        .filter((p): p is Poly => p !== null);
      return new Shape(extruded, undefined, undefined, null, false, { kind: 'extrude', profilePolys: polys, h, z0 });
    }
    const step = { draft: 10, normal: 5, fine: 2 }[quality.name];
    const ns = a.number('slices', null);
    const n = ns !== null ? Math.trunc(ns) : Math.max(1, Math.ceil(Math.abs(degrees(twist)) / step));
    if (n < 1) throw new FormaError('extrude: slices: must be 1 or more', pos);
    const out: Poly[] = [];
    for (const p of sliceZ(polys, n)) {
      for (const tri of fan(p.v)) {
        const m = tri.map(([x, y, t]) => {
          const X = x * (1 + (sx - 1) * t), Y = y * (1 + (sy - 1) * t);
          const c = Math.cos(twist * t), s = Math.sin(twist * t);
          return [X * c - Y * s, X * s + Y * c, t * h + z0] as Vec3;
        });
        const q = makePoly(m, p.c);
        if (q) out.push(q);
      }
    }
    return new Shape(out);
  }

  private doRevolve(shape: Shape, argv: Arg[], pos: Pos): Shape {
    const a = new Args('revolve', argv, pos, ['angle', 'segments'], ['angle']);
    const ang = a.angle('angle', 360);
    if (!(ang > 0 && ang <= 360)) throw new FormaError('revolve: angle: must be between 0deg and 360deg', pos);
    let polys = shape.world();
    let minX = Infinity, maxX = -Infinity;
    for (const p of polys) for (const v of p.v) { minX = Math.min(minX, v[0]); maxX = Math.max(maxX, v[0]); }
    if (minX < -1e-6) {
      throw new FormaError(`revolve: the profile must be on the right side of the axis (x ≥ 0), but it reaches x = ${new Q(minX, 'len')}. Move it with .at(x: ...)`, pos);
    }
    const full = ang > 360 - 1e-9;
    const ns = a.number('segments', null);
    const n = ns !== null ? Math.trunc(ns) : Math.max(3, Math.ceil((segmentsFor(maxX) * ang) / 360));
    if (full) { // the start and end caps would touch each other, so they are dropped
      polys = polys.filter((p) => !(p.v.every((v) => v[2] < 1e-6) || p.v.every((v) => v[2] > 1 - 1e-6)));
    }
    const A = radians(ang);
    const out: Poly[] = [];
    for (const p of sliceZ(polys, n)) {
      for (const tri of fan(p.v)) {
        const m = tri.slice().reverse().map(([x, y, t]) => {
          const th = full && t > 1 - 1e-9 ? 0 : A * t;
          return [x * Math.cos(th), x * Math.sin(th), y] as Vec3;
        });
        const q = makePoly(m, p.c);
        if (q) out.push(q);
      }
    }
    return new Shape(out);
  }

  private flatChildren(name: string, clo: Closure | null, pos: Pos): Shape {
    if (clo === null) throw new FormaError(`${name} needs 2D shapes inside { }`, pos);
    const shapes = this.runClosure(clo);
    if (!shapes.length) throw new FormaError(`${name} { } is empty`, pos);
    if (!shapes.every((s) => s.is2d)) throw new FormaError(`${name} { } takes 2D shapes (Circle, Rect, Polygon)`, pos);
    return combine(shapes, name, pos);
  }

  private solidChildren(name: string, clo: Closure | null, pos: Pos): Shape {
    if (clo === null) throw new FormaError(`${name} needs 3D shapes inside { }`, pos);
    const shapes = this.runClosure(clo);
    if (!shapes.length) throw new FormaError(`${name} { } is empty`, pos);
    if (shapes.some((s) => s.is2d)) throw new FormaError(`${name} { } takes 3D shapes (Box, Sphere, Cylinder, ...)`, pos);
    return combine(shapes, name, pos);
  }

  private doOffset(shape: Shape, argv: Arg[], pos: Pos): Shape {
    const a = new Args('offset', argv, pos, ['r', 'delta', 'join', 'miterLimit', 'segments'], ['r']);
    if (a.has('r') && a.has('delta')) throw new FormaError('offset: give either r: or delta:, not both', pos);
    if (!a.has('r') && !a.has('delta')) {
      throw new FormaError("offset needs 'r:' (rounded) or 'delta:' (sharp), like .offset(r: 2mm)", pos);
    }
    const isRoundDefault = a.has('r');
    const amount = isRoundDefault ? a.length('r') : a.length('delta');
    const joinVal = a.raw('join', new Enum(isRoundDefault ? 'round' : 'miter'));
    if (!(joinVal instanceof Enum) || !['round', 'miter', 'square'].includes(joinVal.name)) {
      throw new FormaError('offset: join: must be .round, .miter or .square', a.has('join') ? a.at('join') : pos);
    }
    const miterLimit = a.number('miterLimit', 2);
    if (miterLimit < 2) throw new FormaError('offset: miterLimit: must be at least 2', a.at('miterLimit'));
    const seg = segmentsFor(Math.max(Math.abs(amount), 1), a.number('segments', null));
    const polys = manifoldOffset2d(shape.world(), amount, joinVal.name as 'round' | 'miter' | 'square', miterLimit, seg);
    if (polys === null) throw new FormaError('offset failed — check that the 2D shape is valid', pos);
    return new Shape(polys, undefined, undefined, null, true);
  }

  private parseEdges(v: Value, kind: BevelKind, pos: Pos): EdgeSelector[] {
    const allowed = EDGE_SELECTORS as readonly string[];
    const one = (item: Value): EdgeSelector => {
      if (!(item instanceof Enum) || !allowed.includes(item.name)) {
        const hint = item instanceof Enum ? suggest(item.name, [...allowed]) : '';
        throw new FormaError(`${kind}: edges: expects one of ${allowed.map((e) => '.' + e).join(', ')} (or a list like [.top, .vertical])${hint}`, pos);
      }
      return item.name as EdgeSelector;
    };
    if (isList(v)) {
      if (!v.length) throw new FormaError(`${kind}: edges: list must not be empty`, pos);
      return v.map(one);
    }
    return [one(v)];
  }

  private doBevel(shape: Shape, kind: BevelKind, argv: Arg[], pos: Pos): Shape {
    const isFillet = kind === 'fillet';
    const allowed = isFillet ? ['r', 'edges', 'segments'] : ['size', 'edges'];
    const positional = isFillet ? ['r'] : ['size'];
    const a = new Args('.' + kind, argv, pos, allowed, positional);
    const size = isFillet ? a.positive('r', a.length('r')) : a.positive('size', a.length('size'));
    const seg = isFillet ? a.number('segments', null) : null;
    if (shape.is2d) {
      if (a.has('edges')) {
        throw new FormaError(`.${kind}: 2D shapes don't use edges: — .${kind}(${isFillet ? 'r:' : 'size:'}) rounds all 2D corners`, a.at('edges'));
      }
      // Apply in local space to preserve .at() / .rotate() / .color()
      const polys = applyBevel2d(shape.polys, kind, size, seg, pos);
      return shape.derive({ polys, meta: null });
    }
    const selectors = a.has('edges') ? this.parseEdges(a.raw('edges'), kind, a.at('edges')) : (['all'] as EdgeSelector[]);
    const res = applyBevel3d(shape.polys, shape.meta, kind, size, selectors, seg, pos);
    return shape.derive({ polys: res.polys, meta: res.meta });
  }

  private doSlice(shape: Shape, argv: Arg[], pos: Pos): Shape {
    const a = new Args('slice', argv, pos, ['z'], ['z']);
    const z = a.length('z', 0);
    const polys = manifoldSlice(shape.world(), z);
    if (polys === null) throw new FormaError('slice requires a closed (manifold) 3D shape', pos);
    return new Shape(polys, undefined, undefined, null, true);
  }

  private doProject(shape: Shape, argv: Arg[], pos: Pos): Shape {
    new Args('project', argv, pos, [], []);
    const polys = manifoldProject(shape.world());
    if (polys === null) throw new FormaError('project requires a closed (manifold) 3D shape', pos);
    return new Shape(polys, undefined, undefined, null, true);
  }

  private bExtrude(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    return this.doExtrude(this.flatChildren('Extrude', clo, pos), argv, pos);
  }

  private bRevolve(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    return this.doRevolve(this.flatChildren('Revolve', clo, pos), argv, pos);
  }

  private bOffset(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    return this.doOffset(this.flatChildren('Offset', clo, pos), argv, pos);
  }

  private bSlice(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    return this.doSlice(this.solidChildren('Slice', clo, pos), argv, pos);
  }

  private bProject(argv: Arg[], clo: Closure | null, pos: Pos): Value {
    return this.doProject(this.solidChildren('Project', clo, pos), argv, pos);
  }

  // ---- import of files ----------------------------------------------------------------------

  private bImport(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('Import', argv, pos, ['file', 'center', 'up', 'dpi', 'object'], ['file']);
    const rel = a.raw('file');
    if (typeof rel !== 'string') throw new FormaError('Import needs a file name in quotes, like Import("part.stl")', pos);
    if (rel.endsWith('.forma')) throw new FormaError(`to use code from another file, write at the top: import "${rel}"`, pos);
    const ext = extname(rel).toLowerCase();
    if (!['.stl', '.obj', '.svg', '.dxf', '.3mf'].includes(ext)) {
      throw new FormaError(`Import reads .stl, .obj, .3mf, .svg and .dxf; '${basename(rel)}' is not supported yet`, pos);
    }
    if (a.has('object') && ext !== '.3mf') throw new FormaError('Import: object: is only for .3mf files', a.at('object'));
    const env = this.callEnv;
    const base = env ? (env.lookup(' dir') as string) : this.host.cwd();
    const full = join(base, rel);
    if (!this.host.isFile(full)) throw new FormaError(`can't find '${rel}' (looked for ${full})`, pos);
    let shape: Shape;
    if (ext === '.svg' || ext === '.dxf') {
      if (a.has('up')) throw new FormaError(`Import: up: is for 3D files; a ${ext.slice(1).toUpperCase()} is flat`, a.at('up'));
      if (ext === '.svg') {
        const dpi = a.number('dpi', 96);
        if (dpi <= 0) throw new FormaError('Import: dpi: must be greater than 0', a.at('dpi'));
        shape = this.outlinesToShape(readSvg(this.host, full, pos, dpi), basename(full), pos);
      } else {
        if (a.has('dpi')) throw new FormaError('Import: dpi: is only for SVG files', a.at('dpi'));
        shape = this.outlinesToShape(readDxf(this.host, full, pos), basename(full), pos);
      }
    } else {
      if (a.has('dpi')) throw new FormaError('Import: dpi: is only for SVG files', a.at('dpi'));
      let polys: Poly[];
      if (ext === '.3mf') {
        const only = a.raw('object', null);
        if (only !== null && typeof only !== 'string') throw new FormaError('Import: object: needs a name in quotes', a.at('object'));
        polys = csgUnion(read3mf(this.host, full, pos, only)[0]);
      } else {
        polys = ext === '.stl' ? readStl(this.host, full, pos) : readObj(this.host, full, pos);
      }
      const holes = openEdges(polys);
      if (holes) {
        this.log.push({
          line: pos[0], kind: 'warning',
          text: `${basename(rel)} is not a closed mesh (${holes} open edges) — Difference/Union with it may give wrong results`,
        });
      }
      shape = new Shape(polys);
      const up = a.raw('up', new Enum('z'));
      if (!(up instanceof Enum) || !['y', 'z'].includes(up.name)) {
        throw new FormaError('Import: up: must be .z (default) or .y (Blender and most game tools)', pos);
      }
      if (up.name === 'y') shape = new Shape(shape.derive({ M: rotX(Math.PI / 2) }).world());
    }
    if (a.flag('center')) {
      const bb = bboxOf(shape.world())!;
      const cx = (bb[0][0] + bb[1][0]) / 2, cy = (bb[0][1] + bb[1][1]) / 2;
      shape = new Shape(shape.derive({ pos: [-cx, -cy, 0] }).world(), undefined, undefined, null, shape.is2d);
    }
    return shape;
  }

  private outlinesToShape(elements: [string, Vec2[][]][], name: string, pos: Pos): Shape {
    const parts: Poly[][] = [];
    for (const [label, outlines] of elements) {
      const rings: [number, Vec2[]][] = [];
      for (let o of outlines) {
        o = cleanOutline(o);
        if (o.length < 3) continue;
        const area = signedArea(o);
        if (Math.abs(area) > 1e-6) rings.push([Math.abs(area), o]);
      }
      if (!rings.length) continue;
      // nesting depth decides what is filled: outline, hole, island in a hole, ...
      const depth = rings.map(([ar, o], i) =>
        rings.filter(([ar2, o2], j) => j !== i && ar2 > ar && pointInOutline(o[0], o2)).length);
      const levels = new Map<number, Poly[][]>();
      try {
        rings.forEach(([, o], i) => {
          if (!levels.has(depth[i])) levels.set(depth[i], []);
          levels.get(depth[i])!.push(prism2d(o, `${name} ${label}`, pos));
        });
      } catch (e) {
        if (e instanceof FormaError) throw new FormaError(`${name} ${label}: an outline crosses itself, so it cannot be filled`, pos);
        throw e;
      }
      let result: Poly[] = [];
      for (const dp of [...levels.keys()].sort((x, y) => x - y)) {
        const group = csgUnion(levels.get(dp)!);
        if (dp === 0) result = group;
        else if (dp % 2) result = csgSubtract(result, stretchZ(group));
        else result = csgUnion([result, group]);
      }
      parts.push(result);
    }
    if (!parts.length) throw new FormaError(`'${name}' has no filled shapes (paths, rects, circles or polygons)`, pos);
    return new Shape(csgUnion(parts), undefined, undefined, null, true);
  }

  // ---- math (names follow Swift) --------------------------------------------------------------

  private one(name: string, argv: Arg[], pos: Pos, example = '2'): Q {
    if (argv.length !== 1 || argv[0][0] !== null || !isQ(argv[0][1])) {
      throw new FormaError(`${name} needs one number, like ${name}(${example})`, pos);
    }
    return argv[0][1];
  }

  private plain(name: string, argv: Arg[], pos: Pos): number {
    const v = this.one(name, argv, pos);
    if (v.dim !== null) throw new FormaError(`${name} needs a plain number, got ${typename(v)}`, pos);
    return v.v;
  }

  private bFloor(argv: Arg[], _c: Closure | null, pos: Pos) { const v = this.one('floor', argv, pos, '2.7'); return new Q(Math.floor(v.v), v.dim); }
  private bCeil(argv: Arg[], _c: Closure | null, pos: Pos) { const v = this.one('ceil', argv, pos, '2.1'); return new Q(Math.ceil(v.v), v.dim); }

  private bRound(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const v = this.one('round', argv, pos, '2.5');
    const r = Math.floor(Math.abs(v.v) + 0.5);
    return new Q(v.v < 0 || Object.is(v.v, -0) ? -r : r, v.dim);
  }

  private bSign(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const v = this.one('sign', argv, pos, '-3');
    return new Q((v.v > 0 ? 1 : 0) - (v.v < 0 ? 1 : 0));
  }

  private bPow(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (argv.length !== 2 || argv.some(([l]) => l !== null)) throw new FormaError('pow needs two numbers, like pow(2, 10)', pos);
    return this.arith('^', argv[0][1], argv[1][1], pos);
  }

  private bExp(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const r = Math.exp(this.plain('exp', argv, pos));
    if (r === Infinity) throw new FormaError('exp: the result is too large', pos);
    return new Q(r);
  }

  private logOf(fn: (x: number) => number, name: string, argv: Arg[], pos: Pos): Value {
    const x = this.plain(name, argv, pos);
    if (x <= 0) throw new FormaError(`${name} needs a number greater than 0`, pos);
    return new Q(fn(x));
  }

  private bLog(argv: Arg[], _c: Closure | null, pos: Pos) { return this.logOf(Math.log, 'log', argv, pos); }
  private bLog10(argv: Arg[], _c: Closure | null, pos: Pos) { return this.logOf(Math.log10, 'log10', argv, pos); }

  private bSqrt(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const v = this.one('sqrt', argv, pos, '16');
    if (v.dim === 'angle' || (v.dim && dimExp(v.dim) % 2)) throw new FormaError(`sqrt of ${typename(v)} doesn't give a length or a number`, pos);
    if (v.v < 0) throw new FormaError('sqrt of a negative number', pos);
    return new Q(Math.sqrt(v.v), EXP_DIM[Math.floor(dimExp(v.dim) / 2)]);
  }

  private inv(fn: (x: number) => number, name: string, argv: Arg[], pos: Pos, limit = true): Value {
    const x = this.plain(name, argv, pos);
    if (limit && !(x >= -1 && x <= 1)) throw new FormaError(`${name} needs a number between -1 and 1`, pos);
    return new Q(degrees(fn(x)), 'angle');
  }

  private bAsin(argv: Arg[], _c: Closure | null, pos: Pos) { return this.inv(Math.asin, 'asin', argv, pos); }
  private bAcos(argv: Arg[], _c: Closure | null, pos: Pos) { return this.inv(Math.acos, 'acos', argv, pos); }
  private bAtan(argv: Arg[], _c: Closure | null, pos: Pos) { return this.inv(Math.atan, 'atan', argv, pos, false); }

  private bAtan2(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (argv.length !== 2 || argv.some(([l]) => l !== null) || !argv.every(([, v]) => isQ(v))) {
      throw new FormaError('atan2 needs two numbers: atan2(y, x)', pos);
    }
    const y = argv[0][1] as Q, x = argv[1][1] as Q;
    if ((y.dim && x.dim && y.dim !== x.dim) || x.dim === 'angle' || y.dim === 'angle') {
      throw new FormaError('atan2: y and x must be the same kind (both lengths or both numbers)', pos);
    }
    return new Q(degrees(Math.atan2(y.v, x.v)), 'angle');
  }

  private vec(name: string, v: Value, pos: Pos): Q[] {
    if (!(isList(v) && v.length && v.every(isQ))) throw new FormaError(`${name} needs a list of numbers like [1, 2, 3]`, pos);
    return v as Q[];
  }

  private bNorm(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (argv.length !== 1) throw new FormaError('norm needs one list, like norm([3mm, 4mm])', pos);
    let sq: Value = new Q(0);
    for (const c of this.vec('norm', argv[0][1], pos)) sq = this.arith('+', sq, this.arith('*', c, c, pos), pos);
    return this.bSqrt([[null, sq, pos]], null, pos);
  }

  private bDot(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (argv.length !== 2) throw new FormaError('dot needs two lists', pos);
    const a = this.vec('dot', argv[0][1], pos), b = this.vec('dot', argv[1][1], pos);
    if (a.length !== b.length) throw new FormaError('dot: the lists must have the same length', pos);
    let acc: Value = new Q(0);
    a.forEach((x, i) => { acc = this.arith('+', acc, this.arith('*', x, b[i], pos), pos); });
    return acc;
  }

  private bCross(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    if (argv.length !== 2) throw new FormaError('cross needs two lists of 3 numbers', pos);
    const a = this.vec('cross', argv[0][1], pos), b = this.vec('cross', argv[1][1], pos);
    if (a.length !== 3 || b.length !== 3) throw new FormaError('cross needs two lists of 3 numbers', pos);
    const m = (x: Value, y: Value) => this.arith('*', x, y, pos);
    const d = (x: Value, y: Value) => this.arith('-', x, y, pos);
    return [d(m(a[1], b[2]), m(a[2], b[1])), d(m(a[2], b[0]), m(a[0], b[2])), d(m(a[0], b[1]), m(a[1], b[0]))];
  }

  private bStride(argv: Arg[], _c: Closure | null, pos: Pos): Value {
    const a = new Args('stride', argv, pos, ['from', 'to', 'through', 'by']);
    if (a.has('to') === a.has('through')) throw new FormaError('stride needs either to: (end excluded) or through: (end included)', pos);
    const start = a.raw('from'), end = a.raw(a.has('to') ? 'to' : 'through'), step = a.raw('by');
    for (const v of [start, end, step]) {
      if (!isQ(v)) throw new FormaError('stride needs numbers, like stride(from: 0mm, to: 50mm, by: 10mm)', pos);
    }
    const s0 = start as Q, e0 = end as Q, st = step as Q;
    const dims = new Set([s0.dim, e0.dim, st.dim].filter((d) => d !== null));
    if (dims.size > 1) throw new FormaError('stride: from:, to: and by: must be the same kind', pos);
    if (st.v === 0) throw new FormaError('stride: by: must not be 0', pos);
    const dim = dims.size ? [...dims][0] : null;
    const inclusive = a.has('through');
    const out: Q[] = [];
    for (let i = 0; ; i++) {
      const v = s0.v + i * st.v;
      if ((st.v > 0 && (inclusive ? v > e0.v + 1e-9 : v >= e0.v - 1e-9))
          || (st.v < 0 && (inclusive ? v < e0.v - 1e-9 : v <= e0.v + 1e-9))) break;
      out.push(new Q(v, dim));
      if (i + 1 > 100000) throw new FormaError('stride makes more than 100000 values', pos);
    }
    return out;
  }

  private bConcat(argv: Arg[], _c: Closure | null, _pos: Pos): Value {
    const out: Value[] = [];
    for (const [, v, apos] of argv) {
      if (!isList(v)) throw new FormaError(`concat joins lists, got ${typename(v)}`, apos);
      out.push(...v);
    }
    return out;
  }

  private bChr(argv: Arg[], c: Closure | null, pos: Pos): Value {
    if (c !== null) throw new FormaError("chr doesn't take a { } block", pos);
    const a = new Args('chr', argv, pos, ['code'], ['code']);
    const n = a.number('code');
    if (!isWhole(n) || n < 0 || n > 0x10ffff) {
      throw new FormaError('chr: code must be a whole Unicode code point (0 to 1114111)', a.at('code'));
    }
    return String.fromCodePoint(n);
  }

  private bOrd(argv: Arg[], c: Closure | null, pos: Pos): Value {
    if (c !== null) throw new FormaError("ord doesn't take a { } block", pos);
    const a = new Args('ord', argv, pos, ['text'], ['text']);
    const s = a.raw('text');
    if (typeof s !== 'string' || s.length === 0) {
      throw new FormaError('ord needs a non-empty text string, like ord("A")', a.at('text'));
    }
    return new Q(s.codePointAt(0)!);
  }

  private singleValueArg(name: string, argv: Arg[], c: Closure | null, pos: Pos): Value {
    if (c !== null) throw new FormaError(`${name} doesn't take a { } block`, pos);
    const a = new Args(name, argv, pos, ['value'], ['value']);
    return a.raw('value');
  }

  private bTypeOf(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('typeOf', argv, c, pos);
    if (v instanceof Q) {
      if (v.dim === null) return 'Number';
      if (v.dim === 'len') return 'Length';
      if (v.dim === 'area') return 'Area';
      if (v.dim === 'vol') return 'Volume';
      return 'Angle';
    }
    if (typeof v === 'string') return 'String';
    if (typeof v === 'boolean') return 'Bool';
    if (isList(v)) return 'List';
    if (v instanceof Shape) return 'Shape';
    if (v instanceof Enum) return 'Enum';
    if (v instanceof FontValue) return 'Font';
    if (v instanceof LayerValue) return 'Layer';
    if (v instanceof RangeValue) return 'Range';
    if (v instanceof RandomValue) return 'Random';
    if (v instanceof StructInstance) return v.type.name;
    if (v instanceof FunctionValue || v instanceof Builtin || v instanceof Closure) return 'Function';
    if (v instanceof Component) return 'Component';
    return typename(v);
  }

  private bIsNumber(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isNumber', argv, c, pos);
    return v instanceof Q && v.dim === null;
  }

  private bIsLength(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isLength', argv, c, pos);
    return v instanceof Q && v.dim === 'len';
  }

  private bIsAngle(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isAngle', argv, c, pos);
    return v instanceof Q && v.dim === 'angle';
  }

  private bIsArea(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isArea', argv, c, pos);
    return v instanceof Q && v.dim === 'area';
  }

  private bIsVolume(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isVolume', argv, c, pos);
    return v instanceof Q && v.dim === 'vol';
  }

  private bIsString(argv: Arg[], c: Closure | null, pos: Pos): Value {
    return typeof this.singleValueArg('isString', argv, c, pos) === 'string';
  }

  private bIsBool(argv: Arg[], c: Closure | null, pos: Pos): Value {
    return typeof this.singleValueArg('isBool', argv, c, pos) === 'boolean';
  }

  private bIsFunction(argv: Arg[], c: Closure | null, pos: Pos): Value {
    const v = this.singleValueArg('isFunction', argv, c, pos);
    return v instanceof Closure || v instanceof FunctionValue || v instanceof Builtin;
  }

  private bIsList(argv: Arg[], c: Closure | null, pos: Pos): Value {
    return isList(this.singleValueArg('isList', argv, c, pos));
  }

  private bIsShape(argv: Arg[], c: Closure | null, pos: Pos): Value {
    return this.singleValueArg('isShape', argv, c, pos) instanceof Shape;
  }

  // ---- methods ---------------------------------------------------------------------------------

  callMethod(obj: Value, name: string, argv: Arg[], clo: Closure | null, pos: Pos): Value {
    if (obj instanceof Module) {
      this.callEnv = null;
      return this.call(this.getMember(obj, name, pos), argv, clo, pos);
    }
    if (obj instanceof FontValue) {
      if (name === 'text') {
        const a = new Args('.text', argv, pos, ['text', 'size', 'align', 'valign', 'segments'], ['text']);
        const size = a.has('size') ? a.positive('size', a.length('size')) : obj.size;
        const align = a.has('align')
          ? this.parseEnumOption(a.raw('align'), ['left', 'center', 'right'] as const, '.text: align:', a.at('align'))
          : obj.align;
        const valign = a.has('valign')
          ? this.parseEnumOption(a.raw('valign'), ['baseline', 'bottom', 'center', 'top'] as const, '.text: valign:', a.at('valign'))
          : obj.valign;
        return this.renderText(a.raw('text'), a.at('text'), obj, size, align, valign, a.number('segments', null), pos);
      }
      throw new FormaError(`a font has no method '${name}'${suggest(name, ['text'])}`, pos);
    }
    if (isList(obj) && (name === 'map' || name === 'filter' || name === 'contains' || name === 'firstIndex'
      || name === 'find' || name === 'reverse' || name === 'sort' || name === 'reduce' || name === 'join')) {
      if (name === 'map') {
        if (clo !== null && !argv.length) return obj.map((x) => this.closureValue(clo, [x]));
        if (clo === null && argv.length === 1 && !argv[0][0]) {
          const fn = argv[0][1];
          if (fn instanceof Closure || fn instanceof FunctionValue || fn instanceof Builtin) {
            return obj.map((x) => this.call(fn, [[null, x, pos]], null, pos));
          }
        }
        throw new FormaError('.map needs a block or function: list.map { item in ... }', pos);
      }
      if (name === 'filter') {
        const pred = (x: Value): Value => {
          if (clo !== null && !argv.length) return this.closureValue(clo, [x]);
          if (clo === null && argv.length === 1 && !argv[0][0]) {
            const fn = argv[0][1];
            if (fn instanceof Closure || fn instanceof FunctionValue || fn instanceof Builtin) {
              return this.call(fn, [[null, x, pos]], null, pos);
            }
          }
          throw new FormaError('.filter needs a block or function: list.filter { item in ... }', pos);
        };
        if (clo === null && !(argv.length === 1 && !argv[0][0])) {
          throw new FormaError('.filter needs a block or function: list.filter { item in ... }', pos);
        }
        const out: Value[] = [];
        for (const x of obj) {
          const keepIt = pred(x);
          if (typeof keepIt !== 'boolean') throw new FormaError(`.filter block must give true/false, got ${typename(keepIt)}`, clo ? clo.pos : pos);
          if (keepIt) out.push(x);
        }
        return out;
      }
      if (name === 'contains') {
        if (clo !== null) throw new FormaError(".contains doesn't take a { } block", pos);
        const a = new Args('.contains', argv, pos, ['of', 'value'], ['of']);
        const target = a.has('of') ? a.raw('of') : a.raw('value');
        return obj.some((x) => pyEquals(x, target));
      }
      if (name === 'firstIndex') {
        if (clo !== null) {
          if (argv.length) throw new FormaError('.firstIndex with a block takes no arguments: list.firstIndex { x in ... }', pos);
          for (let i = 0; i < obj.length; i++) {
            const ok = this.closureValue(clo, [obj[i]]);
            if (typeof ok !== 'boolean') throw new FormaError(`.firstIndex block must give true/false, got ${typename(ok)}`, clo.pos);
            if (ok) return new Q(i);
          }
          return new Q(-1);
        }
        const a = new Args('.firstIndex', argv, pos, ['of', 'value'], ['of']);
        const target = a.has('of') ? a.raw('of') : a.raw('value');
        const idx = obj.findIndex((x) => pyEquals(x, target));
        return new Q(idx);
      }
      if (name === 'find') {
        if (clo === null) throw new FormaError('.find needs a block: list.find { item in ... }', pos);
        const a = new Args('.find', argv, pos, ['default'], ['default']);
        for (const x of obj) {
          const ok = this.closureValue(clo, [x]);
          if (typeof ok !== 'boolean') throw new FormaError(`.find block must give true/false, got ${typename(ok)}`, clo.pos);
          if (ok) return x;
        }
        if (a.has('default')) return a.raw('default');
        throw new FormaError('.find: no matching item found (pass default: ... or check with .contains / .firstIndex)', pos);
      }
      if (name === 'reverse') {
        if (clo !== null || argv.length) throw new FormaError('.reverse() takes no arguments', pos);
        return [...obj].reverse();
      }
      if (name === 'sort') {
        if (argv.length) throw new FormaError('.sort takes no arguments (use .sort() or .sort { a, b in a < b })', pos);
        const copy = [...obj];
        if (clo !== null) {
          copy.sort((x, y) => {
            const before = this.closureValue(clo, [x, y]);
            if (typeof before !== 'boolean') throw new FormaError(`.sort block must give true/false, got ${typename(before)}`, clo.pos);
            if (before) return -1;
            const after = this.closureValue(clo, [y, x]);
            if (typeof after !== 'boolean') throw new FormaError(`.sort block must give true/false, got ${typename(after)}`, clo.pos);
            return after ? 1 : 0;
          });
          return copy;
        }
        if (copy.length <= 1) return copy;
        if (copy.every((x) => typeof x === 'string')) {
          return (copy as string[]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        }
        if (copy.every((x) => isQ(x))) {
          const dim = (copy[0] as Q).dim;
          if (!(copy as Q[]).every((x) => x.dim === dim)) {
            throw new FormaError('.sort() cannot mix different units in one list', pos);
          }
          return (copy as Q[]).sort((a, b) => a.v - b.v);
        }
        throw new FormaError('.sort() without a block works on numbers, quantities of the same unit, or text (pass { a, b in ... } for custom sorting)', pos);
      }
      if (name === 'reduce') {
        if (clo === null) throw new FormaError('.reduce needs a block: list.reduce(0) { acc, item in acc + item }', pos);
        const a = new Args('.reduce', argv, pos, ['initial'], ['initial']);
        let acc = a.raw('initial');
        for (const x of obj) acc = this.closureValue(clo, [acc, x]);
        return acc;
      }
      // join
      if (clo !== null) throw new FormaError(".join doesn't take a { } block", pos);
      const a = new Args('.join', argv, pos, ['by', 'sep'], ['by']);
      const sep = a.has('by') ? a.raw('by') : a.has('sep') ? a.raw('sep') : '';
      if (typeof sep !== 'string') throw new FormaError('.join separator must be text, like .join(", ")', pos);
      return obj.map(show).join(sep);
    }
    if (obj instanceof StructInstance) {
      if (clo !== null) throw new FormaError(`.${name} on ${obj.type.name} doesn't take a { } block`, pos);
      if (name === 'with') {
        const names = obj.type.fields.map((f) => f[0]);
        const a = new Args(`${obj.type.name}.with`, argv, pos, names);
        const next = new Map(obj.fields);
        for (const fname of names) {
          if (a.has(fname)) next.set(fname, a.raw(fname));
        }
        return new StructInstance(obj.type, next);
      }
      const method = obj.type.methods.get(name);
      if (!method) {
        const avail = ['with', ...obj.type.methods.keys()];
        throw new FormaError(`${obj.type.name} has no method '${name}'${suggest(name, avail)}. Available: ${avail.join(', ')}`, pos);
      }
      const boundEnv = new Env(method.env);
      boundEnv.define('self', obj, pos);
      for (const [k, v] of obj.fields) boundEnv.define(k, v, pos);
      const boundFn = new FunctionValue(method.name, method.params, method.body, boundEnv, method.pos);
      return this.callFunction(boundFn, argv, null, pos);
    }
    if (obj instanceof RandomValue) {
      if (clo !== null) throw new FormaError(`.${name} on Random doesn't take a { } block`, pos);
      if (name === 'next') {
        const [lo, hi] = this.randomBounds('.next', argv, pos);
        return new Q(lo.v + obj.nextUnit() * (hi.v - lo.v), lo.dim);
      }
      if (name === 'int') {
        const [lo, hi] = this.randomBounds('.int', argv, pos, new Q(0), new Q(1));
        if (lo.dim !== null || hi.dim !== null || !isWhole(lo.v) || !isWhole(hi.v)) {
          throw new FormaError(`.int needs whole plain numbers, like .int(in: 1...6), got ${lo}...${hi}`, pos);
        }
        const span = hi.v - lo.v + 1;
        return new Q(lo.v + Math.floor(obj.nextUnit() * span));
      }
      if (name === 'bool') {
        const a = new Args('.bool', argv, pos, ['chance'], ['chance']);
        const chance = a.number('chance', 0.5);
        if (chance < 0 || chance > 1) throw new FormaError('.bool: chance: must be between 0 and 1', pos);
        return obj.nextUnit() < chance;
      }
      if (name === 'pick') {
        const a = new Args('.pick', argv, pos, ['from', 'list'], ['from']);
        const raw = a.has('from') ? a.raw('from') : a.raw('list');
        if (!isList(raw) || raw.length === 0) throw new FormaError('.pick needs a non-empty list, like .pick([.red, .blue])', pos);
        return raw[Math.floor(obj.nextUnit() * raw.length)];
      }
      if (name === 'list') {
        const a = new Args('.list', argv, pos, ['count', 'in', 'min', 'max'], ['count', 'in']);
        const count = a.number('count');
        if (!isWhole(count) || count < 0) throw new FormaError('.list: count: must be a whole number >= 0', a.at('count'));
        const subArgv = argv.filter(([lbl], idx) => lbl !== 'count' && !(lbl === null && idx === 0));
        const [lo, hi] = this.randomBounds('.list', subArgv, pos);
        const out: Q[] = [];
        for (let i = 0; i < count; i++) out.push(new Q(lo.v + obj.nextUnit() * (hi.v - lo.v), lo.dim));
        return out;
      }
      const rm = ['next', 'int', 'bool', 'pick', 'list'];
      throw new FormaError(`Random has no method '${name}'${suggest(name, rm)}. Available: ${rm.join(', ')}`, pos);
    }
    if (typeof obj === 'string') {
      if (clo !== null) throw new FormaError(`.${name} on text doesn't take a { } block`, pos);
      if (name === 'upper' || name === 'lower' || name === 'trim' || name === 'chars') {
        if (argv.length) throw new FormaError(`.${name}() takes no arguments`, pos);
        if (name === 'upper') return obj.toUpperCase();
        if (name === 'lower') return obj.toLowerCase();
        if (name === 'trim') return obj.trim();
        return Array.from(obj);
      }
      if (name === 'split') {
        const a = new Args('.split', argv, pos, ['by', 'sep'], ['by']);
        const sepVal = a.has('by') ? a.raw('by') : a.raw('sep');
        if (typeof sepVal !== 'string') throw new FormaError('.split needs a separator text, like .split(",")', pos);
        return sepVal === '' ? Array.from(obj) : obj.split(sepVal);
      }
      if (name === 'contains' || name === 'startsWith' || name === 'endsWith') {
        const a = new Args('.' + name, argv, pos, ['text'], ['text']);
        const sub = a.raw('text');
        if (typeof sub !== 'string') throw new FormaError(`.${name} needs text`, pos);
        if (name === 'contains') return obj.includes(sub);
        if (name === 'startsWith') return obj.startsWith(sub);
        return obj.endsWith(sub);
      }
      if (name === 'replace') {
        const a = new Args('.replace', argv, pos, ['old', 'with', 'regex', 'pattern', 'flags'], ['old', 'with']);
        const repl = a.raw('with');
        if (typeof repl !== 'string') throw new FormaError('.replace needs replacement text (with: "...")', pos);
        if (a.has('regex') || a.has('pattern')) {
          if (a.has('old')) throw new FormaError('.replace: use either old: or regex:, not both', pos);
          const pat = a.has('regex') ? a.raw('regex') : a.raw('pattern');
          if (typeof pat !== 'string') throw new FormaError('.replace: regex: must be text', pos);
          const flags = a.raw('flags', 'g');
          if (typeof flags !== 'string') throw new FormaError('.replace: flags: must be text like "gi"', pos);
          try {
            return obj.replace(new RegExp(pat, flags), repl);
          } catch (e: any) {
            throw new FormaError(`.replace: invalid regular expression '${pat}': ${e?.message ?? e}`, pos);
          }
        }
        const old = a.raw('old');
        if (typeof old !== 'string') throw new FormaError('.replace needs text to find, like .replace("a", "b") or .replace(regex: "\\\\d+", with: "#")', pos);
        return old === '' ? obj : obj.split(old).join(repl);
      }
      const sm = ['upper', 'lower', 'trim', 'split', 'replace', 'chars', 'contains', 'startsWith', 'endsWith'];
      throw new FormaError(`text has no method '${name}'${suggest(name, sm)}. Available: ${sm.join(', ')}`, pos);
    }
    if (!(obj instanceof Shape)) {
      if (isList(obj)) {
        if (obj.length && obj.every((x) => x instanceof Shape) && SHAPE_METHODS.includes(name)) {
          return obj.map((x) => this.callMethod(x, name, argv, clo, pos));
        }
        const lm = ['map', 'filter', 'contains', 'firstIndex', 'find', 'reverse', 'sort', 'reduce', 'join'];
        throw new FormaError(`a list has no method '${name}'${suggest(name, lm)}. Available: ${lm.join(', ')}`, pos);
      }
      throw new FormaError(`${typename(obj)} has no method '${name}'`, pos);
    }
    if (!SHAPE_METHODS.includes(name)) {
      throw new FormaError(`a shape has no method '${name}'${suggest(name, SHAPE_METHODS)}. Available: ${SHAPE_METHODS.join(', ')}`, pos);
    }
    const flat = obj.is2d;
    if (name === 'at' || name === 'move') {
      const a = new Args('.' + name, argv, pos, ['x', 'y', 'z'], ['x', 'y', 'z']);
      const d = [a.length('x', 0), a.length('y', 0), a.length('z', 0)];
      const p = obj.pos;
      return obj.derive({ pos: [p[0] + d[0], p[1] + d[1], p[2] + d[2]] });
    }
    if (name === 'above' || name === 'below' || name === 'leftOf' || name === 'rightOf' || name === 'inFrontOf' || name === 'behind') {
      if (clo !== null) throw new FormaError(`.${name} doesn't take a { } block`, pos);
      const a = new Args('.' + name, argv, pos, ['to', 'gap'], ['to', 'gap']);
      const target = a.raw('to');
      if (!(target instanceof Shape)) throw new FormaError(`.${name} needs another shape, like lid.${name}(base)`, a.at('to'));
      if ((name === 'above' || name === 'below') && (flat || target.is2d)) {
        throw new FormaError(`.${name} needs 3D shapes (2D shapes are flat in Z)`, pos);
      }
      const gap = a.length('gap', 0);
      const bbA = bboxOf(obj.world());
      const bbB = bboxOf(target.world());
      if (!bbA || !bbB) throw new FormaError(`.${name}: shape is empty`, pos);
      let dx = 0, dy = 0, dz = 0;
      if (name === 'above') dz = bbB[1][2] + gap - bbA[0][2];
      else if (name === 'below') dz = bbB[0][2] - gap - bbA[1][2];
      else if (name === 'rightOf') dx = bbB[1][0] + gap - bbA[0][0];
      else if (name === 'leftOf') dx = bbB[0][0] - gap - bbA[1][0];
      else if (name === 'behind') dy = bbB[1][1] + gap - bbA[0][1];
      else if (name === 'inFrontOf') dy = bbB[0][1] - gap - bbA[1][1];
      return obj.derive({ pos: [obj.pos[0] + dx, obj.pos[1] + dy, obj.pos[2] + dz] });
    }
    if (name === 'align') {
      if (clo !== null) throw new FormaError(".align doesn't take a { } block", pos);
      const a = new Args('.align', argv, pos, ['to', 'x', 'y', 'z', 'gap'], ['to']);
      const target = a.raw('to');
      if (!(target instanceof Shape)) throw new FormaError('.align needs another shape: part.align(x: .center, z: .top, to: base)', a.at('to'));
      if (!a.has('x') && !a.has('y') && !a.has('z')) {
        throw new FormaError('.align needs at least one axis (x:, y:, or z:)', pos);
      }
      if (a.has('z') && (flat || target.is2d)) {
        throw new FormaError('.align: z: is only for 3D shapes', a.at('z'));
      }
      const gap = a.length('gap', 0);
      const bbA = bboxOf(obj.world());
      const bbB = bboxOf(target.world());
      if (!bbA || !bbB) throw new FormaError('.align: shape is empty', pos);
      let dx = 0, dy = 0, dz = 0;
      if (a.has('x')) {
        const mode = this.parseEnumOption(a.raw('x'), ['left', 'center', 'right', 'leftOf', 'rightOf'] as const, '.align: x:', a.at('x'));
        if (mode === 'left') dx = bbB[0][0] + gap - bbA[0][0];
        else if (mode === 'right') dx = bbB[1][0] - gap - bbA[1][0];
        else if (mode === 'center') dx = (bbB[0][0] + bbB[1][0]) / 2 - (bbA[0][0] + bbA[1][0]) / 2;
        else if (mode === 'leftOf') dx = bbB[0][0] - gap - bbA[1][0];
        else dx = bbB[1][0] + gap - bbA[0][0];
      }
      if (a.has('y')) {
        const mode = this.parseEnumOption(a.raw('y'), ['front', 'center', 'back', 'inFrontOf', 'behind'] as const, '.align: y:', a.at('y'));
        if (mode === 'front') dy = bbB[0][1] + gap - bbA[0][1];
        else if (mode === 'back') dy = bbB[1][1] - gap - bbA[1][1];
        else if (mode === 'center') dy = (bbB[0][1] + bbB[1][1]) / 2 - (bbA[0][1] + bbA[1][1]) / 2;
        else if (mode === 'inFrontOf') dy = bbB[0][1] - gap - bbA[1][1];
        else dy = bbB[1][1] + gap - bbA[0][1];
      }
      if (a.has('z')) {
        const mode = this.parseEnumOption(a.raw('z'), ['bottom', 'center', 'top', 'below', 'above'] as const, '.align: z:', a.at('z'));
        if (mode === 'bottom') dz = bbB[0][2] + gap - bbA[0][2];
        else if (mode === 'top') dz = bbB[1][2] - gap - bbA[1][2];
        else if (mode === 'center') dz = (bbB[0][2] + bbB[1][2]) / 2 - (bbA[0][2] + bbA[1][2]) / 2;
        else if (mode === 'below') dz = bbB[0][2] - gap - bbA[1][2];
        else dz = bbB[1][2] + gap - bbA[0][2];
      }
      return obj.derive({ pos: [obj.pos[0] + dx, obj.pos[1] + dy, obj.pos[2] + dz] });
    }
    if (name === 'rotate') {
      const a = new Args('.rotate', argv, pos, ['x', 'y', 'z', 'by', 'around']);
      if (!argv.length) throw new FormaError('.rotate needs an angle, like .rotate(z: 45deg) or .rotate(by: 30deg, around: [1, 1, 0])', pos);
      let R: Mat3;
      if (a.has('by') || a.has('around')) {
        if (a.has('x') || a.has('y') || a.has('z')) throw new FormaError('.rotate: use either x:/y:/z: or by:/around:, not both', pos);
        const axis = this.axisOf(a.raw('around', new Enum('z')), a.has('around') ? a.at('around') : pos);
        if (flat && (Math.abs(axis[0]) > 1e-12 || Math.abs(axis[1]) > 1e-12)) throw new FormaError('a 2D shape can only rotate around z', pos);
        R = rotAxis(axis, radians(a.angle('by')));
      } else {
        if (flat && (a.has('x') || a.has('y'))) throw new FormaError('a 2D shape can only rotate around z: .rotate(z: 45deg)', pos);
        R = matMul(rotZ(radians(a.angle('z', 0))), matMul(rotY(radians(a.angle('y', 0))), rotX(radians(a.angle('x', 0)))));
      }
      return obj.derive({ M: matMul(R, obj.M) });
    }
    if (name === 'scale') {
      let s: Vec3;
      if (argv.length === 1 && argv[0][0] === null) {
        const a = new Args('.scale', argv, pos, ['factor'], ['factor']);
        const f = a.number('factor');
        s = [f, f, flat ? 1 : f];
      } else {
        const a = new Args('.scale', argv, pos, ['x', 'y', 'z']);
        if (flat && a.has('z')) throw new FormaError('a 2D shape has no z to scale', pos);
        s = [a.number('x', 1), a.number('y', 1), a.number('z', 1)];
      }
      if (s.some((v) => Math.abs(v) < 1e-9)) throw new FormaError('.scale: factors must not be 0', pos);
      return obj.derive({ M: matMul([[s[0], 0, 0], [0, s[1], 0], [0, 0, s[2]]], obj.M), meta: null });
    }
    if (name === 'resize') {
      const a = new Args('.resize', argv, pos, ['size', 'x', 'y', 'z', 'auto'], ['size']);
      if (flat && a.has('z')) throw new FormaError('a 2D shape has no z to resize', a.at('z'));
      const targets: [number | null, number | null, number | null] = [null, null, null];
      if (a.has('size')) {
        if (a.has('x') || a.has('y') || a.has('z')) {
          throw new FormaError('.resize: use either size: or x:/y:/z:, not both', pos);
        }
        const v = a.raw('size');
        const spos = a.at('size');
        if (isList(v)) {
          const expected = flat ? 2 : 3;
          if (v.length !== expected && !(flat && v.length === 2)) {
            throw new FormaError(`.resize: size: needs ${expected} values ${flat ? '[width, depth]' : '[width, depth, height]'}`, spos);
          }
          v.forEach((item, k) => {
            const len = this.lenOf(item, '.resize size', spos);
            if (len < 0) throw new FormaError('.resize: sizes must not be negative', spos);
            targets[k] = len > 0 ? len : null;
          });
        } else {
          const len = a.positive('size', a.length('size'));
          targets[0] = len;
          targets[1] = len;
          if (!flat) targets[2] = len;
        }
      } else {
        if (a.has('x')) targets[0] = a.positive('x', a.length('x'));
        if (a.has('y')) targets[1] = a.positive('y', a.length('y'));
        if (a.has('z')) targets[2] = a.positive('z', a.length('z'));
      }
      if (targets.every((t) => t === null)) {
        throw new FormaError('.resize needs at least one target size, like .resize(x: 50mm) or .resize(x: 50mm, auto: true)', pos);
      }
      const autoFlags: [boolean, boolean, boolean] = [false, false, false];
      if (a.has('auto')) {
        const av = a.raw('auto');
        const apos = a.at('auto');
        if (typeof av === 'boolean') {
          autoFlags[0] = autoFlags[1] = av;
          autoFlags[2] = flat ? false : av;
        } else if (isList(av) && (av.length === 2 || av.length === 3) && av.every((x) => typeof x === 'boolean')) {
          av.forEach((b, k) => { autoFlags[k] = flat && k === 2 ? false : (b as boolean); });
        } else {
          throw new FormaError('.resize: auto: must be true, false, or a list of booleans like [false, true, true]', apos);
        }
      }
      const bb = obj.bbox();
      if (!bb) throw new FormaError('.resize: cannot resize an empty shape', pos);
      const cur = [bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], bb[1][2] - bb[0][2]];
      let autoScale: number | null = null;
      const factors: Vec3 = [1, 1, 1];
      for (let k = 0; k < 3; k++) {
        if (targets[k] !== null) {
          if (cur[k] < 1e-9) throw new FormaError(`.resize: shape has zero size along ${'xyz'[k]}`, pos);
          factors[k] = targets[k]! / cur[k];
          if (autoScale === null) autoScale = factors[k];
        }
      }
      for (let k = 0; k < 3; k++) {
        if (targets[k] === null && autoFlags[k] && autoScale !== null) {
          factors[k] = autoScale;
        }
      }
      return obj.derive({ M: matMul([[factors[0], 0, 0], [0, factors[1], 0], [0, 0, factors[2]]], obj.M), meta: null });
    }
    if (name === 'mirror') {
      const v = argv.length === 1 ? argv[0][1] : null;
      if (!(v instanceof Enum) || !['x', 'y', 'z'].includes(v.name)) {
        throw new FormaError('.mirror needs an axis: .mirror(.x), .mirror(.y) or .mirror(.z)', pos);
      }
      const ax = 'xyz'.indexOf(v.name);
      if (flat && ax === 2) throw new FormaError('a 2D shape can only be mirrored with .x or .y', pos);
      const S = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? (i === ax ? -1 : 1) : 0))) as Mat3;
      return obj.derive({ M: matMul(S, obj.M) });
    }
    if (name === 'transform') {
      const a = new Args('.transform', argv, pos, ['matrix'], ['matrix']);
      const raw = a.raw('matrix');
      const mpos = a.at('matrix');
      if (!isList(raw) || (raw.length !== 3 && raw.length !== 4)) {
        throw new FormaError('.transform(matrix:) needs a 3×4 or 4×4 list of rows', mpos);
      }
      const A: number[][] = [];
      const t: [number, number, number] = [0, 0, 0];
      for (let r = 0; r < 3; r++) {
        const row = raw[r];
        if (!isList(row) || row.length !== 4) {
          throw new FormaError(`.transform: row ${r} must be a list of 4 values`, mpos);
        }
        const mRow: number[] = [];
        for (let c = 0; c < 3; c++) {
          const cell = row[c];
          if (!isQ(cell) || cell.dim !== null || !Number.isFinite(cell.v)) {
            throw new FormaError(`.transform: matrix[${r}][${c}] must be a dimensionless number, got ${typename(cell)}`, mpos);
          }
          mRow.push(cell.v);
        }
        const tr = row[3];
        if (!isQ(tr) || !Number.isFinite(tr.v) || (tr.dim !== 'len' && !(tr.dim === null && tr.v === 0))) {
          throw new FormaError(`.transform: translation matrix[${r}][3] needs a length (e.g. 10mm or 0), got ${typename(tr)}`, mpos);
        }
        t[r] = tr.v;
        A.push(mRow);
      }
      if (raw.length === 4) {
        const last = raw[3];
        if (!isList(last) || last.length !== 4) {
          throw new FormaError('.transform: 4th row must be [0, 0, 0, 1]', mpos);
        }
        const exp = [0, 0, 0, 1];
        for (let c = 0; c < 4; c++) {
          const cell = last[c];
          if (!isQ(cell) || cell.dim !== null || Math.abs(cell.v - exp[c]) > 1e-9) {
            throw new FormaError('.transform: 4th row must be [0, 0, 0, 1] (projective transforms are not supported)', mpos);
          }
        }
      }
      const mat3 = A as Mat3;
      if (Math.abs(matDet(mat3)) < 1e-12) {
        throw new FormaError('.transform: matrix is singular (determinant is 0)', mpos);
      }
      if (flat && (Math.abs(mat3[2][0]) > 1e-9 || Math.abs(mat3[2][1]) > 1e-9 || Math.abs(t[2]) > 1e-9)) {
        throw new FormaError('.transform: a 2D shape cannot be tilted or moved in Z — extrude it first', mpos);
      }
      const [px, py, pz] = obj.pos;
      const newPos: Vec3 = [
        mat3[0][0] * px + mat3[0][1] * py + mat3[0][2] * pz + t[0],
        mat3[1][0] * px + mat3[1][1] * py + mat3[1][2] * pz + t[1],
        mat3[2][0] * px + mat3[2][1] * py + mat3[2][2] * pz + t[2],
      ];
      return obj.derive({ M: matMul(mat3, obj.M), pos: newPos, meta: null });
    }
    if (name === 'color') {
      if (!argv.length || argv[0][0] !== null) {
        throw new FormaError('.color needs a color, like .color(.orange) or .color("#ff8800", opacity: 0.5)', pos);
      }
      const [, v, apos] = argv[0];
      const a = new Args('.color', argv.slice(1), pos, ['opacity']);
      let cname = this.resolveColorArg(v, apos);
      const op = a.number('opacity', 1);
      if (!(op >= 0 && op <= 1)) throw new FormaError('.color: opacity must be between 0 and 1', a.at('opacity'));
      if (op < 1) cname += pyRound(op * 255).toString(16).padStart(2, '0');
      return obj.derive({ color: cname });
    }
    if (name === 'layer') {
      if (argv.length !== 1 || argv[0][0] !== null) {
        throw new FormaError('.layer needs one layer, like .layer(.debug), .layer(.reference) or .layer(myLayer)', pos);
      }
      const target = this.resolveLayerTarget(argv[0][1], argv[0][2]);
      return this.applyLayerToShape(obj, target);
    }
    if (name === 'extrude' || name === 'revolve' || name === 'offset') {
      if (!flat) throw new FormaError(`.${name} works on 2D shapes (Circle, Rect, Polygon); this shape is already 3D`, pos);
      if (name === 'extrude') return this.doExtrude(obj, argv, pos);
      if (name === 'revolve') return this.doRevolve(obj, argv, pos);
      return this.doOffset(obj, argv, pos);
    }
    if (name === 'slice' || name === 'project') {
      if (flat) throw new FormaError(`.${name} works on 3D shapes; this shape is already 2D`, pos);
      return name === 'slice' ? this.doSlice(obj, argv, pos) : this.doProject(obj, argv, pos);
    }
    if (name === 'fillet' || name === 'chamfer') {
      return this.doBevel(obj, name, argv, pos);
    }
    if (name === 'shell') {
      if (clo !== null) throw new FormaError(".shell doesn't take a { } block", pos);
      if (flat) throw new FormaError('.shell is for 3D shapes — extrude it first, or use .offset() for 2D', pos);
      const a = new Args('.shell', argv, pos, ['wall', 'open'], ['wall', 'open']);
      const wall = a.length('wall');
      const openSet = new Set<ShellFace>();
      if (a.has('open')) {
        const raw = a.raw('open');
        const items = isList(raw) ? raw : [raw];
        for (const item of items) {
          const face = this.parseEnumOption(item, SHELL_FACES, '.shell: open:', a.at('open'));
          if (face !== 'none') openSet.add(face);
        }
      }
      const shelled = shell3d(obj.polys, wall, openSet, obj.meta, pos);
      return obj.derive({ polys: shelled, meta: null });
    }
    if (name === 'sweep') {
      if (clo !== null) throw new FormaError(".sweep doesn't take a { } block", pos);
      if (!flat) throw new FormaError('.sweep is for 2D shapes like Circle or Rect', pos);
      const a = new Args('.sweep', argv, pos, ['path', 'closed', 'twist', 'scale', 'smooth'], ['path']);
      const rawPath = a.raw('path');
      if (!isList(rawPath) || rawPath.length < 2) {
        throw new FormaError('.sweep: path: must be a list of 3D points like [[0mm, 0mm, 0mm], [0mm, 0mm, 30mm]]', a.at('path'));
      }
      const ptLen = (v: Value, label: string): number => {
        if (isQ(v) && (v.dim === 'len' || v.dim === null)) return v.v;
        throw new FormaError(`${label} must be a length, got ${typename(v)}`, a.at('path'));
      };
      const pts: Vec3[] = rawPath.map((pt, idx) => {
        if (!isList(pt) || pt.length !== 3) {
          throw new FormaError(`.sweep: path point ${idx} must be [x, y, z]`, a.at('path'));
        }
        return [
          ptLen(pt[0], `.sweep: path[${idx}].x`),
          ptLen(pt[1], `.sweep: path[${idx}].y`),
          ptLen(pt[2], `.sweep: path[${idx}].z`),
        ] as Vec3;
      });
      const closed = a.flag('closed', false);
      const twistRad = a.has('twist') ? (a.angle('twist') * Math.PI) / 180 : 0;
      const smooth = a.flag('smooth', false);
      let scaleEnd: [number, number] = [1, 1];
      if (a.has('scale')) {
        const sv = a.raw('scale');
        if (isQ(sv) && sv.dim === null) {
          if (sv.v <= 0) throw new FormaError('.sweep: scale: must be greater than 0', a.at('scale'));
          scaleEnd = [sv.v, sv.v];
        } else if (isList(sv) && sv.length === 2 && isQ(sv[0]) && sv[0].dim === null && isQ(sv[1]) && sv[1].dim === null) {
          if (sv[0].v <= 0 || sv[1].v <= 0) throw new FormaError('.sweep: scale: values must be greater than 0', a.at('scale'));
          scaleEnd = [sv[0].v, sv[1].v];
        } else {
          throw new FormaError('.sweep: scale: must be a number or [sx, sy]', a.at('scale'));
        }
      }
      const profilePolys = obj.derive({ pos: [obj.pos[0], obj.pos[1], 0] }).world();
      const swept = sweep3d(profilePolys, pts, { closed, twistRad, scaleEnd, smooth }, pos);
      return new Shape(swept, undefined, undefined, obj.color, false, null, obj.layer);
    }
    throw new FormaError(`internal: method '${name}'`, pos);
  }
}

/** Python's == for values that are not numbers: same type and equal content (objects by identity). */
function pyEquals(a: Value, b: Value): boolean {
  if (typeof a !== typeof b) return false;
  if (isQ(a) && isQ(b)) return a.dim === b.dim && Math.abs(a.v - b.v) <= 1e-9;
  if (a instanceof Enum && b instanceof Enum) return a.name === b.name;
  if (a instanceof StructInstance && b instanceof StructInstance) {
    if (a.type !== b.type || a.fields.size !== b.fields.size) return false;
    for (const [k, v] of a.fields) if (!pyEquals(v, b.fields.get(k)!)) return false;
    return true;
  }
  if (isList(a) && isList(b)) return a.length === b.length && a.every((x, i) => pyEquals(x, b[i]));
  if (isList(a) !== isList(b)) return false;
  if (a !== null && typeof a === 'object' && b !== null && typeof b === 'object' && a.constructor !== b.constructor) return false;
  return a === b;
}
