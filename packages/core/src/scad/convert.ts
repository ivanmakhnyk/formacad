// OpenSCAD → Forma source converter.
//
//   convertScad({ main: 'box.scad', files: { 'box.scad': source }, units: 'mm' })
//     → { ok, main: 'box.forma', files: { 'box.forma': '...' }, issues: [...] }
//
// The converter writes readable Forma code that the normal engine then builds. It never runs OpenSCAD code.
// What it can't express faithfully becomes an 'error' issue (the model is not converted, with the reason);
// what it approximates becomes a 'warning'. The main semantic differences it bridges:
//   * OpenSCAD transforms act around the world origin; Forma's .rotate()/.scale() act around the shape's own
//     origin. Literal translations are carried along and rotated, otherwise .transform(matrix:) is used.
//   * cube()/square() sit on the corner by default; Forma's Box/Rect are centred.
//   * numbers have no units in OpenSCAD: arithmetic stays unitless (a plain number in a size is millimetres),
//     angles get 'deg', and other units are handled by one .scale() at the end.
//   * OpenSCAD hoists modules/functions and evaluates a scope's assignments before its geometry.

import { parseScad, ScadSyntaxError, Stmt, Expr, Elem, Arg, Param, Assign, SPos, SComment } from './parser.js';
import { includeCandidates, libraryOf } from './sources.js';
import { CSS_COLORS } from './colors.js';

export type ScadUnits = 'mm' | 'cm' | 'inch';

export interface ScadConvertOptions {
  /** Key of the main file in `files` (a relative path or a URL). */
  main: string;
  /** All OpenSCAD files available for include/use, by key. */
  files: Record<string, string>;
  /** Units the OpenSCAD model was designed in (default mm). */
  units?: ScadUnits;
  /** 'keep' turns $fn into segments:, 'quality' lets Forma's quality setting decide (default keep). */
  segments?: 'keep' | 'quality';
  /** Shown in the header comment (a link or a file name). */
  source?: string;
}

export interface ScadIssue {
  severity: 'error' | 'warning';
  message: string;
  file: string;
  line: number | null;
}

export interface ScadConvertResult {
  ok: boolean;
  /** Name of the main Forma file in `files`. */
  main: string;
  files: Record<string, string>;
  issues: ScadIssue[];
  /** Customizer parameters that became Forma params. */
  params: string[];
  /** include/use paths that were needed but not found in `files`. */
  missing: string[];
}

/** $fn up to this value is treated as a deliberate polygon, not as smoothness. */
const MAX_SHAPE_FN = 12;

const UNIT_SCALE: Record<ScadUnits, number> = { mm: 1, cm: 10, inch: 25.4 };
/** OpenSCAD text(size: 10) has capital letters about 1.34 times as tall as Forma's Text(size: 10). */
const TEXT_SCALE = 1.34;

const FORMA_KEYWORDS = ['let', 'param', 'component', 'func', 'struct', 'return', 'import', 'export', 'for', 'in',
  'if', 'else', 'true', 'false'];
const FORMA_BUILTINS = ['Bezier', 'Box', 'Circle', 'Cone', 'Cylinder', 'Difference', 'Extrude', 'Font', 'ForEach', 'Helix', 'Hull',
  'Import', 'Intersection', 'Layer', 'Loft', 'Minkowski', 'Offset', 'Polygon', 'Polyhedron', 'Project', 'Random', 'Rect',
  'Revolve', 'Slice', 'Sphere', 'Spline', 'Surface', 'Text', 'Torus', 'Union', 'Cube', 'Group', 'Square',
  'abs', 'acos', 'asin', 'assert', 'atan', 'atan2', 'ceil', 'chr', 'concat', 'cos', 'cross', 'dot', 'exp', 'floor',
  'isAngle', 'isArea', 'isBool', 'isFunction', 'isLength', 'isList', 'isNumber', 'isShape', 'isString', 'isVolume',
  'log', 'log10', 'max', 'min', 'norm', 'ord', 'pow', 'print', 'round', 'sign', 'sin', 'sqrt', 'stride', 'tan',
  'typeOf', 'pi', 'children', 'as'];
const FORMA_COLOR_NAMES = new Set(['white', 'black', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink',
  'brown', 'gray', 'grey', 'silver', 'gold']);

type Ty = 'num' | 'bool' | 'str' | 'list' | 'matrix' | 'range' | 'unknown';
type V3 = [number, number, number];
type M3 = [V3, V3, V3];

interface VarInfo { forma: string; ty: Ty; lit?: number; /** a parameter: its type comes from the default and callers may pass another */ param?: boolean }
interface ParamInfo { scad: string; forma: string; hasDefault: boolean; slot: number; omitted?: boolean }
interface CallableInfo {
  forma: string; params: ParamInfo[]; lib: string | null; kind: 'module' | 'function'; decl?: Stmt;
  /** The registered original (lookups hand out copies). */
  self?: CallableInfo;
  /** Declared in the main file itself (not in an include/use file). */
  inMain?: boolean;
}

class Scope {
  vars = new Map<string, VarInfo>();
  mods = new Map<string, CallableInfo>();
  funcs = new Map<string, CallableInfo>();
  defined = new Set<string>();
  constructor(public parent: Scope | null, public kind: 'file' | 'module' | 'function' | 'block', public moduleName: string | null = null) {}

  findVar(n: string): VarInfo | null {
    for (let s: Scope | null = this; s; s = s.parent) { const v = s.vars.get(n); if (v) return v; }
    return null;
  }
  findMod(n: string): CallableInfo | null {
    for (let s: Scope | null = this; s; s = s.parent) { const v = s.mods.get(n); if (v) return v; }
    return null;
  }
  findFunc(n: string): CallableInfo | null {
    for (let s: Scope | null = this; s; s = s.parent) { const v = s.funcs.get(n); if (v) return v; }
    return null;
  }
  inModule(): string | null {
    for (let s: Scope | null = this; s; s = s.parent) if (s.kind === 'module') return s.moduleName;
    return null;
  }
  isDefinedUp(n: string): boolean {
    for (let s: Scope | null = this; s; s = s.parent) if (s.defined.has(n)) return true;
    return false;
  }
}

type Piece =
  | { t: 'expr'; base: string; tl: V3 | null; tail: string; post: string; moved: boolean; is2d: boolean | null }
  | { t: 'stmt'; lines: string[]; moved: boolean; is2d: boolean | null };
type ExprPiece = Extract<Piece, { t: 'expr' }>;

// ---- formatting helpers --------------------------------------------------------------------------

export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? '1000000000' : '-1000000000';
  let r = Math.round(v * 1e9) / 1e9;
  if (Object.is(r, -0)) r = 0;
  let s = String(r);
  if (/e/i.test(s)) s = r.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

function fmtStr(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

function indent(lines: string[], by = '    '): string[] {
  return lines.map((l) => (l ? by + l : l));
}

function pascal(name: string): string {
  const parts = name.replace(/\$/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  let out = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  if (!out) out = 'Part';
  if (/^[0-9]/.test(out)) out = 'M' + out;
  return out;
}

function ident(name: string): string {
  let out = name.replace(/\$/g, '').replace(/[^A-Za-z0-9_]/g, '_');
  if (!out) out = 'v';
  if (/^[0-9]/.test(out)) out = '_' + out;
  return out;
}

const P = { tern: 0, or: 1, and: 2, cmp: 3, range: 4, add: 5, mul: 6, un: 7, pow: 8, post: 9 };
type Code = [string, number];
const wrap = (c: Code, need: number) => (c[1] < need ? `(${c[0]})` : c[0]);

function matMul(a: M3, b: M3): M3 {
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j])) as M3;
}
function matVec(m: M3, v: V3): V3 {
  return [0, 1, 2].map((i) => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]) as V3;
}
const rad = (d: number) => (d * Math.PI) / 180;
function rotX(d: number): M3 { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [[1, 0, 0], [0, c, -s], [0, s, c]]; }
function rotY(d: number): M3 { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; }
function rotZ(d: number): M3 { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; }
function rotAxis(d: number, ax: V3): M3 {
  const n = Math.hypot(...ax);
  const [x, y, z] = ax.map((c) => c / n);
  const c = Math.cos(rad(d)), s = Math.sin(rad(d)), t = 1 - c;
  return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
}
function matrixCode(m: M3): string {
  return '[' + m.map((r) => '[' + r.map(fmtNum).join(', ') + ', 0]').join(', ') + ']';
}

// ---- prelude helpers (added to a file only when used) ---------------------------------------------

const HELPERS: Record<string, string[]> = {
  ScadCube: [
    '// cube() from OpenSCAD: sits on the corner unless center is true',
    'component ScadCube(size = 1, center = false) {',
    '    let b = Box(size: size, center: true)',
    '    center ? b : b.at(x: b.width / 2, y: b.depth / 2, z: b.height / 2)',
    '}',
  ],
  ScadSquare: [
    '// square() from OpenSCAD: sits on the corner unless center is true',
    'component ScadSquare(size = 1, center = false) {',
    '    let r = Rect(size: size)',
    '    center ? r : r.at(x: r.width / 2, y: r.depth / 2)',
    '}',
  ],
  ScadPolygon: [
    '// polygon(points, paths) from OpenSCAD: the first path is the outline, the others are holes',
    'component ScadPolygon(points, paths) {',
    '    Difference {',
    '        ScadPolygonOrEmpty(points: paths[0].map { i in points[i] })',
    '        for k in 1..<paths.count {',
    '            ScadPolygonOrEmpty(points: paths[k].map { i in points[i] })',
    '        }',
    '    }',
    '}',
  ],
  scadArea2: [
    '// twice the area of an outline (positive or negative, by direction)',
    'func scadArea2(p, i = 0) {',
    '    i >= p.count ? 0 : p[i][0] * p[(i + 1) % p.count][1] - p[(i + 1) % p.count][0] * p[i][1] + scadArea2(p, i + 1)',
    '}',
  ],
  ScadPolygonOrEmpty: [
    '// OpenSCAD draws nothing for a polygon whose points are all on one line; Forma would stop with an error.',
    '// Forma has no empty-shape literal, so the empty case cuts a square away completely.',
    'component ScadPolygonOrEmpty(points) {',
    '    if points.count >= 3 && abs(scadArea2(points)) > 0.000001 {',
    '        Polygon(points: points)',
    '    } else {',
    '        Difference {',
    '            Rect(width: 1, height: 1)',
    '            Rect(width: 2, height: 2)',
    '        }',
    '    }',
    '}',
  ],
  scadRotate: [
    '// OpenSCAD rotate([x, y, z]) as a matrix (around the world origin)',
    'func scadRotate(x, y, z) {',
    '    let cx = cos(x * 1deg)',
    '    let sx = sin(x * 1deg)',
    '    let cy = cos(y * 1deg)',
    '    let sy = sin(y * 1deg)',
    '    let cz = cos(z * 1deg)',
    '    let sz = sin(z * 1deg)',
    '    return [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, 0],',
    '            [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, 0],',
    '            [-sy, cy * sx, cy * cx, 0]]',
    '}',
  ],
  scadRotateAxis: [
    '// OpenSCAD rotate(a, v) as a matrix (around the world origin)',
    'func scadRotateAxis(a, v) {',
    '    let n = norm(v) > 0 ? norm(v) : 1',
    '    let x = v[0] / n',
    '    let y = v[1] / n',
    '    let z = v[2] / n',
    '    let c = norm(v) > 0 ? cos(a * 1deg) : 1',
    '    let s = norm(v) > 0 ? sin(a * 1deg) : 0',
    '    let t = 1 - c',
    '    return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0],',
    '            [t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0],',
    '            [t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0]]',
    '}',
  ],
  scadScale: [
    '// OpenSCAD scale([x, y, z]) as a matrix (around the world origin)',
    'func scadScale(v) {',
    '    [[v[0], 0, 0, 0], [0, v[1], 0, 0], [0, 0, v.count > 2 ? v[2] : 1, 0]]',
    '}',
  ],
  scadMirror: [
    '// OpenSCAD mirror(v) as a matrix (through the world origin)',
    'func scadMirror(v) {',
    '    let n = dot(v, v)',
    '    return [[1 - 2 * v[0] * v[0] / n, -2 * v[0] * v[1] / n, -2 * v[0] * v[2] / n, 0],',
    '            [-2 * v[1] * v[0] / n, 1 - 2 * v[1] * v[1] / n, -2 * v[1] * v[2] / n, 0],',
    '            [-2 * v[2] * v[0] / n, -2 * v[2] * v[1] / n, 1 - 2 * v[2] * v[2] / n, 0]]',
    '}',
  ],
  scadMatrix: [
    '// OpenSCAD multmatrix(m): the last column is a translation in millimetres',
    'func scadMatrix(m) {',
    '    [0, 1, 2].map { r in [m[r][0], m[r][1], m[r][2], m[r][3] * 1mm] }',
    '}',
  ],
  scadMatMul: [
    '// OpenSCAD matrix * matrix',
    'func scadMatMul(a, b) {',
    '    a.map { row in (0..<b[0].count).map { j in dot(row, b.map { r in r[j] }) } }',
    '}',
  ],
  scadMatVec: [
    '// OpenSCAD matrix * vector',
    'func scadMatVec(m, v) {',
    '    m.map { row in dot(row, v) }',
    '}',
  ],
  scadVecMat: [
    '// OpenSCAD vector * matrix',
    'func scadVecMat(v, m) {',
    '    (0..<m[0].count).map { j in dot(v, m.map { r in r[j] }) }',
    '}',
  ],
  scadCross: [
    '// OpenSCAD cross(): for 2D vectors it gives a number',
    'func scadCross(a, b) {',
    '    a.count == 2 ? a[0] * b[1] - a[1] * b[0] : cross(a, b)',
    '}',
  ],
  scadDiv: [
    '// OpenSCAD division: dividing by 0 gives a huge number instead of an error',
    'func scadDiv(a, b) {',
    '    b != 0 ? a / b : a > 0 ? 1000000000 : a < 0 ? -1000000000 : 0',
    '}',
  ],
  scadTrue: [
    '// OpenSCAD truth: undef, false, 0, "" and [] count as false',
    'func scadTrue(x) {',
    '    !(x == .undef || x == false || x == 0 || x == "" || x == [])',
    '}',
  ],
  scadChr: [
    '// OpenSCAD chr(): accepts a code point or a list of code points',
    'func scadChr(x) {',
    '    isList(x) ? x.map { c in chr(c) }.join("") : chr(x)',
    '}',
  ],
  scadRotateAny: [
    '// OpenSCAD rotate(a) where a may be a number (around Z) or a list [x, y, z]',
    'func scadRotateAny(a) {',
    '    isList(a) ? scadRotate(a.count > 0 ? a[0] : 0, a.count > 1 ? a[1] : 0, a.count > 2 ? a[2] : 0)',
    '        : scadRotate(0, 0, a)',
    '}',
  ],
  scadFlat: [
    '// joins a list of lists into one list (OpenSCAD list comprehensions)',
    'func scadFlat(lists, i = 0) {',
    '    i >= lists.count ? [] : concat(lists[i], scadFlat(lists, i + 1))',
    '}',
  ],
  scadLookup: [
    '// OpenSCAD lookup(key, [[k, v], ...]): linear interpolation in a table',
    'func scadLookup(key, table, i = 0) {',
    '    key <= table[0][0] ? table[0][1]',
    '        : i >= table.count - 1 ? table[table.count - 1][1]',
    '        : key <= table[i + 1][0] ? table[i][1] + (key - table[i][0]) / (table[i + 1][0] - table[i][0]) * (table[i + 1][1] - table[i][1])',
    '        : scadLookup(key, table, i + 1)',
    '}',
  ],
};

// ---- the converter ------------------------------------------------------------------------------

interface LibOut { alias: string; file: string; mods: Map<string, CallableInfo>; funcs: Map<string, CallableInfo> }

class Converter {
  issues: (ScadIssue & { owner?: CallableInfo | null })[] = [];
  /** The top-level module/function being converted (null: the model itself), for "is this code used?". */
  owner: CallableInfo | null = null;
  edges = new Map<CallableInfo | null, Set<CallableInfo>>();
  paramSlots: ParamInfo[] = [];
  private renders: { file: string; render: (reach: Set<CallableInfo>) => string }[] = [];
  out: Record<string, string> = {};
  missing = new Set<string>();
  params: string[] = [];
  /** An include/use file is missing or unconvertible: follow-on "unknown module" errors would only add noise. */
  depsFailed = false;
  private parsed = new Map<string, { prog: Stmt[]; comments: SComment[] } | null>();
  private libs = new Map<string, LibOut | null>();
  private outNames = new Set<string>();
  /** A function literal was refused, so calls through variables are not reported again as unknown functions. */
  funcLiteralSeen = false;
  private warnedOnce = new Set<string>();

  constructor(public opts: ScadConvertOptions) {}

  issue(severity: 'error' | 'warning', message: string, file: string, line: number | null): void {
    if (this.issues.some((i) => i.message === message && i.file === file && i.line === line)) return;
    this.issues.push({ severity, message, file, line, owner: this.owner });
  }

  uses(target: CallableInfo): void {
    const t = target.self ?? target;
    let set = this.edges.get(this.owner);
    if (!set) { set = new Set(); this.edges.set(this.owner, set); }
    set.add(t);
  }

  reachable(): Set<CallableInfo> {
    const seen = new Set<CallableInfo>();
    const todo: (CallableInfo | null)[] = [null];
    while (todo.length) {
      const n = todo.pop()!;
      for (const t of this.edges.get(n) ?? []) if (!seen.has(t)) { seen.add(t); todo.push(t); }
    }
    return seen;
  }
  warnOnce(key: string, message: string, file: string, line: number | null): void {
    if (this.warnedOnce.has(key)) return;
    this.warnedOnce.add(key);
    this.issue('warning', message, file, line);
  }

  parse(key: string): { prog: Stmt[]; comments: SComment[] } | null {
    if (this.parsed.has(key)) return this.parsed.get(key)!;
    let r: { prog: Stmt[]; comments: SComment[] } | null = null;
    try {
      r = parseScad(this.opts.files[key]);
    } catch (e) {
      if (e instanceof ScadSyntaxError) this.issue('error', `syntax error: ${e.message}`, displayName(key), e.pos.line);
      else throw e;
    }
    this.parsed.set(key, r);
    return r;
  }

  outName(key: string, ext = '.forma'): string {
    let base = displayName(key).replace(/\.scad$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'model';
    let name = base + ext;
    let k = 2;
    while (this.outNames.has(name)) name = `${base}_${k++}${ext}`;
    this.outNames.add(name);
    return name;
  }

  /** Resolves an include/use path; reports a clear error when it can't. */
  resolve(fromKey: string, path: string, kind: 'include' | 'use', line: number): string | null {
    const lib = libraryOf(path);
    if (lib && lib.base === null) {
      this.depsFailed = true;
      this.issue('error', `uses the ${lib.name} library (${kind} <${path}>). ${lib.why}, so it can't be converted.`
        + (lib.alternative ? ` ${lib.alternative}.` : ''), displayName(fromKey), line);
      return null;
    }
    for (const cand of includeCandidates(fromKey, path)) {
      if (Object.prototype.hasOwnProperty.call(this.opts.files, cand)) return cand;
    }
    // dropped files: match by file name anywhere in the project
    const base = path.replace(/\\/g, '/').split('/').pop()!;
    const byName = Object.keys(this.opts.files).filter((k) => k.replace(/\\/g, '/').split('/').pop() === base);
    if (byName.length === 1) return byName[0];
    this.missing.add(path);
    this.depsFailed = true;
    this.issue('error', `${kind} <${path}>: the file was not found. Add it next to the model (drop all the files together, or a .zip).`,
      displayName(fromKey), line);
    return null;
  }

  /** Inlines include <...> files (textual, as in OpenSCAD) and collects use <...> files. */
  expand(key: string, stack: string[], uses: { key: string; line: number }[], fileOf: Map<Stmt, string>): Stmt[] {
    const p = this.parse(key);
    if (!p) return [];
    const out: Stmt[] = [];
    for (const s of p.prog) {
      if (s.k === 'include') {
        const k = this.resolve(key, s.path, 'include', s.pos.line);
        if (!k) continue;
        if (stack.includes(k)) {
          this.issue('error', `include <${s.path}> includes itself in a loop`, displayName(key), s.pos.line);
          continue;
        }
        out.push(...this.expand(k, [...stack, k], uses, fileOf));
      } else if (s.k === 'use') {
        const k = this.resolve(key, s.path, 'use', s.pos.line);
        if (k && !uses.some((u) => u.key === k)) uses.push({ key: k, line: s.pos.line });
      } else {
        fileOf.set(s, key);
        out.push(s);
      }
    }
    return out;
  }

  run(): ScadConvertResult {
    const main = this.opts.main;
    const mainOut = this.outName(main);
    if (!Object.prototype.hasOwnProperty.call(this.opts.files, main)) {
      this.issue('error', 'the main file is missing', displayName(main), null);
    } else {
      const fc = new FileConv(this, main, false, mainOut);
      const render = fc.convert();
      if (render) this.renders.push({ file: mainOut, render });
    }
    // only problems in code the model really uses count (big include files often have unused parts)
    const reach = this.reachable();
    for (const r of this.renders) this.out[r.file] = r.render(reach);
    const issues: ScadIssue[] = this.issues
      .filter((i) => !i.owner || reach.has(i.owner))
      .map(({ owner: _o, ...i }) => i);
    const ok = !issues.some((i) => i.severity === 'error');
    issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
    const order = [mainOut, ...Object.keys(this.out).filter((k) => k !== mainOut)];
    const files: Record<string, string> = {};
    if (ok) for (const k of order) if (this.out[k] !== undefined) files[k] = this.out[k];
    return { ok, main: mainOut, files, issues, params: this.params, missing: [...this.missing] };
  }

  /** Converts a use <...> library into its own Forma file (once). */
  library(key: string, line: number, from: string): LibOut | null {
    if (this.libs.has(key)) {
      const l = this.libs.get(key);
      if (l === null) this.issue('error', `use <${displayName(key)}>: libraries use each other in a loop`, displayName(from), line);
      return l ?? null;
    }
    this.libs.set(key, null);
    const file = this.outName(key);
    const fc = new FileConv(this, key, true, file);
    const saved = this.owner;
    this.owner = null;
    const render = fc.convert();
    this.owner = saved;
    if (!render) return null;
    this.renders.push({ file, render });
    const lib: LibOut = { alias: '', file, mods: fc.fileScope.mods, funcs: fc.fileScope.funcs };
    this.libs.set(key, lib);
    return lib;
  }
}

function displayName(key: string): string {
  const k = key.replace(/[?#].*$/, '');
  const name = k.replace(/\\/g, '/').split('/').filter(Boolean).pop() || key;
  try { return decodeURIComponent(name); } catch { return name; }
}

/** Which helper functions each top-level declaration needs (so unused ones can be left out). */
class HelperUse {
  private by = new Map<string, Set<CallableInfo | null>>();
  constructor(private f: { c: Converter }) {}
  add(h: string): void {
    let s = this.by.get(h);
    if (!s) { s = new Set(); this.by.set(h, s); }
    s.add(this.f.c.owner);
  }
  delete(h: string): void { this.by.delete(h); }
  used(h: string, reach: Set<CallableInfo>): boolean {
    const s = this.by.get(h);
    if (!s) return false;
    for (const o of s) if (o === null || reach.has(o) || o.inMain) return true;
    return false;
  }
}

// One OpenSCAD file (with its includes) → one Forma file.
class FileConv {
  fileScope = new Scope(null, 'file');
  helpers = new HelperUse(this);
  file: string; // display name of the file being converted (changes inside included parts)
  private fileOf = new Map<Stmt, string>();
  private libsUsed: { alias: string; lib: LibOut }[] = [];
  private segName: string | null = null;
  private timeName: string | null = null;

  constructor(public c: Converter, private key: string, private isLib: boolean, private outFile: string) {
    this.file = displayName(key);
  }

  err(msg: string, pos: SPos | null): void { this.c.issue('error', msg, this.file, pos ? pos.line : null); }
  warn(msg: string, pos: SPos | null): void { this.c.issue('warning', msg, this.file, pos ? pos.line : null); }
  warnOnce(k: string, msg: string, pos: SPos | null): void { this.c.warnOnce(this.outFile + ':' + k, msg, this.file, pos ? pos.line : null); }

  convert(): ((reach: Set<CallableInfo>) => string) | null {
    const uses: { key: string; line: number }[] = [];
    const prog = this.c.expand(this.key, [this.key], uses, this.fileOf);
    if (this.c.parse(this.key) === null) return null;
    for (const u of uses) {
      const lib = this.c.library(u.key, u.line, this.key);
      if (!lib) continue;
      const alias = this.alloc(this.fileScope, ident(lib.file.replace(/\.forma$/, '')));
      this.libsUsed.push({ alias, lib });
    }

    const scope = this.fileScope;
    const body = this.isLib ? prog.filter((s) => s.k === 'assign' || s.k === 'module' || s.k === 'function') : prog;
    const declParts: { info: CallableInfo; lines: string[] }[] = [];
    const { letLines, pieces } = this.scopeBody(body, scope, true, declParts);
    if (!this.isLib && !pieces.length && !this.c.depsFailed) {
      this.err("this file doesn't create any shapes (it only defines modules and functions, like a library). "
        + 'Open the file that uses it instead.', null);
    }
    const geo = this.linesOf(pieces);
    const head = this.header(prog);
    return (reach) => this.render(reach, head, declParts, letLines, geo);
  }

  private render(reach: Set<CallableInfo>, head: string[], declParts: { info: CallableInfo; lines: string[] }[],
    letLines: string[], geo: string[]): string {
    const lines: string[] = [];
    lines.push(...head);
    for (const { alias, lib } of this.libsUsed) lines.push(`import "${lib.file}" as ${alias}`);
    if (this.libsUsed.length) lines.push('');
    const paramLines = this.isLib ? [] : this.paramLines;
    if (paramLines.length) lines.push(...paramLines, '');
    // unused declarations: keep the main file's own ones (unless they can't be converted), drop library parts
    const keep = (d: { info: CallableInfo }) => reach.has(d.info) || (d.info.inMain && !this.c.issues.some((i) => i.owner === d.info && i.severity === 'error'));
    const kept = declParts.filter(keep);
    for (const d of declParts) {
      if (!keep(d) && d.info.inMain) {
        this.c.issues.push({ severity: 'warning', file: this.file, line: d.info.decl ? d.info.decl.pos.line : null, owner: null,
          message: `${d.info.kind} '${(d.info.decl as any)?.name}' is not used by the model and can't be converted, so it was left out` });
      }
    }
    const helperLines: string[] = [];
    for (const h of Object.keys(HELPERS)) if (this.helpers.used(h, reach)) helperLines.push(...HELPERS[h], '');
    if (helperLines.length) lines.push('// ---- helpers added by the OpenSCAD converter ----', '', ...helperLines);
    for (const d of kept) lines.push(...d.lines, '');
    if (letLines.length) lines.push(...letLines, '');
    if (!this.isLib) {
      const scale = UNIT_SCALE[this.c.opts.units ?? 'mm'];
      if (scale !== 1) {
        lines.push(`// The original model is in ${this.c.opts.units === 'inch' ? 'inches' : 'centimetres'}; Forma works in millimetres.`);
        lines.push('Union {', ...indent(geo), `}.scale(${fmtNum(scale)})`);
      } else {
        lines.push(...geo);
      }
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    // parameters that some call leaves out get OpenSCAD's undef as their default
    const text = lines.join('\n').replace(/\u0001(\d+)\u0001/g, (_m, n) => (this.c.paramSlots[Number(n)].omitted ? ' = .undef' : ''));
    return text + '\n';
  }

  private header(prog: Stmt[]): string[] {
    const out: string[] = [];
    const parsed = this.c.parse(this.key);
    if (this.isLib) {
      out.push(`// Converted from the OpenSCAD library ${this.file} (used by the main model).`);
    } else {
      out.push('// Converted from OpenSCAD by Forma: https://ivanmakhnyk.github.io/formacad/openscad.html');
      if (this.c.opts.source) out.push(`// Source: ${this.c.opts.source.replace(/\s+/g, ' ')}`);
      out.push('// Check the license of the original model before you share or sell it.');
    }
    // keep the original file's opening comment (title, author, license)
    if (parsed) {
      const firstLine = prog.length ? Math.min(...prog.filter((s) => this.fileOf.get(s) === this.key).map((s) => s.pos.line)) : Infinity;
      const lead: SComment[] = [];
      for (const cm of parsed.comments) {
        if (cm.endLine >= firstLine - 1 || /^\s*\[.*\]\s*$/.test(cm.text)) break;
        lead.push(cm);
      }
      if (lead.length) {
        out.push('//');
        for (const cm of lead.slice(0, 40)) {
          for (const l of cm.text.split('\n')) {
            const t = l.replace(/^\s*\*?\s?/, '').replace(/\s+$/, '');
            out.push(t ? '// ' + t : '//');
          }
        }
      }
    }
    out.push('');
    return out;
  }

  // ---- names ----

  reserved(n: string): boolean {
    return FORMA_KEYWORDS.includes(n) || FORMA_BUILTINS.includes(n) || Object.prototype.hasOwnProperty.call(HELPERS, n);
  }

  alloc(scope: Scope, desired: string): string {
    let n = desired;
    while (this.reserved(n) || scope.defined.has(n)) n += '_';
    scope.defined.add(n);
    return n;
  }

  // ---- scopes ----

  private paramLines: string[] = [];

  /**
   * Registers a scope's assignments, modules and functions, then emits:
   * declarations (components/funcs), lets, and the geometry pieces.
   */
  scopeBody(stmts: Stmt[], scope: Scope, isFile = false, declParts: { info: CallableInfo; lines: string[] }[] | null = null): { declLines: string[]; letLines: string[]; pieces: Piece[] } {
    // pass 1: register declarations (hoisted in OpenSCAD)
    const assigns = new Map<string, Stmt & { k: 'assign' }>();
    const order: string[] = [];
    for (const s of stmts) {
      if (s.k === 'module') this.registerCallable(s, scope);
      else if (s.k === 'function') this.registerCallable(s, scope);
      else if (s.k === 'assign') {
        if (assigns.has(s.name)) {
          if (!s.name.startsWith('$')) {
            this.warn(`'${s.name}' is assigned more than once; OpenSCAD uses the last value (from line ${s.pos.line})`, assigns.get(s.name)!.pos);
          }
        } else order.push(s.name);
        assigns.set(s.name, s);
      }
    }
    // pass 2: register variables (all assignments of a scope are visible to its whole body)
    const shadowed = new Map<string, VarInfo | null>();
    for (const name of order) {
      const s = assigns.get(name)!;
      shadowed.set(name, scope.findVar(name));
      if (name === '$fa' || name === '$fs' || /^\$vp[rtdf]$/.test(name) || name === '$t') continue;
      if (name === '$fn' && this.c.opts.segments === 'quality') continue;
      const desired = name === '$fn' ? 'segments' : ident(name);
      const forma = this.alloc(scope, desired);
      const v: VarInfo = { forma, ty: this.ty(s.e, scope) };
      if (s.e.k === 'num') v.lit = s.e.v;
      scope.vars.set(name, v);
    }

    const declLines: string[] = [];
    for (const s of stmts) {
      if (s.k === 'module' || s.k === 'function') {
        const info = (s.k === 'module' ? scope.mods : scope.funcs).get(s.name)!;
        if (info.decl !== s) continue; // defined twice: the last one wins
        const saved = this.c.owner;
        if (declParts) this.c.owner = info;
        this.withFile(s, () => {
          const lines = s.k === 'module' ? this.moduleLines(s, scope) : this.functionLines(s, scope);
          if (declParts) declParts.push({ info, lines });
          else declLines.push(...lines, '');
        });
        this.c.owner = saved;
      }
    }

    // customizer params (main file, top level, before the first module/function declaration)
    const letLines: string[] = [];
    const custom = isFile && !this.isLib ? this.customizer(stmts) : new Map<string, string[]>();
    for (const name of order) {
      const s = assigns.get(name)!;
      if (name === '$fa' || name === '$fs' || /^\$vp[rtdf]$/.test(name)) {
        this.warnOnce(name, `${name} is ignored: Forma picks the number of segments from its quality setting (Draft, Normal, Fine)`, s.pos);
        continue;
      }
      if (name === '$t') { this.warnOnce('$t', '$t (animation time) is ignored', s.pos); continue; }
      if (name === '$fn' && this.c.opts.segments === 'quality') continue;
      const v = scope.vars.get(name)!;
      this.withFile(s, () => {
        // the right side sees the previous meaning of the name (e.g. a module parameter)
        const prev = shadowed.get(name) ?? null;
        const own = scope.vars.get(name)!;
        if (prev) scope.vars.set(name, prev); else scope.vars.delete(name);
        const code = this.ex(s.e, scope)[0];
        scope.vars.set(name, own);
        const cl = custom.get(name);
        if (cl) {
          // params go to the top of the file, before the code that uses them
          this.paramLines.push(...cl.slice(0, -1), cl[cl.length - 1].replace('$NAME', v.forma).replace('$VALUE', code));
          this.c.params.push(v.forma);
        } else {
          letLines.push(`let ${v.forma} = ${code}`);
        }
      });
    }

    const pieces: Piece[] = [];
    for (const s of stmts) {
      if (s.k === 'assign' || s.k === 'module' || s.k === 'function') continue;
      this.withFile(s, () => pieces.push(...this.stmtPieces(s, scope)));
    }
    return { declLines, letLines, pieces };
  }

  private withFile(s: Stmt, f: () => void): void {
    const k = this.fileOf.get(s);
    if (!k) { f(); return; }
    const prev = this.file;
    this.file = displayName(k);
    try { f(); } finally { this.file = prev; }
  }

  registerCallable(s: Stmt & { k: 'module' | 'function' }, scope: Scope): void {
    const isMod = s.k === 'module';
    const table = isMod ? scope.mods : scope.funcs;
    if (table.has(s.name)) {
      this.warn(`${s.k} '${s.name}' is defined twice; the last one is used`, s.pos);
    }
    const forma = this.alloc(scope, isMod ? pascal(s.name) : ident(s.name));
    const fparams: ParamInfo[] = [];
    const used = new Set<string>();
    for (const p of s.params) {
      let n = ident(p.name);
      while (this.reserved(n) || used.has(n)) n += '_';
      used.add(n);
      const pi: ParamInfo = { scad: p.name, forma: n, hasDefault: p.def !== null, slot: this.c.paramSlots.length };
      this.c.paramSlots.push(pi);
      fparams.push(pi);
    }
    const info: CallableInfo = { forma, params: fparams, lib: null, kind: isMod ? 'module' : 'function', decl: s };
    info.self = info;
    info.inMain = !this.isLib && (this.fileOf.get(s) ?? this.key) === this.key;
    table.set(s.name, info);
  }

  // ---- modules and functions ----

  moduleLines(s: Stmt & { k: 'module' }, scope: Scope): string[] {
    const info = scope.mods.get(s.name)!;
    const inner = new Scope(scope, 'module', s.name);
    const head = this.paramList(s.params, info.params, inner, scope);
    const { declLines, letLines, pieces } = this.scopeBody(s.body, inner);
    const body = [...declLines, ...letLines, ...this.linesOf(pieces)];
    while (body.length && body[body.length - 1] === '') body.pop();
    if (!pieces.length) {
      this.warn(`module '${s.name}' creates no shapes; Forma components must create at least one`, s.pos);
    }
    return [`component ${info.forma}(${head}) {`, ...indent(body), '}'];
  }

  functionLines(s: Stmt & { k: 'function' }, scope: Scope): string[] {
    const info = scope.funcs.get(s.name)!;
    const inner = new Scope(scope, 'function');
    const head = this.paramList(s.params, info.params, inner, scope);
    const body: string[] = [];
    let e: Expr = s.body;
    for (;;) {
      if (e.k === 'let') {
        for (const a of e.assigns) {
          const code = this.ex(a.e, inner)[0];
          const n = this.alloc(inner, ident(a.name));
          inner.vars.set(a.name, { forma: n, ty: this.ty(a.e, inner) });
          body.push(`let ${n} = ${code}`);
        }
        e = e.body;
      } else if (e.k === 'assert' && e.body) {
        body.push(this.assertLine(e.args, inner));
        e = e.body;
      } else if (e.k === 'echo' && e.body) {
        body.push(this.printLine(e.args, inner));
        e = e.body;
      } else break;
    }
    const ret = this.ex(e, inner)[0];
    body.push(body.length ? `return ${ret}` : ret);
    return [`func ${info.forma}(${head}) {`, ...indent(body), '}'];
  }

  private paramList(params: Param[], infos: ParamInfo[], inner: Scope, outer: Scope): string {
    return params.map((p, i) => {
      const fi = infos[i];
      inner.defined.add(fi.forma);
      let txt = fi.forma;
      if (p.def) {
        // defaults may refer to earlier parameters
        txt += ' = ' + this.ex(p.def, inner)[0];
      } else {
        txt += `\u0001${fi.slot}\u0001`;
      }
      inner.vars.set(p.name, { forma: fi.forma, ty: p.def ? this.ty(p.def, outer) : 'unknown', lit: p.def && p.def.k === 'num' ? p.def.v : undefined, param: true });
      return txt;
    }).join(', ');
  }

  private assertLine(args: Arg[], scope: Scope): string {
    if (!args.length) return 'assert(true)';
    const cond = this.cond(args[0].e, scope);
    const msg = args[1] ? this.ex(args[1].e, scope)[0] : fmtStr('assertion failed');
    return `assert(${cond}, ${msg})`;
  }

  private printLine(args: Arg[], scope: Scope): string {
    const parts: string[] = [];
    for (const a of args) {
      if (a.name) parts.push(fmtStr(a.name + ' ='));
      parts.push(this.ex(a.e, scope)[0]);
    }
    return `print(${parts.join(', ')})`;
  }

  // ---- customizer ----

  private customizer(stmts: Stmt[]): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const parsed = this.c.parse(this.key);
    if (!parsed) return out;
    const comments = parsed.comments;
    const mainStmts = stmts.filter((s) => this.fileOf.get(s) === this.key);
    const firstDecl = mainStmts.find((s) => s.k === 'module' || s.k === 'function');
    const limit = firstDecl ? firstDecl.pos.line : Infinity;
    const counts = new Map<string, number>();
    for (const s of mainStmts) if (s.k === 'assign') counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
    const groups = comments.filter((cm) => cm.block && /^\s*\[[^\]]+\]\s*$/.test(cm.text))
      .map((cm) => ({ line: cm.line, name: cm.text.trim().slice(1, -1).trim() }));
    let lastGroup: string | null = null;
    for (const s of mainStmts) {
      if (s.k !== 'assign' || s.pos.line > limit || s.name.startsWith('$') || counts.get(s.name)! > 1) continue;
      const g = groups.filter((gr) => gr.line < s.pos.line).pop();
      const group = g ? g.name : null;
      if (group && /^hidden$/i.test(group)) continue;
      const lit = literalValue(s.e);
      if (lit === undefined || Array.isArray(lit)) continue;
      const lines: string[] = [];
      if (group && group !== lastGroup && !/^global$/i.test(group)) lines.push(`// ---- ${group} ----`);
      lastGroup = group;
      const above = comments.find((cm) => !cm.block && !cm.trailing && cm.line === s.pos.line - 1);
      const trailing = comments.find((cm) => cm.trailing && cm.line === s.endLine);
      let constraint = '';
      let note = '';
      let desc = above ? above.text.trim() : '';
      if (trailing) {
        const t = trailing.text.trim();
        const m = /^\[(.*)\]$/.exec(t);
        if (m) {
          const r = this.annotation(m[1], lit, s);
          constraint = r.constraint;
          note = r.note;
        } else if (!desc) desc = t;
      }
      if (desc) lines.push('// ' + desc);
      lines.push(`param $NAME = $VALUE${constraint}${note ? '   // ' + note : ''}`);
      out.set(s.name, lines);
    }
    return out;
  }

  private annotation(inner: string, lit: number | string | boolean, s: Stmt): { constraint: string; note: string } {
    const none = { constraint: '', note: '' };
    if (typeof lit === 'boolean') return none;
    const items = splitTopLevel(inner);
    const num = (t: string) => (/^\s*-?(\d+\.?\d*|\.\d+)\s*$/.test(t) ? parseFloat(t) : NaN);
    if (items.length === 1 && typeof lit === 'number' && !/[A-Za-z"]/.test(items[0])) {
      const parts = items[0].split(':').map(num);
      if (parts.some(Number.isNaN)) return none;
      let lo: number, hi: number, step: number | null = null;
      if (parts.length === 1) { lo = 0; hi = parts[0]; }
      else if (parts.length === 2) { [lo, hi] = parts; }
      else if (parts.length === 3) { [lo, step, hi] = parts; }
      else return none;
      if (!(lo < hi) || lit < lo || lit > hi || (step !== null && !(step > 0))) {
        this.warn(`the Customizer range [${inner}] for '${(s as any).name}' doesn't fit its value, so no slider limits were set`, s.pos);
        return none;
      }
      return { constraint: ` in ${fmtNum(lo)}...${fmtNum(hi)}${step !== null ? ', step: ' + fmtNum(step) : ''}`, note: '' };
    }
    // a list of choices, optionally "value:label"
    const values: string[] = [];
    const labels: string[] = [];
    for (const it of items) {
      const t = it.trim();
      const ci = t.indexOf(':');
      const v = ci >= 0 ? t.slice(0, ci).trim() : t;
      const label = ci >= 0 ? t.slice(ci + 1).trim() : '';
      if (typeof lit === 'number') {
        const n = num(v);
        if (Number.isNaN(n)) return none;
        values.push(fmtNum(n));
      } else {
        values.push(fmtStr(v.replace(/^"(.*)"$/, '$1')));
      }
      if (label) labels.push(`${v.replace(/^"(.*)"$/, '$1')} = ${label}`);
    }
    if (!values.length) return none;
    const current = typeof lit === 'number' ? fmtNum(lit) : fmtStr(lit);
    if (!values.includes(current)) return none;
    return { constraint: ` in [${values.join(', ')}]`, note: labels.join(', ') };
  }

  // ---- statements → geometry pieces ----

  stmtPieces(s: Stmt, scope: Scope): Piece[] {
    switch (s.k) {
      case 'empty': return [];
      case 'block': {
        const hasDecl = s.body.some((x) => x.k === 'assign' || x.k === 'module' || x.k === 'function');
        if (!hasDecl) return s.body.flatMap((x) => this.stmtPieces(x, scope));
        return [this.unionBlock(s.body, scope)];
      }
      case 'assign':
      case 'module':
      case 'function':
        this.warn(`a ${s.k === 'assign' ? 'variable' : s.k} defined here (not inside { }) is ignored`, s.pos);
        return [];
      case 'include':
      case 'use':
        this.err(`${s.k} <${s.path}> must be at the top of the file`, s.pos);
        return [];
      case 'if': return this.mods(this.ifPieces(s, scope), s.mods, s.pos);
      case 'for': {
        const lines = this.forLines(s.assigns, s.body, scope, (inner) => this.blockLines([s.body], inner));
        const body = this.bodyInfo([s.body], scope);
        return this.mods([{ t: 'stmt', lines, moved: body.moved, is2d: body.is2d }], s.mods, s.pos);
      }
      case 'intersection_for': {
        const lines = this.forLines(s.assigns, s.body, scope, (inner) => {
          const { declLines, letLines, pieces } = this.scopeBody(this.asList(s.body), inner);
          const p = this.toExpr(pieces);
          return [...declLines, ...letLines, ...(p ? this.codeOf(p).split('\n') : [])];
        });
        const body = this.bodyInfo([s.body], scope);
        return this.mods([this.exprPiece(['Intersection {', ...indent(lines), '}'].join('\n'), false, body.is2d)], s.mods, s.pos);
      }
      case 'let': {
        const inner = new Scope(scope, 'block');
        const lets: string[] = [];
        for (const a of s.assigns) {
          const code = this.ex(a.e, inner)[0];
          const n = this.alloc(inner, ident(a.name));
          inner.vars.set(a.name, { forma: n, ty: this.ty(a.e, inner) });
          lets.push(`let ${n} = ${code}`);
        }
        const { declLines, letLines, pieces } = this.scopeBody(this.asList(s.body), inner);
        const body = [...lets, ...declLines, ...letLines, ...this.linesOf(pieces)];
        const info = this.info(pieces);
        return this.mods([this.exprPiece(['Union {', ...indent(body), '}'].join('\n'), info.moved, info.is2d)], s.mods, s.pos);
      }
      case 'inst': return this.instPieces(s, scope);
    }
  }

  private asList(s: Stmt): Stmt[] { return s.k === 'block' ? s.body : [s]; }

  private bodyInfo(stmts: Stmt[], scope: Scope): { moved: boolean; is2d: boolean | null } {
    let moved = false, is2d: boolean | null = null;
    for (const s of stmts) {
      const r = this.analyze(s, scope, new Set());
      moved = moved || r.moved;
      if (is2d === null) is2d = r.is2d;
    }
    return { moved, is2d };
  }

  /** Static guess: may the shape's origin be moved (pos ≠ 0), and is it 2D? */
  analyze(s: Stmt, scope: Scope, seen: Set<string>): { moved: boolean; is2d: boolean | null } {
    const r = (moved: boolean, is2d: boolean | null) => ({ moved, is2d });
    switch (s.k) {
      case 'block': case 'let': case 'for': case 'intersection_for': {
        const body = s.k === 'block' ? s.body : [s.body];
        let moved = false, is2d: boolean | null = null;
        const geo = body.filter((x) => !['assign', 'module', 'function', 'empty'].includes(x.k));
        for (const x of geo) {
          const a = this.analyze(x, scope, seen);
          moved = moved || a.moved;
          if (is2d === null) is2d = a.is2d;
        }
        return r(s.k === 'intersection_for' ? false : moved, is2d);
      }
      case 'if': {
        const a = this.analyze(s.then, scope, seen);
        const b = s.else ? this.analyze(s.else, scope, seen) : { moved: false, is2d: null };
        return r(a.moved || b.moved, a.is2d ?? b.is2d);
      }
      case 'inst': {
        const n = s.name;
        const childA = () => (s.child ? this.analyze(s.child, scope, seen) : { moved: false, is2d: null as boolean | null });
        if (['circle', 'polygon', 'text'].includes(n)) return r(false, true);
        if (n === 'square') return r(true, true);
        if (n === 'cube') return r(true, false);
        if (['sphere', 'cylinder', 'polyhedron', 'surface'].includes(n)) return r(false, false);
        if (n === 'import') return r(false, null);
        if (['linear_extrude', 'rotate_extrude'].includes(n)) return r(false, false);
        if (['projection'].includes(n)) return r(false, true);
        if (['offset'].includes(n)) return r(false, true);
        if (['difference', 'intersection', 'hull'].includes(n)) return r(false, childA().is2d);
        if (n === 'translate') return r(true, childA().is2d);
        if (n === 'children') return r(true, null);
        const user = scope.findMod(n);
        if (user && user.decl && !user.lib) {
          if (seen.has(n)) return r(true, null);
          seen.add(n);
          const body = (user.decl as Stmt & { k: 'module' }).body;
          const res = this.analyze({ k: 'block', body, pos: s.pos }, scope, seen);
          seen.delete(n);
          return res;
        }
        if (user || this.lookupModule(n, scope)) return r(true, null);
        return childA();
      }
      default: return r(false, null);
    }
  }

  private unionBlock(body: Stmt[], scope: Scope): Piece {
    const inner = new Scope(scope, 'block');
    const { declLines, letLines, pieces } = this.scopeBody(body, inner);
    const lines = [...declLines, ...letLines, ...this.linesOf(pieces)];
    const info = this.info(pieces);
    return this.exprPiece(['Union {', ...indent(lines), '}'].join('\n'), info.moved, info.is2d);
  }

  private blockLines(stmts: Stmt[], inner: Scope): string[] {
    const body = stmts.length === 1 && stmts[0].k === 'block' ? stmts[0].body : stmts;
    const { declLines, letLines, pieces } = this.scopeBody(body, inner);
    const out = [...declLines, ...letLines, ...this.linesOf(pieces)];
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  }

  private ifPieces(s: Stmt & { k: 'if' }, scope: Scope): Piece[] {
    const lines: string[] = [];
    let cur: Stmt & { k: 'if' } = s;
    let first = true;
    for (;;) {
      const cond = this.cond(cur.cond, scope);
      const thenLines = this.blockLines([cur.then], new Scope(scope, 'block'));
      if (first) lines.push(`if ${cond} {`); else lines[lines.length - 1] = `} else if ${cond} {`;
      lines.push(...indent(thenLines), '}');
      first = false;
      if (cur.else && cur.else.k === 'if' && !cur.else.mods) { cur = cur.else; continue; }
      if (cur.else) {
        const elseLines = this.blockLines([cur.else], new Scope(scope, 'block'));
        lines[lines.length - 1] = '} else {';
        lines.push(...indent(elseLines), '}');
      }
      break;
    }
    const info = this.bodyInfo([s], scope);
    return [{ t: 'stmt', lines, moved: info.moved, is2d: info.is2d }];
  }

  private forLines(assigns: Assign[], body: Stmt, scope: Scope, inner: (s: Scope) => string[], loopVars: string[] = []): string[] {
    if (!assigns.length) return inner(new Scope(scope, 'block'));
    const [a, ...rest] = assigns;
    if (this.isScalarStep(a, loopVars, scope)) {
      // for (i = [0:n], a = i * 10): a single value is "looped" once, like a let
      const code = this.ex(a.e, scope)[0];
      const v = this.alloc(scope, ident(a.name));
      scope.vars.set(a.name, { forma: v, ty: this.ty(a.e, scope) });
      return [`let ${v} = ${code}`, ...this.forLines(rest, body, scope, inner, [...loopVars, a.name])];
    }
    const seq = this.seqCode(a.e, scope, false);
    const sc = new Scope(scope, 'block');
    const v = this.alloc(sc, ident(a.name));
    sc.vars.set(a.name, { forma: v, ty: this.elemTy(a.e, scope) });
    const innerLines = this.forLines(rest, body, sc, inner, [...loopVars, a.name]);
    return [`for ${v} in ${seq} {`, ...indent(innerLines), '}'];
  }

  /** A later for-assignment that computes one value from the loop variables before it. */
  private isScalarStep(a: Assign, loopVars: string[], scope: Scope): boolean {
    if (!loopVars.length || a.e.k === 'range' || a.e.k === 'vec') return false;
    const t = this.ty(a.e, scope);
    if (t === 'list' || t === 'matrix' || t === 'range') return false;
    if (t === 'num' || t === 'bool' || t === 'str') return true;
    return usesNames(a.e, loopVars) && a.e.k !== 'id';
  }

  private elemTy(e: Expr, scope: Scope): Ty {
    if (e.k === 'range') return 'num';
    if (e.k === 'vec' && e.items.length && e.items.every((x) => x.k === 'num')) return 'num';
    if (e.k === 'vec' && e.items.length && e.items.every((x) => x.k === 'vec')) return 'list';
    void scope;
    return 'unknown';
  }

  private mods(pieces: Piece[], mods: string, pos: SPos): Piece[] {
    if (!mods) return pieces;
    if (mods.includes('*')) return [];
    if (mods.includes('!')) this.warnOnce('!', "the '!' modifier (show only this part) is ignored; the whole model is converted", pos);
    if (mods.includes('#')) this.warnOnce('#', "the '#' modifier (highlight) is ignored", pos);
    if (mods.includes('%')) {
      return pieces.map((p) => {
        const e = p.t === 'expr' ? p : this.toExpr([p])!;
        return { ...e, post: e.post + '.layer(.reference)' };
      });
    }
    return pieces;
  }

  // ---- pieces ----

  exprPiece(base: string, moved: boolean, is2d: boolean | null): ExprPiece {
    return { t: 'expr', base, tl: null, tail: '', post: '', moved, is2d };
  }

  codeOf(p: ExprPiece): string {
    let at = '';
    if (p.tl) {
      const [x, y, z] = p.tl.map((v) => (Math.abs(v) < 1e-9 ? 0 : v));
      const parts: string[] = [];
      if (x) parts.push(`x: ${fmtNum(x)}`);
      if (y) parts.push(`y: ${fmtNum(y)}`);
      if (z && p.is2d !== true) parts.push(`z: ${fmtNum(z)}`);
      if (parts.length) at = `.at(${parts.join(', ')})`;
    }
    return p.base + at + p.tail + p.post;
  }

  info(pieces: Piece[]): { moved: boolean; is2d: boolean | null } {
    const is2d = pieces.map((p) => p.is2d).find((v) => v !== null) ?? null;
    const allExpr = pieces.every((p) => p.t === 'expr');
    const moved = pieces.length >= 2 && allExpr ? false : pieces.some((p) => effMoved(p));
    return { moved, is2d };
  }

  toExpr(pieces: Piece[]): ExprPiece | null {
    if (!pieces.length) return null;
    if (pieces.length === 1 && pieces[0].t === 'expr') return pieces[0];
    const info = this.info(pieces);
    return this.exprPiece(['Union {', ...indent(this.linesOf(pieces)), '}'].join('\n'), info.moved, info.is2d);
  }

  linesOf(pieces: Piece[]): string[] {
    const out: string[] = [];
    for (const p of pieces) {
      if (p.t === 'expr') out.push(...this.codeOf(p).split('\n'));
      else out.push(...p.lines);
    }
    return out;
  }

  /** Applies an OpenSCAD linear transform (around the world origin). */
  linear(p: ExprPiece, m: M3 | null, method: string, matrixExpr: () => string = () => ''): ExprPiece {
    if (method === '') return p;
    if (p.tail === '' && !p.moved) {
      if (m) return { ...p, base: p.base + method, tl: p.tl ? matVec(m, p.tl) : null };
      if (!p.tl) return { ...p, base: p.base + method };
    }
    return { ...p, tail: p.tail + `.transform(matrix: ${m ? matrixCode(m) : matrixExpr()})` };
  }

  translateLit(p: ExprPiece, t: V3): ExprPiece {
    if (p.tail === '') {
      const tl = p.tl ? [p.tl[0] + t[0], p.tl[1] + t[1], p.tl[2] + t[2]] as V3 : t;
      return { ...p, tl };
    }
    const parts: string[] = [];
    if (t[0]) parts.push(`x: ${fmtNum(t[0])}`);
    if (t[1]) parts.push(`y: ${fmtNum(t[1])}`);
    if (t[2] && p.is2d !== true) parts.push(`z: ${fmtNum(t[2])}`);
    return parts.length ? { ...p, tail: p.tail + `.at(${parts.join(', ')})`, moved: true } : p;
  }

  /** A new shape built from the children (extrude, boolean, ...): its origin is at 0 again. */
  baked(code: string, is2d: boolean | null): ExprPiece {
    return this.exprPiece(code, false, is2d);
  }

  // ---- module instantiation ----

  instPieces(s: Stmt & { k: 'inst' }, scope: Scope): Piece[] {
    const user = this.lookupModule(s.name, scope);
    if (user) return this.mods(this.userCall(s, user, scope), s.mods, s.pos);
    let kids: Piece[] = [];
    this.pre = [];
    if (s.child && s.child.k === 'block' && s.child.body.some((x) => x.k === 'assign' || x.k === 'module' || x.k === 'function')) {
      // values defined among the children: they go inside the operation's own { } block
      const inner = new Scope(scope, 'block');
      const { declLines, letLines, pieces } = this.scopeBody(s.child.body, inner);
      kids = pieces;
      this.pre = [...declLines, ...letLines];
    } else if (s.child) kids = this.stmtPieces(s.child, scope);
    const pre = this.pre;
    this.pre = [];
    return this.mods(this.builtin(s, kids, scope, pre), s.mods, s.pos);
  }

  lookupModule(name: string, scope: Scope): (CallableInfo & { prefix: string }) | null {
    const local = scope.findMod(name);
    if (local) return { ...local, prefix: '' };
    for (const { alias, lib } of this.libsUsed) {
      const m = lib.mods.get(name);
      if (m) return { ...m, prefix: alias + '.' };
    }
    return null;
  }

  lookupFunc(name: string, scope: Scope): (CallableInfo & { prefix: string }) | null {
    const local = scope.findFunc(name);
    if (local) return { ...local, prefix: '' };
    for (const { alias, lib } of this.libsUsed) {
      const m = lib.funcs.get(name);
      if (m) return { ...m, prefix: alias + '.' };
    }
    return null;
  }

  private callArgs(name: string, info: CallableInfo, args: Arg[], scope: Scope, pos: SPos, labelAll: boolean): string | null {
    const given = new Map<string, Expr>();
    let pi = 0;
    for (const a of args) {
      if (a.name && a.name.startsWith('$')) {
        if (a.name === '$fn') this.warnOnce('$fn-call', `$fn passed to '${name}' is ignored (Forma has no special variables); set segments inside the module instead`, a.pos);
        continue;
      }
      if (a.name) {
        if (!info.params.some((p) => p.scad === a.name)) {
          this.warn(`'${name}' has no parameter '${a.name}'; it is ignored`, a.pos);
          continue;
        }
        given.set(a.name, a.e);
      } else {
        while (pi < info.params.length && given.has(info.params[pi].scad)) pi++;
        if (pi >= info.params.length) { this.warn(`too many values for '${name}'; the extra ones are ignored`, a.pos); continue; }
        given.set(info.params[pi++].scad, a.e);
      }
    }
    for (const p of info.params) {
      if (!p.hasDefault && !given.has(p.scad)) {
        p.omitted = true; // its declaration gets "= .undef"
        this.undefUsed(pos);
      }
    }
    const parts: string[] = [];
    let positionalOk = !labelAll;
    for (const p of info.params) {
      const e = given.get(p.scad);
      if (!e) { positionalOk = false; continue; }
      const code = this.ex(e, scope)[0];
      parts.push(positionalOk ? code : `${p.forma}: ${code}`);
    }
    return parts.join(', ');
  }

  private userCall(s: Stmt & { k: 'inst' }, m: CallableInfo & { prefix: string }, scope: Scope): Piece[] {
    this.c.uses(m);
    const args = this.callArgs(s.name, m, s.args, scope, s.pos, true);
    if (args === null) return [];
    let code = `${m.prefix}${m.forma}(${args})`;
    if (s.child) {
      const inner = this.blockLines([s.child], new Scope(scope, 'block'));
      code += ' {\n' + indent(inner).join('\n') + '\n}';
    }
    const a = this.analyze(s, scope, new Set());
    return [this.exprPiece(code, a.moved, a.is2d)];
  }

  private bind(s: Stmt & { k: 'inst' }, names: string[]): { a: Map<string, Expr>; fn: Expr | null } {
    const a = new Map<string, Expr>();
    let fn: Expr | null = null;
    let pi = 0;
    for (const arg of s.args) {
      if (arg.name === '$fn') { fn = arg.e; continue; }
      if (arg.name === '$fa' || arg.name === '$fs') continue;
      if (arg.name) {
        if (!names.includes(arg.name) && !['convexity', 'v', 'language', 'script', 'direction'].includes(arg.name)) {
          this.warn(`${s.name}() has no parameter '${arg.name}'; it is ignored`, arg.pos);
        }
        a.set(arg.name, arg.e);
      } else if (pi < names.length) {
        a.set(names[pi++], arg.e);
      }
    }
    return { a, fn };
  }

  private segments(fn: Expr | null, scope: Scope): string {
    // A small $fn (3 to 12) makes a polygon on purpose (a hexagon hole, a triangle), so it is kept even when
    // Forma's quality setting decides the smoothness of round shapes.
    const isShape = (n: number) => n >= 3 && n <= MAX_SHAPE_FN;
    const quality = this.c.opts.segments === 'quality';
    if (fn) {
      if (fn.k === 'num') return fn.v > 0 && (!quality || isShape(fn.v)) ? `segments: ${fmtNum(fn.v)}` : '';
      return quality ? '' : `segments: ${this.ex(fn, scope)[0]}`;
    }
    const v = scope.findVar('$fn');
    if (!v) return '';
    if (v.lit !== undefined && !(v.lit > 0)) return '';
    if (quality) return v.lit !== undefined && isShape(v.lit) ? `segments: ${v.forma}` : '';
    return `segments: ${v.forma}`;
  }

  private join(...parts: string[]): string { return parts.filter(Boolean).join(', '); }

  private isTrue(e: Expr | undefined): boolean | null {
    if (!e) return false;
    if (e.k === 'bool') return e.v;
    if (e.k === 'num') return e.v !== 0;
    return null;
  }

  private pre: string[] = [];

  builtin(s: Stmt & { k: 'inst' }, kids: Piece[], scope: Scope, pre: string[] = []): Piece[] {
    const n = s.name;
    const E = (e: Expr) => this.ex(e, scope)[0];
    const withPre = (): ExprPiece | null => {
      if (!pre.length) return this.toExpr(kids);
      const info = this.info(kids);
      return this.exprPiece(['Union {', ...indent([...pre, ...this.linesOf(kids)]), '}'].join('\n'), info.moved, info.is2d);
    };
    const kidExpr = withPre;
    switch (n) {
      case 'cube': {
        const { a } = this.bind(s, ['size', 'center']);
        const size = a.get('size') ?? { k: 'num', v: 1, pos: s.pos } as Expr;
        const center = a.get('center');
        const c = this.isTrue(center);
        const sz = numList(size);
        if (c === null) {
          this.helpers.add('ScadCube');
          return [this.exprPiece(`ScadCube(size: ${E(size)}, center: ${this.cond(center!, scope)})`, true, false)];
        }
        if (size.k === 'num' || (sz && sz.length === 3)) {
          const [x, y, z] = size.k === 'num' ? [size.v, size.v, size.v] : sz!;
          const base = size.k === 'num' ? `Box(size: ${fmtNum(x)}${c ? ', center: true' : ''})`
            : `Box(width: ${fmtNum(x)}, depth: ${fmtNum(y)}, height: ${fmtNum(z)}${c ? ', center: true' : ''})`;
          const p = this.exprPiece(base, false, false);
          return [c ? p : { ...p, tl: [x / 2, y / 2, 0] }];
        }
        const ty = this.ty(size, scope);
        if (size.k === 'vec' && size.items.length === 3 && size.items.every((x) => !x.k.startsWith('lc-'))) {
          const [x, y, z] = (size.items as Expr[]).map((x) => this.ex(x, scope));
          const base = `Box(width: ${x[0]}, depth: ${y[0]}, height: ${z[0]}${c ? ', center: true' : ''})`;
          if (c) return [this.exprPiece(base, false, false)];
          return [{ ...this.exprPiece(base, true, false), tail: `.at(x: ${halfOf(x)}, y: ${halfOf(y)})` }];
        }
        if (ty === 'num' && c) return [this.exprPiece(`Box(size: ${E(size)}, center: true)`, false, false)];
        if (ty === 'num' && isSimple(size)) {
          const sc = E(size);
          return [{ ...this.exprPiece(`Box(size: ${sc})`, true, false), tail: `.at(x: ${sc} / 2, y: ${sc} / 2)` }];
        }
        if (c) return [this.exprPiece(`Box(size: ${E(size)}, center: true)`, false, false)];
        this.helpers.add('ScadCube');
        return [this.exprPiece(`ScadCube(size: ${E(size)})`, true, false)];
      }
      case 'square': {
        const { a } = this.bind(s, ['size', 'center']);
        const size = a.get('size') ?? { k: 'num', v: 1, pos: s.pos } as Expr;
        const center = a.get('center');
        const c = this.isTrue(center);
        const sz = numList(size);
        if (c === null) {
          this.helpers.add('ScadSquare');
          return [this.exprPiece(`ScadSquare(size: ${E(size)}, center: ${this.cond(center!, scope)})`, true, true)];
        }
        if (size.k === 'num' || (sz && sz.length === 2)) {
          const [x, y] = size.k === 'num' ? [size.v, size.v] : sz!;
          const base = size.k === 'num' ? `Rect(size: ${fmtNum(x)})` : `Rect(width: ${fmtNum(x)}, height: ${fmtNum(y)})`;
          const p = this.exprPiece(base, false, true);
          return [c ? p : { ...p, tl: [x / 2, y / 2, 0] }];
        }
        if (size.k === 'vec' && size.items.length === 2 && size.items.every((x) => !x.k.startsWith('lc-'))) {
          const [x, y] = (size.items as Expr[]).map((x) => this.ex(x, scope));
          const base = `Rect(width: ${x[0]}, height: ${y[0]})`;
          if (c) return [this.exprPiece(base, false, true)];
          return [{ ...this.exprPiece(base, true, true), tail: `.at(x: ${halfOf(x)}, y: ${halfOf(y)})` }];
        }
        if (c) return [this.exprPiece(`Rect(size: ${E(size)})`, false, true)];
        this.helpers.add('ScadSquare');
        return [this.exprPiece(`ScadSquare(size: ${E(size)})`, true, true)];
      }
      case 'sphere': {
        const { a, fn } = this.bind(s, ['r', 'd']);
        const size = a.has('d') ? `d: ${E(a.get('d')!)}` : `r: ${a.has('r') ? E(a.get('r')!) : '1'}`;
        return [this.exprPiece(`Sphere(${this.join(size, this.segments(fn, scope))})`, false, false)];
      }
      case 'circle': {
        const { a, fn } = this.bind(s, ['r', 'd']);
        const size = a.has('d') ? `d: ${E(a.get('d')!)}` : `r: ${a.has('r') ? E(a.get('r')!) : '1'}`;
        return [this.exprPiece(`Circle(${this.join(size, this.segments(fn, scope))})`, false, true)];
      }
      case 'cylinder': return [this.cylinder(s, scope)];
      case 'polyhedron': {
        const { a } = this.bind(s, ['points', 'faces', 'convexity', 'triangles']);
        const faces = a.get('faces') ?? a.get('triangles');
        if (!a.has('points') || !faces) { this.err('polyhedron() needs points and faces', s.pos); return []; }
        return [this.exprPiece(`Polyhedron(points: ${E(a.get('points')!)}, faces: ${E(faces)})`, false, false)];
      }
      case 'polygon': {
        const { a } = this.bind(s, ['points', 'paths', 'convexity']);
        if (!a.has('points')) { this.err('polygon() needs points', s.pos); return []; }
        const paths = a.get('paths');
        if (paths && paths.k !== 'undef') {
          this.helpers.add('ScadPolygon'); this.helpers.add('ScadPolygonOrEmpty'); this.helpers.add('scadArea2');
          return [this.exprPiece(`ScadPolygon(points: ${E(a.get('points')!)}, paths: ${E(paths)})`, false, true)];
        }
        const pts = literalPoints(a.get('points')!);
        if (pts) {
          if (Math.abs(area2(pts)) > 1e-9) return [this.exprPiece(`Polygon(points: ${E(a.get('points')!)})`, false, true)];
          this.warn('polygon() whose points are all on one line draws nothing, so it is left out', s.pos);
          return [];
        }
        // points computed while the model runs: they may all end up on one line, which OpenSCAD quietly draws as nothing
        this.helpers.add('ScadPolygonOrEmpty'); this.helpers.add('scadArea2');
        return [this.exprPiece(`ScadPolygonOrEmpty(points: ${E(a.get('points')!)})`, false, true)];
      }
      case 'text': return this.text(s, scope);
      case 'import': {
        const { a } = this.bind(s, ['file', 'convexity', 'layer', 'origin', 'scale', 'center', 'dpi', 'id']);
        const f = a.get('file');
        if (!f || f.k !== 'str') { this.err('import() needs a file name in quotes', s.pos); return []; }
        const ext = f.v.split('.').pop()!.toLowerCase();
        if (!['stl', 'obj', '3mf', 'svg', 'dxf'].includes(ext)) {
          this.err(`import("${f.v}"): Forma can import STL, OBJ, 3MF, SVG and DXF files, not .${ext}`, s.pos);
          return [];
        }
        const name = f.v.replace(/\\/g, '/').split('/').pop()!;
        this.warn(`imports the file "${name}": add it to the Playground (drag it onto the editor) before building`, s.pos);
        const center = this.isTrue(a.get('center')) ? ', center: true' : '';
        return [this.exprPiece(`Import(${fmtStr(name)}${center})`, false, ext === 'svg' || ext === 'dxf')];
      }
      case 'surface':
        this.err('surface() is not converted yet; Forma has Surface() with different options', s.pos);
        return [];
      case 'children': {
        if (!scope.inModule()) { this.warn('children() outside a module is ignored', s.pos); return []; }
        if (!s.args.length) return [{ t: 'stmt', lines: ['children'], moved: true, is2d: null }];
        const idx = s.args[0].e;
        const it = this.ty(idx, scope);
        if (!(idx.k === 'range' || idx.k === 'vec' || it === 'list' || it === 'range')) {
          return [this.exprPiece(`children[${E(idx)}]`, true, null)];
        }
        const k = this.alloc(new Scope(scope, 'block'), 'k');
        return [{ t: 'stmt', lines: [`for ${k} in ${this.seqCode(idx, scope, false)} {`, `    children[${k}]`, '}'], moved: true, is2d: null }];
      }
      case 'echo': {
        const line = this.printLine(s.args, scope);
        const k = pre.length ? (kids.length ? [withPre()!] : []) : kids;
        return [{ t: 'stmt', lines: [line], moved: false, is2d: null }, ...k];
      }
      case 'assert': {
        const k = pre.length ? (kids.length ? [withPre()!] : []) : kids;
        return [{ t: 'stmt', lines: [this.assertLine(s.args, scope)], moved: false, is2d: null }, ...k];
      }
      case 'union': case 'group': case 'render':
        // one child of its parent (matters inside difference/intersection)
        if (pre.length) return kids.length ? [withPre()!] : [];
        return kids.length >= 2 ? [this.toExpr(kids)!] : kids;
      case 'difference': case 'intersection': {
        if (!kids.length) return [];
        const parts = n === 'difference'
          ? [kids[0].t === 'stmt' ? this.toExpr([kids[0]])! : kids[0], ...kids.slice(1)]
          : kids.map((k) => (k.t === 'stmt' ? this.toExpr([k])! : k));
        const name = n === 'difference' ? 'Difference' : 'Intersection';
        const info = this.info(kids);
        return [this.baked([`${name} {`, ...indent([...pre, ...this.linesOf(parts)]), '}'].join('\n'), info.is2d)];
      }
      case 'hull': case 'minkowski': {
        if (!kids.length) return [];
        const name = n === 'hull' ? 'Hull' : 'Minkowski';
        const info = this.info(kids);
        if (n === 'minkowski') this.warnOnce('minkowski', 'minkowski() can be slow on detailed shapes', s.pos);
        // Each OpenSCAD child is one shape: a for loop's shapes are one union. Forma's Minkowski sums every shape
        // in its block, so loops (and other statements that make several shapes) are wrapped in Union { }.
        const parts = n === 'minkowski' ? kids.map((k) => (k.t === 'stmt' ? this.toExpr([k])! : k)) : kids;
        return [this.baked([`${name} {`, ...indent([...pre, ...this.linesOf(parts)]), '}'].join('\n'), info.is2d)];
      }
      case 'translate': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['v']);
        const v = a.get('v');
        if (!v) return [p];
        const lit = numList(v);
        if (lit && (lit.length === 2 || lit.length === 3)) return [this.translateLit(p, [lit[0], lit[1], lit[2] ?? 0])];
        const vItems = this.vecItems(v, scope);
        if (vItems && (vItems.length === 2 || vItems.length === 3)) {
          const items = vItems;
          const parts: string[] = [];
          const axes = ['x', 'y', 'z'];
          items.forEach((it, i) => {
            if (it.k === 'num' && it.v === 0) return;
            if (i === 2 && p.is2d === true) return;
            parts.push(`${axes[i]}: ${E(it)}`);
          });
          return [parts.length ? { ...p, tail: p.tail + `.at(${parts.join(', ')})`, moved: true } : p];
        }
        const vc = wrap(this.ex(v, scope), P.post);
        const parts = [`x: ${vc}[0]`, `y: ${vc}[1]`];
        if (p.is2d !== true) parts.push(`z: ${vc}[2]`);
        return [{ ...p, tail: p.tail + `.at(${parts.join(', ')})`, moved: true }];
      }
      case 'rotate': {
        const p = kidExpr();
        if (!p) return [];
        return [this.rotate(s, p, scope)];
      }
      case 'scale': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['v']);
        const v = a.get('v');
        if (!v) return [p];
        const lit = numList(v);
        if (v.k === 'num' || (lit && lit.length >= 2)) {
          const [x, y, z] = v.k === 'num' ? [v.v, v.v, v.v] : [lit![0], lit![1], lit![2] ?? 1];
          if ([x, y, z].some((f) => f === 0)) {
            this.err('scale() with a 0 factor flattens the shape; Forma needs non-zero factors', s.pos);
            return [];
          }
          const m: M3 = [[x, 0, 0], [0, y, 0], [0, 0, z]];
          let method: string;
          if (x === y && (y === z || p.is2d === true)) method = x === 1 ? '' : `.scale(${fmtNum(x)})`;
          else {
            const parts: string[] = [];
            if (x !== 1) parts.push(`x: ${fmtNum(x)}`);
            if (y !== 1) parts.push(`y: ${fmtNum(y)}`);
            if (z !== 1 && p.is2d !== true) parts.push(`z: ${fmtNum(z)}`);
            method = parts.length ? `.scale(${parts.join(', ')})` : '';
          }
          return [this.linear(p, m, method)];
        }
        const ty = this.numberish(v, scope);
        if (ty === 'num') {
          const c = E(v);
          return [this.linear(p, null, `.scale(${c})`, () => `[[${c}, 0, 0, 0], [0, ${c}, 0, 0], [0, 0, ${c}, 0]]`)];
        }
        const vc = wrap(this.ex(v, scope), P.post);
        const parts = [`x: ${vc}[0]`, `y: ${vc}[1]`];
        if (p.is2d !== true) parts.push(`z: ${vc}[2]`);
        return [this.linear(p, null, `.scale(${parts.join(', ')})`, () => { this.helpers.add('scadScale'); return `scadScale(${E(v)})`; })];
      }
      case 'mirror': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['v']);
        const v = a.get('v') ?? { k: 'vec', items: [{ k: 'num', v: 1, pos: s.pos }, { k: 'num', v: 0, pos: s.pos }, { k: 'num', v: 0, pos: s.pos }], pos: s.pos } as Expr;
        const lit = numList(v);
        if (lit && (lit.length === 2 || lit.length === 3)) {
          const nv: V3 = [lit[0], lit[1], lit[2] ?? 0];
          const nn = nv[0] * nv[0] + nv[1] * nv[1] + nv[2] * nv[2];
          if (nn === 0) return [p];
          const m: M3 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) - (2 * nv[i] * nv[j]) / nn)) as M3;
          const axis = nv.filter((c) => c !== 0).length === 1 ? 'xyz'[nv.findIndex((c) => c !== 0)] : null;
          return [this.linear(p, m, axis ? `.mirror(.${axis})` : `.transform(matrix: ${matrixCode(m)})`)];
        }
        this.helpers.add('scadMirror');
        const vc = this.ex(v, scope)[0];
        return [{ ...p, tail: p.tail + `.transform(matrix: scadMirror(${vc}))` }];
      }
      case 'multmatrix': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['m']);
        const m = a.get('m');
        if (!m) return [p];
        const rows = m.k === 'vec' ? m.items.map((r) => (r.k === 'vec' ? numList(r as Expr) : null)) : null;
        if (rows && rows.length >= 3 && rows.every((r) => r && r.length === 4)) {
          const txt = '[' + rows.slice(0, 3).map((r) => `[${fmtNum(r![0])}, ${fmtNum(r![1])}, ${fmtNum(r![2])}, ${r![3] ? fmtNum(r![3]) + 'mm' : '0'}]`).join(', ') + ']';
          return [{ ...p, tail: p.tail + `.transform(matrix: ${txt})`, moved: true }];
        }
        this.helpers.add('scadMatrix');
        return [{ ...p, tail: p.tail + `.transform(matrix: scadMatrix(${E(m)}))`, moved: true }];
      }
      case 'resize': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['newsize', 'auto']);
        const ns = a.get('newsize');
        if (!ns) return [p];
        if (effMoved(p)) this.warnOnce('resize', 'resize() of a moved shape may end up in a slightly different place than in OpenSCAD', s.pos);
        const auto = a.get('auto');
        const autoTxt = auto ? `, auto: ${E(auto)}` : '';
        return [{ ...p, tail: p.tail + this.codeTl(p) + `.resize(size: ${E(ns)}${autoTxt})`, tl: null }];
      }
      case 'color': {
        const p = kidExpr();
        if (!p) return [];
        const { a } = this.bind(s, ['c', 'alpha']);
        const col = this.color(a.get('c'), a.get('alpha'), s.pos);
        return [col ? { ...p, post: p.post + col } : p];
      }
      case 'offset': {
        const { a } = this.bind(s, ['r', 'delta', 'chamfer']);
        let args: string;
        if (a.has('delta')) {
          const ch = this.isTrue(a.get('chamfer'));
          args = `delta: ${E(a.get('delta')!)}, join: ${ch ? '.square' : '.miter'}`;
        } else if (a.has('r')) args = `r: ${E(a.get('r')!)}`;
        else args = 'r: 1';
        return this.wrapKids(kids, 'offset', 'Offset', args, true, pre);
      }
      case 'projection': {
        const { a } = this.bind(s, ['cut']);
        const cut = this.isTrue(a.get('cut'));
        return cut ? this.wrapKids(kids, 'slice', 'Slice', 'z: 0', true, pre) : this.wrapKids(kids, 'project', 'Project', '', true, pre);
      }
      case 'linear_extrude': {
        const { a } = this.bind(s, ['height', 'center', 'convexity', 'twist', 'slices', 'scale']);
        if (a.has('v')) this.warn('linear_extrude(v: ...) (a slanted direction) is not supported; it extrudes straight up', s.pos);
        const parts = [`height: ${a.has('height') ? E(a.get('height')!) : '100'}`];
        const tw = a.get('twist');
        if (tw && !(tw.k === 'num' && tw.v === 0)) parts.push(`twist: ${tw.k === 'num' ? fmtNum(-tw.v) + 'deg' : `-${wrap(this.ex(tw, scope), P.mul)} * 1deg`}`);
        const sc = a.get('scale');
        if (sc && !(sc.k === 'num' && sc.v === 1)) parts.push(`scale: ${E(sc)}`);
        if (a.has('slices') && tw) parts.push(`slices: ${E(a.get('slices')!)}`);
        const c = this.isTrue(a.get('center'));
        if (c) parts.push('center: true');
        else if (c === null) parts.push(`center: ${this.cond(a.get('center')!, scope)}`);
        return this.wrapKids(kids, 'extrude', 'Extrude', parts.join(', '), false, pre);
      }
      case 'rotate_extrude': {
        const { a, fn } = this.bind(s, ['angle', 'convexity']);
        const ang = a.get('angle');
        const parts: string[] = [];
        let mirror = false;
        if (ang) {
          if (ang.k === 'num') {
            if (ang.v < 0) mirror = true;
            const av = Math.min(360, Math.abs(ang.v));
            if (av !== 360) parts.push(`angle: ${fmtNum(av)}deg`);
          } else parts.push(`angle: ${wrap(this.ex(ang, scope), P.mul)} * 1deg`);
        }
        const seg = this.segments(fn, scope);
        if (seg) parts.push(seg);
        const r = this.wrapKids(kids, 'revolve', 'Revolve', parts.join(', '), false, pre);
        if (mirror && r.length) return [{ ...(r[0] as ExprPiece), base: (r[0] as ExprPiece).base + '.mirror(.y)' }];
        return r;
      }
      case 'parent_module':
        this.err('parent_module() is not supported', s.pos);
        return [];
      default:
        if (this.c.depsFailed) return [];
        if (this.file !== displayName(this.key) || this.isLib) {
          // OpenSCAD skips unknown modules with a warning; in a library file that is usually leftover test code
          this.warn(`unknown module '${n}' is skipped (as OpenSCAD does)`, s.pos);
        } else {
          this.err(`unknown module '${n}' (not defined in this file or its include/use files)`, s.pos);
        }
        return [];
    }
  }

  private codeTl(p: ExprPiece): string {
    if (!p.tl) return '';
    const c = this.codeOf({ ...p, base: '', tail: '', post: '' });
    return c;
  }

  private wrapKids(kids: Piece[], method: string, block: string, args: string, out2d: boolean, pre: string[] = []): Piece[] {
    if (!kids.length) return [];
    if (kids.length === 1 && kids[0].t === 'expr' && !pre.length) {
      return [this.baked(`${this.codeOf(kids[0])}.${method}(${args})`, out2d)];
    }
    const head = args ? `${block}(${args}) {` : `${block} {`;
    return [this.baked([head, ...indent([...pre, ...this.linesOf(kids)]), '}'].join('\n'), out2d)];
  }

  private rotate(s: Stmt & { k: 'inst' }, p: ExprPiece, scope: Scope): ExprPiece {
    const { a } = this.bind(s, ['a', 'v']);
    const ang = a.get('a');
    const v = a.get('v');
    if (!ang) return p;
    const deg = (e: Expr) => (e.k === 'num' ? `${fmtNum(e.v)}deg` : `${wrap(this.ex(e, scope), P.mul)} * 1deg`);
    if (v) {
      const av = numList(v);
      if (ang.k === 'num' && av && av.length === 3) {
        if (ang.v === 0) return p;
        const m = rotAxis(ang.v, av as V3);
        const ax = av.filter((c) => c !== 0).length === 1 ? 'xyz'[av.findIndex((c) => c !== 0)] : null;
        const signed = ax ? Math.sign(av['xyz'.indexOf(ax)]) * ang.v : ang.v;
        const method = ax ? `.rotate(${ax}: ${fmtNum(signed)}deg)` : `.rotate(by: ${fmtNum(ang.v)}deg, around: [${av.map(fmtNum).join(', ')}])`;
        return this.linear(p, m, method);
      }
      // the axis is only known when the model runs (and OpenSCAD ignores a [0, 0, 0] axis)
      this.helpers.add('scadRotateAxis');
      return { ...p, tail: p.tail + `.transform(matrix: scadRotateAxis(${this.ex(ang, scope)[0]}, ${this.ex(v, scope)[0]}))` };
    }
    if (ang.k === 'num') {
      if (ang.v === 0) return p;
      return this.linear(p, rotZ(ang.v), `.rotate(z: ${fmtNum(ang.v)}deg)`);
    }
    const lit = numList(ang);
    if (lit) {
      const [x, y, z] = [lit[0] ?? 0, lit[1] ?? 0, lit[2] ?? 0];
      const m = matMul(rotZ(z), matMul(rotY(y), rotX(x)));
      const parts: string[] = [];
      if (x) parts.push(`x: ${fmtNum(x)}deg`);
      if (y) parts.push(`y: ${fmtNum(y)}deg`);
      if (z) parts.push(`z: ${fmtNum(z)}deg`);
      return this.linear(p, m, parts.length ? `.rotate(${parts.join(', ')})` : '');
    }
    let ty = this.numberish(ang, scope);
    // rotate(a) with a parameter: callers may pass a number or a list, whatever the default is
    if (ang.k === 'id' && scope.findVar(ang.name)?.param) ty = 'unknown';
    const zOnly = ty === 'num' ? ang
      : ang.k === 'vec' && ang.items.length === 3 && ang.items[0].k === 'num' && ang.items[0].v === 0
        && ang.items[1].k === 'num' && ang.items[1].v === 0 && !ang.items[2].k.startsWith('lc-') ? ang.items[2] as Expr : null;
    if (zOnly && p.tl && p.tail === '' && !p.moved) {
      // rotating a moved shape around Z: turn the shape, then put it where the rotation takes its position
      const A = deg(zOnly);
      const [tx, ty2, tz] = p.tl;
      const lin = (terms: [number, string][]) => {
        let out = '';
        for (const [k, f] of terms) {
          if (Math.abs(k) < 1e-12) continue;
          const t = `${Math.abs(k) === 1 ? '' : fmtNum(Math.abs(k)) + ' * '}${f}(${A})`;
          out = out ? `${out} ${k < 0 ? '-' : '+'} ${t}` : (k < 0 ? `-${t}` : t);
        }
        return out;
      };
      const nx = lin([[tx, 'cos'], [-ty2, 'sin']]);
      const ny = lin([[tx, 'sin'], [ty2, 'cos']]);
      const parts: string[] = [];
      if (nx) parts.push(`x: ${nx}`);
      if (ny) parts.push(`y: ${ny}`);
      if (tz && p.is2d !== true) parts.push(`z: ${fmtNum(tz)}`);
      return { ...p, base: p.base + `.rotate(z: ${A})`, tl: null, tail: parts.length ? `.at(${parts.join(', ')})` : '' };
    }
    if (ty === 'num') {
      return this.linear(p, null, `.rotate(z: ${deg(ang)})`, () => { this.helpers.add('scadRotate'); return `scadRotate(0, 0, ${this.ex(ang, scope)[0]})`; });
    }
    if (ty === 'unknown' && ang.k !== 'vec') {
      // a number or a list, only known when the model runs
      this.helpers.add('scadRotate'); this.helpers.add('scadRotateAny');
      return { ...p, tail: p.tail + `.transform(matrix: scadRotateAny(${this.ex(ang, scope)[0]}))` };
    }
    let items: string[];
    if (ang.k === 'vec' && ang.items.length <= 3 && ang.items.every((x) => !x.k.startsWith('lc-'))) {
      items = (ang.items as Expr[]).map((x) => (x.k === 'num' && x.v === 0 ? '' : deg(x)));
      while (items.length < 3) items.push('');
    } else {
      const vc = wrap(this.ex(ang, scope), P.post);
      items = [0, 1, 2].map((i) => `${vc}[${i}] * 1deg`);
    }
    const parts: string[] = [];
    ['x', 'y', 'z'].forEach((axis, i) => { if (items[i]) parts.push(`${axis}: ${items[i]}`); });
    const mexpr = () => {
      this.helpers.add('scadRotate');
      if (ang.k === 'vec') {
        const raw = (ang.items as Expr[]).map((x) => this.ex(x, scope)[0]);
        return `scadRotate(${[0, 1, 2].map((i) => raw[i] ?? '0').join(', ')})`;
      }
      const vc = wrap(this.ex(ang, scope), P.post);
      return `scadRotate(${vc}[0], ${vc}[1], ${vc}[2])`;
    };
    return this.linear(p, null, parts.length ? `.rotate(${parts.join(', ')})` : '', mexpr);
  }

  private cylinder(s: Stmt & { k: 'inst' }, scope: Scope): Piece {
    const { a, fn } = this.bind(s, ['h', 'r1', 'r2', 'center', 'r', 'd', 'd1', 'd2']);
    const E = (e: Expr) => this.ex(e, scope)[0];
    const h = a.has('h') ? E(a.get('h')!) : '1';
    const c = this.isTrue(a.get('center'));
    const center = c === true ? 'center: true' : c === null ? `center: ${this.cond(a.get('center')!, scope)}` : '';
    const seg = this.segments(fn, scope);
    const hasPair = a.has('r1') || a.has('r2') || a.has('d1') || a.has('d2');
    if (!hasPair) {
      const size = a.has('d') ? `d: ${E(a.get('d')!)}` : `r: ${a.has('r') ? E(a.get('r')!) : '1'}`;
      return this.exprPiece(`Cylinder(${this.join(size, `h: ${h}`, seg, center)})`, false, false);
    }
    const half = (e: Expr) => (e.k === 'num' ? fmtNum(e.v / 2) : `${wrap(this.ex(e, scope), P.mul)} / 2`);
    const common = a.has('r') ? E(a.get('r')!) : a.has('d') ? half(a.get('d')!) : '1';
    const r1 = a.has('r1') ? E(a.get('r1')!) : a.has('d1') ? half(a.get('d1')!) : common;
    const r2 = a.has('r2') ? E(a.get('r2')!) : a.has('d2') ? half(a.get('d2')!) : common;
    if (r1 === r2) return this.exprPiece(`Cylinder(${this.join(`r: ${r1}`, `h: ${h}`, seg, center)})`, false, false);
    const zero = (t: string) => /^0(\.0+)?$/.test(t);
    if (zero(r1)) {
      // a cone pointing down: Forma's Cone has its wide end at the bottom
      const p = this.exprPiece(`Cone(${this.join(`r1: ${r2}`, `h: ${h}`, seg, center)}).mirror(.z)`, false, false);
      if (c === true) return p;
      if (/^-?[0-9.]+$/.test(h)) return { ...p, tl: [0, 0, parseFloat(h)] };
      return { ...p, tail: `.at(z: ${h})`, moved: true };
    }
    const r2txt = zero(r2) ? '' : `r2: ${r2}`;
    return this.exprPiece(`Cone(${this.join(`r1: ${r1}`, r2txt, `h: ${h}`, seg, center)})`, false, false);
  }

  private text(s: Stmt & { k: 'inst' }, scope: Scope): Piece[] {
    const { a, fn } = this.bind(s, ['text', 'size', 'font', 'halign', 'valign', 'spacing', 'direction', 'language', 'script']);
    const t = a.get('text');
    if (!t) return [];
    const parts = [this.ex(t, scope)[0]];
    // OpenSCAD's size is about the height of capital letters; Forma's is the font's em size
    const sz = a.get('size');
    if (!sz) parts.push(`size: ${fmtNum(10 * TEXT_SCALE)}`);
    else if (sz.k === 'num') parts.push(`size: ${fmtNum(sz.v * TEXT_SCALE)}`);
    else parts.push(`size: ${wrap(this.ex(sz, scope), P.mul)} * ${TEXT_SCALE}`);
    const hal = a.get('halign');
    const val = a.get('valign');
    const pick = (e: Expr | undefined, allowed: string[], def: string, what: string) => {
      if (!e) return def;
      if (e.k === 'str' && allowed.includes(e.v)) return e.v;
      this.warn(`text(${what}) must be a fixed text like "center" to be converted; using "${def}"`, s.pos);
      return def;
    };
    parts.push(`align: .${pick(hal, ['left', 'center', 'right'], 'left', 'halign')}`);
    parts.push(`valign: .${pick(val, ['baseline', 'bottom', 'center', 'top'], 'baseline', 'valign')}`);
    const seg = this.segments(fn, scope);
    if (seg) parts.push(seg);
    if (a.has('font')) this.warnOnce('font', 'text() fonts are replaced with Forma\'s built-in Roboto; letters may be a little wider or narrower', s.pos);
    if (a.has('spacing') || a.has('direction')) this.warnOnce('text-spacing', 'text() spacing and direction are ignored', s.pos);
    return [this.exprPiece(`Text(${parts.join(', ')})`, false, true)];
  }

  private color(c: Expr | undefined, alpha: Expr | undefined, pos: SPos): string | null {
    if (!c) return null;
    let hex: string | null = null;
    let opacity: number | null = alpha && alpha.k === 'num' ? alpha.v : null;
    let named: string | null = null;
    if (c.k === 'str') {
      const v = c.v.trim().toLowerCase();
      if (/^#[0-9a-f]{3,8}$/.test(v)) {
        let h = v.slice(1);
        if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
        if (h.length === 8) { opacity = opacity ?? parseInt(h.slice(6), 16) / 255; h = h.slice(0, 6); }
        if (h.length === 6) hex = '#' + h;
      } else if (FORMA_COLOR_NAMES.has(v)) named = v;
      else if (CSS_COLORS[v]) hex = CSS_COLORS[v];
    } else {
      const lit = numList(c);
      if (lit && (lit.length === 3 || lit.length === 4)) {
        hex = '#' + lit.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
        if (lit.length === 4) opacity = opacity ?? lit[3];
      }
    }
    if (!hex && !named) {
      this.warnOnce('color', 'a color() that is computed or unknown is left out (colors only matter for 3MF and the preview)', pos);
      return null;
    }
    const op = opacity !== null && opacity < 1 ? `, opacity: ${fmtNum(Math.max(0, opacity))}` : '';
    return named ? `.color(.${named}${op})` : `.color(${fmtStr(hex!)}${op})`;
  }

  // ---- expressions ----

  ty(e: Expr, scope: Scope): Ty {
    switch (e.k) {
      case 'num': return 'num';
      case 'str': return 'str';
      case 'bool': return 'bool';
      case 'vec':
        return e.items.length && e.items.every((x) => x.k === 'vec' && (x as any).items.every((y: Elem) => !y.k.startsWith('lc-') && y.k !== 'vec'))
          ? 'matrix' : 'list';
      case 'range': return 'range';
      case 'id': {
        if (e.name === 'PI') return 'num';
        const v = scope.findVar(e.name);
        if (v) return v.ty;
        if (['$fn', '$fa', '$fs', '$t', '$children'].includes(e.name)) return 'num';
        if (e.name === '$preview') return 'bool';
        return 'unknown';
      }
      case 'bin': {
        if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(e.op)) return 'bool';
        const a = this.ty(e.a, scope), b = this.ty(e.b, scope);
        if (e.op === '*') {
          if (a === 'matrix' && b === 'matrix') return 'matrix';
          if ((a === 'matrix' && b === 'list') || (a === 'list' && b === 'matrix')) return 'list';
          if (a === 'list' && b === 'list') return 'num';
          if (a === 'matrix' || b === 'matrix') return 'matrix';
        }
        if ((e.op === '+' || e.op === '-') && a === 'matrix' && b === 'matrix') return 'matrix';
        if (a === 'list' || b === 'list' || a === 'matrix' || b === 'matrix') return 'list';
        if (a === 'num' && b === 'num') return 'num';
        return 'unknown';
      }
      case 'un': return e.op === '!' ? 'bool' : this.ty(e.e, scope);
      case 'tern': { const a = this.ty(e.a, scope); return a === this.ty(e.b, scope) ? a : 'unknown'; }
      case 'call': {
        if (e.fn.k !== 'id') return 'unknown';
        const n = e.fn.name;
        const uf = this.lookupFunc(n, scope);
        if (uf) return this.funcTy(uf, scope);
        if (['len', 'abs', 'sign', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'floor', 'round', 'ceil', 'ln', 'log',
          'pow', 'sqrt', 'exp', 'norm', 'min', 'max', 'lookup'].includes(n)) return 'num';
        if (n === 'str') return 'str';
        if (['concat', 'cross', 'rands'].includes(n)) return 'list';
        return 'unknown';
      }
      case 'member': return 'num';
      case 'let': return this.ty(e.body, scope);
      default: return 'unknown';
    }
  }

  /** The items of a vector expression like [a, b, c], r * [cos(a), sin(a), 0] or p + [1, 0, 0]. */
  vecItems(e: Expr, scope: Scope): Expr[] | null {
    if (e.k === 'vec') return e.items.every((x) => !x.k.startsWith('lc-')) ? e.items as Expr[] : null;
    // a vector times a list would be a dot product (a number), never a position: the other side is a number
    const scalar = (x: Expr) => { const t = this.ty(x, scope); return t !== 'list' && t !== 'matrix' && t !== 'range'; };
    if (e.k === 'bin' && (e.op === '*' || e.op === '/')) {
      const a = this.vecItems(e.a, scope);
      if (a && scalar(e.b)) return a.map((x) => ({ k: 'bin', op: e.op, a: x, b: e.b, pos: e.pos }) as Expr);
      const b = e.op === '*' ? this.vecItems(e.b, scope) : null;
      if (b && scalar(e.a)) return b.map((x) => ({ k: 'bin', op: '*', a: e.a, b: x, pos: e.pos }) as Expr);
      return null;
    }
    if (e.k === 'bin' && (e.op === '+' || e.op === '-')) {
      const a = this.vecItems(e.a, scope), b = this.vecItems(e.b, scope);
      if (a && b && a.length === b.length) return a.map((x, i) => ({ k: 'bin', op: e.op, a: x, b: b[i], pos: e.pos }) as Expr);
      return null;
    }
    if (e.k === 'un' && e.op === '-') {
      const a = this.vecItems(e.e, scope);
      return a ? a.map((x) => (x.k === 'num' ? { ...x, v: -x.v } : { k: 'un', op: '-', e: x, pos: e.pos }) as Expr) : null;
    }
    return null;
  }

  /** For rotate()/scale(): is the value a number? Unknown arithmetic (a * 360 / n) counts as a number. */
  numberish(e: Expr, scope: Scope): Ty {
    const t = this.ty(e, scope);
    if (t !== 'unknown') return t;
    return e.k === 'bin' || e.k === 'un' || e.k === 'tern' ? 'num' : 'unknown';
  }

  private funcTyBusy = new Set<CallableInfo['decl']>();
  /** The kind of value a user function returns (from its body, ignoring its parameters). */
  funcTy(f: CallableInfo, scope: Scope): Ty {
    if (!f.decl || f.decl.k !== 'function' || this.funcTyBusy.has(f.decl)) return 'unknown';
    this.funcTyBusy.add(f.decl);
    try {
      const inner = new Scope(scope, 'function');
      for (const p of f.decl.params) inner.vars.set(p.name, { forma: p.name, ty: p.def ? this.ty(p.def, scope) : 'unknown' });
      let body: Expr = f.decl.body;
      while (body.k === 'let' || ((body.k === 'assert' || body.k === 'echo') && body.body)) {
        if (body.k === 'let') {
          for (const a of body.assigns) inner.vars.set(a.name, { forma: a.name, ty: this.ty(a.e, inner) });
          body = body.body;
        } else body = body.body!;
      }
      if (body.k === 'tern') {
        const a = this.ty(body.a, inner), b = this.ty(body.b, inner);
        return a === b ? a : a === 'unknown' ? b : b === 'unknown' ? a : 'unknown';
      }
      return this.ty(body, inner);
    } finally {
      this.funcTyBusy.delete(f.decl);
    }
  }

  /** A condition: Forma needs true/false where OpenSCAD accepts any value. */
  cond(e: Expr, scope: Scope): string {
    const t = this.ty(e, scope);
    const c = this.ex(e, scope);
    if (t === 'unknown' && (e.k === 'id' || e.k === 'index' || e.k === 'member' || e.k === 'call')) {
      // OpenSCAD treats undef, 0, "" and [] as false: Forma needs a real true/false
      this.helpers.add('scadTrue');
      return `scadTrue(${c[0]})`;
    }
    if (t === 'bool' || t === 'unknown') return c[0];
    if (t === 'num') return `${wrap(c, P.range)} != 0`;
    if (t === 'list' || t === 'matrix' || t === 'str') return `${wrap(c, P.post)}.count > 0`;
    return c[0];
  }

  ex(e: Expr, scope: Scope): Code {
    switch (e.k) {
      case 'num': return [fmtNum(e.v), e.v < 0 ? P.un : P.post];
      case 'str': return [fmtStr(e.v), P.post];
      case 'bool': return [e.v ? 'true' : 'false', P.post];
      case 'undef':
        this.undefUsed(e.pos);
        return ['.undef', P.post];
      case 'id': return this.idRef(e.name, e.pos, scope);
      case 'vec': return this.vec(e, scope);
      case 'range': return [this.rangeCode(e, scope, true), P.post];
      case 'bin': return this.binary(e, scope);
      case 'un': {
        if (e.op === '!') return [`!${wrap([this.cond(e.e, scope), this.ty(e.e, scope) === 'num' ? P.cmp : P.un], P.un)}`, P.un];
        if (this.ty(e.e, scope) === 'list' || this.ty(e.e, scope) === 'matrix') return [`${wrap(this.ex(e.e, scope), P.mul)} * -1`, P.mul];
        return [`-${wrap(this.ex(e.e, scope), P.un)}`, P.un];
      }
      case 'tern': {
        const c = this.cond(e.c, scope);
        const ct: Code = [c, this.ty(e.c, scope) === 'num' ? P.cmp : this.ex(e.c, scope)[1]];
        return [`${wrap(ct, P.or)} ? ${wrap(this.ex(e.a, scope), P.or)} : ${wrap(this.ex(e.b, scope), P.tern)}`, P.tern];
      }
      case 'index': return [`${wrap(this.ex(e.obj, scope), P.post)}[${this.ex(e.idx, scope)[0]}]`, P.post];
      case 'member': {
        if (!['x', 'y', 'z'].includes(e.name)) { this.err(`.${e.name} is not supported (only .x, .y, .z)`, e.pos); return ['0', P.post]; }
        return [`${wrap(this.ex(e.obj, scope), P.post)}.${e.name}`, P.post];
      }
      case 'call': return this.call(e, scope);
      case 'let': {
        // let(a = ...) expr  →  the values are put in place of the names
        let body: Expr = e.body;
        const map = new Map<string, Expr>();
        for (const a of e.assigns) map.set(a.name, substExpr(a.e, map));
        body = substExpr(body, map);
        return this.ex(body, scope);
      }
      case 'echo': case 'assert':
        if (!e.body) return ['0', P.post];
        if (e.k === 'assert') this.warnOnce('assert-expr', 'assert() inside an expression is left out', e.pos);
        return this.ex(e.body, scope);
      case 'lambda': {
        const sub = new Scope(scope, 'block');
        const pNames: string[] = [];
        for (const p of e.params) {
          const fn = this.alloc(sub, ident(p.name));
          sub.vars.set(p.name, { forma: fn, ty: 'unknown', param: true });
          pNames.push(fn);
        }
        const body = this.ex(e.body, sub)[0];
        return [`{ ${pNames.length ? pNames.join(', ') + ' ' : ''}in ${body} }`, P.post];
      }
    }
  }

  undefUsed(pos: SPos): void {
    this.warnOnce('undef', 'uses undef: Forma writes it as .undef, so a missing value still stops the build with a clear error '
      + 'where OpenSCAD would quietly continue', pos);
  }

  private idRef(name: string, pos: SPos, scope: Scope): Code {
    if (name === 'PI') return ['pi', P.post];
    const v = scope.findVar(name);
    if (v) return [v.forma, P.post];
    switch (name) {
      case '$fn': return ['0', P.post];
      case '$fa': return ['12', P.post];
      case '$fs': return ['2', P.post];
      case '$t':
        if (this.isLib) {
          this.warnOnce('$t', '$t (animation time) in a library is treated as 0', pos);
          return ['0', P.post];
        }
        if (this.timeName === null) {
          this.timeName = this.alloc(this.fileScope, 't');
          this.paramLines.push(`param ${this.timeName} = 0 in 0...1.animate()`);
          this.c.params.push(this.timeName);
        }
        return [this.timeName, P.post];
      case '$preview': return ['false', P.post];
      case '$children':
        if (scope.inModule()) return ['children.count', P.post];
        return ['0', P.post];
      case 'undef': this.undefUsed(pos); return ['.undef', P.post];
    }
    if (name.startsWith('$')) {
      this.err(`uses the special variable ${name}, which Forma doesn't have`, pos);
      return ['0', P.post];
    }
    if (scope.findFunc(name) || this.lookupFunc(name, scope)) {
      this.err(`uses the function '${name}' as a value; Forma can't pass functions around`, pos);
      return ['0', P.post];
    }
    if (!this.c.depsFailed) this.err(`unknown variable '${name}' (OpenSCAD would treat it as undef)`, pos);
    return ['0', P.post];
  }

  private vec(e: Expr & { k: 'vec' }, scope: Scope): Code {
    if (e.items.every((x) => !x.k.startsWith('lc-'))) {
      return [`[${(e.items as Expr[]).map((x) => this.ex(x, scope)[0]).join(', ')}]`, P.post];
    }
    const segs: string[] = [];
    let plain: string[] = [];
    for (const it of e.items) {
      if (!it.k.startsWith('lc-')) { plain.push(this.ex(it as Expr, scope)[0]); continue; }
      if (plain.length) { segs.push(`[${plain.join(', ')}]`); plain = []; }
      segs.push(this.gen(it, scope)[0]);
    }
    if (plain.length) segs.push(`[${plain.join(', ')}]`);
    if (segs.length === 1) return [segs[0], P.post];
    return [`concat(${segs.join(', ')})`, P.post];
  }

  /** A list-comprehension element → Forma code that gives a list. */
  private gen(el: Elem, scope: Scope): Code {
    switch (el.k) {
      case 'lc-each': {
        const inner = el.e;
        if (inner.k.startsWith('lc-')) return this.gen(inner, scope);
        const ex = inner as Expr;
        if (ex.k === 'range') return [this.rangeCode(ex, scope, true), P.post];
        return this.ex(ex, scope);
      }
      case 'lc-for': {
        if (!el.assigns.length) return this.gen(el.body, scope);
        const [a, ...rest] = el.assigns;
        const body: Elem = rest.length ? { k: 'lc-for', assigns: rest, body: el.body, pos: el.pos } : el.body;
        const lv: string[] = (el as any).loopVars ?? [];
        if (this.isScalarStep(a, lv, scope)) {
          // for (i = [0:n], a = i * 10): a single value works like a let
          const map = new Map<string, Expr>([[a.name, a.e]]);
          const next = substElem(body, map);
          if (next.k === 'lc-for') (next as any).loopVars = [...lv, a.name];
          return this.gen(next, scope);
        }
        if (body.k === 'lc-for') (body as any).loopVars = [...lv, a.name];
        const src = this.seqCode(a.e, scope, true);
        const sc = new Scope(scope, 'block');
        const v = this.alloc(sc, ident(a.name));
        sc.vars.set(a.name, { forma: v, ty: this.elemTy(a.e, scope) });
        let b: Elem = body;
        while (b.k === 'lc-let') {
          const map = new Map<string, Expr>();
          for (const as of b.assigns) map.set(as.name, substExpr(as.e, map));
          b = substElem(b.body, map);
        }
        if (!b.k.startsWith('lc-')) {
          const ec = this.ex(b as Expr, sc)[0];
          return [`${src}.map { ${v} in ${ec} }`, P.post];
        }
        if (b.k === 'lc-if' && !b.else && !b.then.k.startsWith('lc-')) {
          const cc = this.cond(b.cond, sc);
          const ec = this.ex(b.then as Expr, sc)[0];
          const filtered = `${src}.filter { ${v} in ${cc} }`;
          return [ec === v ? filtered : `${filtered}.map { ${v} in ${ec} }`, P.post];
        }
        if (b.k === 'lc-each' && b.e.k === 'id' && b.e.name === a.name && a.e.k !== 'range') {
          this.helpers.add('scadFlat');
          return [`scadFlat(${src})`, P.post];
        }
        if (b.k === 'lc-each' && !b.e.k.startsWith('lc-')) {
          this.helpers.add('scadFlat');
          return [`scadFlat(${src}.map { ${v} in ${this.ex(b.e as Expr, sc)[0]} })`, P.post];
        }
        this.helpers.add('scadFlat');
        return [`scadFlat(${src}.map { ${v} in ${this.gen(b, sc)[0]} })`, P.post];
      }
      case 'lc-if': {
        const c = this.cond(el.cond, scope);
        const t = this.gen(el.then, scope)[0];
        const f = el.else ? this.gen(el.else, scope)[0] : '[]';
        return [`(${c} ? ${t} : ${f})`, P.post];
      }
      case 'lc-let': {
        const map = new Map<string, Expr>();
        for (const a of el.assigns) map.set(a.name, substExpr(a.e, map));
        return this.gen(substElem(el.body, map), scope);
      }
      case 'lc-cfor':
        this.err("uses a C-style for (init; condition; next) list comprehension, which Forma doesn't have", el.pos);
        return ['[]', P.post];
      default:
        return [`[${this.ex(el as Expr, scope)[0]}]`, P.post];
    }
  }

  /** The thing a for loop goes over. */
  private seqCode(e: Expr, scope: Scope, forMethod: boolean): string {
    if (e.k === 'range') return this.rangeCode(e, scope, forMethod);
    return wrap(this.ex(e, scope), forMethod ? P.post : P.tern);
  }

  private rangeCode(e: Expr & { k: 'range' }, scope: Scope, parens: boolean): string {
    const int = (x: Expr) => x.k === 'num' && Number.isInteger(x.v);
    if (!e.step && int(e.lo) && int(e.hi)) {
      const r = `${fmtNum((e.lo as any).v)}...${fmtNum((e.hi as any).v)}`;
      return parens ? `(${r})` : r;
    }
    if (e.step && e.step.k === 'num' && e.step.v === 1 && int(e.lo) && int(e.hi)) {
      const r = `${fmtNum((e.lo as any).v)}...${fmtNum((e.hi as any).v)}`;
      return parens ? `(${r})` : r;
    }
    const step = e.step ? this.ex(e.step, scope)[0] : '1';
    return `stride(from: ${this.ex(e.lo, scope)[0]}, through: ${this.ex(e.hi, scope)[0]}, by: ${step})`;
  }

  private binary(e: Expr & { k: 'bin' }, scope: Scope): Code {
    const op = e.op;
    if (op === '&&' || op === '||') {
      const prec = op === '&&' ? P.and : P.or;
      const side = (x: Expr) => {
        const t = this.ty(x, scope);
        const c = this.cond(x, scope);
        return wrap([c, t === 'num' ? P.cmp : t === 'list' || t === 'matrix' || t === 'str' ? P.cmp : this.ex(x, scope)[1]], prec + (x === e.b ? 1 : 0));
      };
      return [`${side(e.a)} ${op} ${side(e.b)}`, prec];
    }
    const a = this.ex(e.a, scope), b = this.ex(e.b, scope);
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) return [`${wrap(a, P.range)} ${op} ${wrap(b, P.range)}`, P.cmp];
    if (op === '+' || op === '-') return [`${wrap(a, P.add)} ${op} ${wrap(b, P.mul)}`, P.add];
    if (op === '*') {
      const ta = this.ty(e.a, scope), tb = this.ty(e.b, scope);
      if (ta === 'list' && tb === 'list') return [`dot(${a[0]}, ${b[0]})`, P.post];
      if (ta === 'matrix' && tb === 'matrix') { this.helpers.add('scadMatMul'); return [`scadMatMul(${a[0]}, ${b[0]})`, P.post]; }
      if (ta === 'matrix' && tb === 'list') { this.helpers.add('scadMatVec'); return [`scadMatVec(${a[0]}, ${b[0]})`, P.post]; }
      if (ta === 'list' && tb === 'matrix') { this.helpers.add('scadVecMat'); return [`scadVecMat(${a[0]}, ${b[0]})`, P.post]; }
    }
    if ((op === '/' || op === '%') && e.b.k === 'id' && scope.findVar(e.b.name)?.lit === 0) {
      // the divisor defaults to 0: OpenSCAD quietly gives infinity there, Forma would stop with an error
      this.helpers.add('scadDiv');
      return [`scadDiv(${a[0]}, ${b[0]})`, P.post];
    }
    if (op === '*' || op === '/' || op === '%') return [`${wrap(a, P.mul)} ${op} ${wrap(b, P.un)}`, P.mul];
    if (op === '^') return [`${wrap(a, P.post)} ^ ${wrap(b, P.un)}`, P.pow];
    return [`${a[0]} ${op} ${b[0]}`, P.tern];
  }

  private call(e: Expr & { k: 'call' }, scope: Scope): Code {
    const args = e.args.filter((a) => !a.name || !a.name.startsWith('$'));
    const formatDynamicArgs = () => args.map((a) => {
      const val = this.ex(a.e, scope)[0];
      return a.name ? `${ident(a.name)}: ${val}` : val;
    }).join(', ');
    if (e.fn.k !== 'id') {
      const fnCode = this.ex(e.fn, scope);
      return [`${wrap(fnCode, P.post)}(${formatDynamicArgs()})`, P.post];
    }
    const name = e.fn.name;
    const user = this.lookupFunc(name, scope);
    if (user) {
      this.c.uses(user);
      const cargs = this.callArgs(name, user, e.args, scope, e.pos, false);
      if (cargs === null) return ['0', P.post];
      return [`${user.prefix}${user.forma}(${cargs})`, P.post];
    }
    const fnVar = scope.findVar(name);
    if (fnVar) {
      return [`${fnVar.forma}(${formatDynamicArgs()})`, P.post];
    }
    const A = (i: number) => (args[i] ? this.ex(args[i].e, scope) : (['0', P.post] as Code));
    const all = () => args.map((a) => this.ex(a.e, scope)[0]).join(', ');
    const need = (n: number) => {
      if (args.length < n) this.err(`${name}() needs ${n} value${n > 1 ? 's' : ''}`, e.pos);
    };
    switch (name) {
      case 'abs': case 'sign': case 'sqrt': case 'exp': case 'floor': case 'ceil': case 'round': case 'norm':
        need(1);
        return [`${name}(${A(0)[0]})`, P.post];
      case 'pow': need(2); return [`pow(${A(0)[0]}, ${A(1)[0]})`, P.post];
      case 'min': case 'max': return [`${name}(${all()})`, P.post];
      case 'cross': {
        need(2);
        const la = args[0] ? this.vecItems(args[0].e, scope) : null;
        if (la && la.length === 3) return [`cross(${A(0)[0]}, ${A(1)[0]})`, P.post];
        this.helpers.add('scadCross');
        return [`scadCross(${A(0)[0]}, ${A(1)[0]})`, P.post];
      }
      case 'sin': case 'cos': case 'tan': {
        need(1);
        const x = args[0]?.e;
        if (x && x.k === 'num') return [`${name}(${fmtNum(x.v)}deg)`, P.post];
        return [`${name}(${wrap(A(0), P.mul)} * 1deg)`, P.post];
      }
      case 'asin': case 'acos': case 'atan':
        need(1);
        return [`${name}(${A(0)[0]}) / 1deg`, P.mul];
      case 'atan2': need(2); return [`atan2(${A(0)[0]}, ${A(1)[0]}) / 1deg`, P.mul];
      case 'ln': need(1); return [`log(${A(0)[0]})`, P.post];
      case 'log':
        if (args.length >= 2) return [`log(${A(1)[0]}) / log(${A(0)[0]})`, P.mul];
        need(1);
        return [`log10(${A(0)[0]})`, P.post];
      case 'len': need(1); return [`${wrap(A(0), P.post)}.count`, P.post];
      case 'concat': {
        const parts = args.map((a) => {
          const t = this.ty(a.e, scope);
          const c = this.ex(a.e, scope)[0];
          return t === 'list' || t === 'matrix' || t === 'unknown' || t === 'range' ? c : `[${c}]`;
        });
        if (!parts.length) return ['[]', P.post];
        return [`concat(${parts.join(', ')})`, P.post];
      }
      case 'str': {
        const parts = args.map((a) => (a.e.k === 'str' ? escInterp(a.e.v) : `\\(${this.ex(a.e, scope)[0]})`));
        return ['"' + parts.join('') + '"', P.post];
      }
      case 'lookup':
        need(2);
        this.helpers.add('scadLookup');
        return [`scadLookup(${A(0)[0]}, ${A(1)[0]})`, P.post];
      case 'rands': {
        need(3);
        const seed = args[3] ? A(3)[0] : '1';
        if (!args[3]) this.warnOnce('rands', 'rands() without a seed gets the fixed seed 1, so the random values differ from OpenSCAD', e.pos);
        else this.warnOnce('rands-seed', 'rands() gives different random values than OpenSCAD (the same seed is used)', e.pos);
        return [`Random(seed: ${seed}).list(count: ${A(2)[0]}, in: ${wrap(A(0), P.add)}...${wrap(A(1), P.add)})`, P.post];
      }
      case 'is_undef':
        need(1);
        this.undefUsed(e.pos);
        return [`${wrap(A(0), P.range)} == .undef`, P.cmp];
      case 'is_list':
        need(1);
        return [`isList(${A(0)[0]})`, P.post];
      case 'is_num':
        need(1);
        return [`isNumber(${A(0)[0]})`, P.post];
      case 'is_string':
        need(1);
        return [`isString(${A(0)[0]})`, P.post];
      case 'is_bool':
        need(1);
        return [`isBool(${A(0)[0]})`, P.post];
      case 'is_function':
        need(1);
        return [`isFunction(${A(0)[0]})`, P.post];
      case 'chr': {
        need(1);
        if (args.length === 1) {
          const t = this.ty(args[0].e, scope);
          if (t === 'num') return [`chr(${A(0)[0]})`, P.post];
          if (t === 'list') return [`${wrap(A(0), P.post)}.map { c in chr(c) }.join("")`, P.post];
          this.helpers.add('scadChr');
          return [`scadChr(${A(0)[0]})`, P.post];
        }
        return [`[${args.map((_, i) => A(i)[0]).join(', ')}].map { c in chr(c) }.join("")`, P.post];
      }
      case 'ord':
        need(1);
        return [`ord(${A(0)[0]})`, P.post];
      case 'version': return ['[2021, 1, 0]', P.post];
      case 'version_num': return ['20210100', P.post];
      case 'search': case 'textmetrics': case 'fontmetrics':
      case 'parent_module': case 'import': case 'object': case 'has_key':
        this.err(`uses ${name}(), which Forma doesn't have yet`, e.pos);
        return ['0', P.post];
      default:
        if (!this.c.depsFailed && !this.c.funcLiteralSeen) this.err(`unknown function '${name}' (not defined in this file or its include/use files)`, e.pos);
        return ['0', P.post];
    }
  }
}

// ---- small helpers -----------------------------------------------------------------------------

/** May the shape's origin be away from 0 (so .rotate/.scale would act around another point)? */
function effMoved(p: Piece): boolean {
  if (p.t === 'stmt') return p.moved;
  return p.moved || p.tl !== null || p.tail !== '';
}

function usesNames(e: Expr, names: string[]): boolean {
  let found = false;
  const visit = (x: any): void => {
    if (found || !x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(visit); return; }
    if (x.k === 'id' && names.includes(x.name)) { found = true; return; }
    for (const key of Object.keys(x)) if (key !== 'pos') visit(x[key]);
  };
  visit(e);
  return found;
}

function halfOf(c: Code): string {
  if (/^-?[0-9.]+$/.test(c[0])) return fmtNum(parseFloat(c[0]) / 2);
  return `${wrap(c, P.mul)} / 2`;
}

/** [[x, y], ...] written with plain numbers, or null. */
function literalPoints(e: Expr): [number, number][] | null {
  if (e.k !== 'vec') return null;
  const num = (x: Expr): number | null => (x.k === 'num' ? x.v : x.k === 'un' && x.op === '-' && x.e.k === 'num' ? -x.e.v : null);
  const out: [number, number][] = [];
  for (const it of e.items) {
    if (it.k !== 'vec' || it.items.length !== 2) return null;
    const x = num(it.items[0] as Expr), y = num(it.items[1] as Expr);
    if (x === null || y === null) return null;
    out.push([x, y]);
  }
  return out;
}

function area2(p: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
    s += x0 * y1 - x1 * y0;
  }
  return s;
}

function numList(e: Expr): number[] | null {
  if (e.k !== 'vec') return null;
  const out: number[] = [];
  for (const it of e.items) {
    if (it.k !== 'num') return null;
    out.push(it.v);
  }
  return out;
}

function isSimple(e: Expr): boolean {
  return e.k === 'id' || e.k === 'num' || (e.k === 'index' && isSimple(e.obj) && isSimple(e.idx)) || (e.k === 'member' && isSimple(e.obj));
}

function literalValue(e: Expr): number | string | boolean | number[] | undefined {
  if (e.k === 'num' || e.k === 'str' || e.k === 'bool') return e.v;
  if (e.k === 'vec') { const l = numList(e); return l ?? undefined; }
  return undefined;
}

function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let cur = '', inStr = false;
  for (const ch of s) {
    if (ch === '"') inStr = !inStr;
    if (ch === ',' && !inStr) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function escInterp(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
}

/** Replaces names by expressions (for let), respecting names that inner lets and comprehensions rebind. */
function substExpr(e: Expr, map: Map<string, Expr>): Expr {
  if (!map.size) return e;
  const S = (x: Expr) => substExpr(x, map);
  switch (e.k) {
    case 'id': return map.get(e.name) ?? e;
    case 'vec': return { ...e, items: e.items.map((x) => substElem(x, map)) };
    case 'range': return { ...e, lo: S(e.lo), hi: S(e.hi), step: e.step ? S(e.step) : null };
    case 'bin': return { ...e, a: S(e.a), b: S(e.b) };
    case 'un': return { ...e, e: S(e.e) };
    case 'tern': return { ...e, c: S(e.c), a: S(e.a), b: S(e.b) };
    case 'call': return { ...e, fn: e.fn, args: e.args.map((a) => ({ ...a, e: S(a.e) })) };
    case 'index': return { ...e, obj: S(e.obj), idx: S(e.idx) };
    case 'member': return { ...e, obj: S(e.obj) };
    case 'let': {
      let m = map;
      const assigns: Assign[] = [];
      for (const a of e.assigns) {
        assigns.push({ ...a, e: substExpr(a.e, m) });
        if (m.has(a.name)) { m = new Map(m); m.delete(a.name); }
      }
      return { ...e, assigns, body: substExpr(e.body, m) };
    }
    case 'echo': case 'assert': return { ...e, args: e.args.map((a) => ({ ...a, e: S(a.e) })), body: e.body ? S(e.body) : null };
    case 'lambda': {
      const m = new Map(map);
      for (const p of e.params) m.delete(p.name);
      return { ...e, body: substExpr(e.body, m) };
    }
    default: return e;
  }
}

function substElem(el: Elem, map: Map<string, Expr>): Elem {
  if (!map.size) return el;
  switch (el.k) {
    case 'lc-for': {
      let m = map;
      const assigns: Assign[] = [];
      for (const a of el.assigns) {
        assigns.push({ ...a, e: substExpr(a.e, m) });
        if (m.has(a.name)) { m = new Map(m); m.delete(a.name); }
      }
      return { ...el, assigns, body: substElem(el.body, m) };
    }
    case 'lc-if': return { ...el, cond: substExpr(el.cond, map), then: substElem(el.then, map), else: el.else ? substElem(el.else, map) : null };
    case 'lc-let': {
      let m = map;
      const assigns: Assign[] = [];
      for (const a of el.assigns) {
        assigns.push({ ...a, e: substExpr(a.e, m) });
        if (m.has(a.name)) { m = new Map(m); m.delete(a.name); }
      }
      return { ...el, assigns, body: substElem(el.body, m) };
    }
    case 'lc-each': return { ...el, e: substElem(el.e, map) };
    case 'lc-cfor': return el;
    default: return substExpr(el as Expr, map);
  }
}

// ---- public API ----------------------------------------------------------------------------------

/** Converts an OpenSCAD model (with its include/use files) to Forma source files. */
export function convertScad(opts: ScadConvertOptions): ScadConvertResult {
  return new Converter(opts).run();
}
