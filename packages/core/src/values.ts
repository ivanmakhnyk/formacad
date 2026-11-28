import { FormaError, Pos } from './errors.js';
import { Dim } from './lexer.js';
import { Node, Param } from './parser.js';
import { suggest } from './difflib.js';
import { BBox3, bboxOf, I3, Mat3, matDet, makePoly, Poly, Vec3 } from './geometry.js';
import type { ShapeMeta } from './bevel.js';
import type { TtfFont } from './ttf.js';

export const DIM_EXP: Record<string, number> = { null: 0, len: 1, area: 2, vol: 3 };
export const EXP_DIM: Dim[] = [null, 'len', 'area', 'vol'];
export const SUFFIX: Record<string, string> = { len: 'mm', area: 'mm²', vol: 'mm³', angle: 'deg', null: '' };

export const dimExp = (d: Dim) => DIM_EXP[String(d)];

/** A number with a dimension: plain (null), mm, mm², mm³ or degrees. */
export class Q {
  constructor(public v: number, public dim: Dim = null) {}

  toString(): string {
    let s = this.v.toFixed(4);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0' || s === '') s = '0';
    return s + SUFFIX[String(this.dim)];
  }
}

export class Enum {
  constructor(public name: string) {}
  toString(): string {
    return '.' + this.name;
  }
}

export class Closure {
  constructor(public params: string[], public body: Node[], public env: Env, public pos: Pos) {}
}

export class Component {
  constructor(public name: string, public params: Param[], public body: Node[], public env: Env, public pos: Pos) {}
}

export class FunctionValue extends Component {}

export class Builtin {
  constructor(public name: string, public fn: (argv: Arg[], clo: Closure | null, pos: Pos) => Value) {}
}

export class Module {
  constructor(public name: string, public env: Env, public path: string) {}
  names(): string[] {
    return [...this.env.vars.keys()].filter((n) => !n.startsWith(' '));
  }
}

export class BBox {
  constructor(public lo: Vec3, public hi: Vec3) {}

  get(name: string, pos: Pos): Value {
    const { lo, hi } = this;
    const props: Record<string, () => Value> = {
      x: () => new Q(hi[0] - lo[0], 'len'), y: () => new Q(hi[1] - lo[1], 'len'), z: () => new Q(hi[2] - lo[2], 'len'),
      width: () => new Q(hi[0] - lo[0], 'len'), depth: () => new Q(hi[1] - lo[1], 'len'),
      height: () => new Q(hi[2] - lo[2], 'len'),
      minX: () => new Q(lo[0], 'len'), minY: () => new Q(lo[1], 'len'), minZ: () => new Q(lo[2], 'len'),
      maxX: () => new Q(hi[0], 'len'), maxY: () => new Q(hi[1], 'len'), maxZ: () => new Q(hi[2], 'len'),
      min: () => lo.map((c) => new Q(c, 'len')), max: () => hi.map((c) => new Q(c, 'len')),
      center: () => lo.map((a, k) => new Q((a + hi[k]) / 2, 'len')),
    };
    if (!(name in props)) throw new FormaError(`bbox has no property '${name}'${suggest(name, Object.keys(props))}`, pos);
    return props[name]();
  }
}

export class LayerValue {
  constructor(
    public name: string,
    public color: string | null = null,
    public opacity = 1,
    public exportable = true,
    public overlay = false,
    public visible = true,
  ) {}

  toString(): string {
    return `Layer("${this.name}")`;
  }
}

export const BUILTIN_LAYERS: Record<'default' | 'debug' | 'reference' | 'hidden', LayerValue> = {
  default: new LayerValue('default', null, 1, true, false, true),
  debug: new LayerValue('debug', '#ff3b30', 0.45, false, true, true),
  reference: new LayerValue('reference', '#6b7a8f', 0.30, false, false, true),
  hidden: new LayerValue('hidden', null, 1, false, false, false),
};

/** A solid (or a flat 2D shape). Rotation/scale act around the shape's own origin; .at() moves that origin. */
export class Shape {
  private _w: Poly[] | null = null;

  constructor(public polys: Poly[], public M: Mat3 = I3, public pos: Vec3 = [0, 0, 0],
              public color: string | null = null, public is2d = false, public meta: ShapeMeta | null = null,
              public layer: LayerValue = BUILTIN_LAYERS.default) {}

  derive(opts: { M?: Mat3; pos?: Vec3; color?: string | null; polys?: Poly[]; meta?: ShapeMeta | null; layer?: LayerValue }): Shape {
    return new Shape(
      opts.polys ?? this.polys,
      opts.M ?? this.M,
      opts.pos ?? this.pos,
      opts.color !== undefined ? opts.color : this.color,
      this.is2d,
      opts.meta !== undefined ? opts.meta : this.meta,
      opts.layer ?? this.layer,
    );
  }

  world(): Poly[] {
    if (this._w === null) {
      const M = this.M, [px, py, pz] = this.pos, col = this.color;
      if (M === I3 && px === 0 && py === 0 && pz === 0 && col === null) {
        this._w = this.polys;
      } else {
        const flip = matDet(M) < 0;
        const out: Poly[] = [];
        for (const p of this.polys) {
          const vs = p.v.map(([x, y, z]) => [
            M[0][0] * x + M[0][1] * y + M[0][2] * z + px,
            M[1][0] * x + M[1][1] * y + M[1][2] * z + py,
            M[2][0] * x + M[2][1] * y + M[2][2] * z + pz,
          ] as Vec3);
          if (flip) vs.reverse();
          const q = makePoly(vs, col !== null ? col : p.c);
          if (q) out.push(q);
        }
        this._w = out;
      }
    }
    return this._w;
  }

  bbox(): BBox3 | null {
    return bboxOf(this.world());
  }
}

export class FontValue {
  constructor(
    public file: string | null = null,
    public size = 10,
    public weight: 'regular' | 'bold' = 'regular',
    public spacing = 1,
    public lineHeight = 1.2,
    public align: 'left' | 'center' | 'right' = 'center',
    public valign: 'baseline' | 'bottom' | 'center' | 'top' = 'center',
    public ttf: TtfFont | null = null,
  ) {}

  toString(): string {
    const name = this.file ? `"${this.file}"` : `Roboto${this.weight === 'bold' ? ' Bold' : ''}`;
    return `Font(${name}, ${new Q(this.size, 'len')})`;
  }
}

export class RangeValue {
  constructor(public lo: Q, public hi: Q, public inclusive = true) {}

  toString(): string {
    return `${this.lo}${this.inclusive ? '...' : '..<'}${this.hi}`;
  }
}

export class RandomValue {
  private state: number;
  readonly seed: number;

  constructor(seed = 0) {
    this.seed = seed;
    let s = (Math.imul(Math.trunc(seed), 0x9e3779b1) ^ 0x6d2b79f5) >>> 0;
    if (s === 0) s = 0x6d2b79f5;
    this.state = s;
  }

  /** Next uniform float in [0, 1) using deterministic Mulberry32. */
  nextUnit(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  toString(): string {
    return `Random(seed: ${this.seed})`;
  }
}

export class StructType {
  constructor(
    public name: string,
    public fields: [string, any, Pos][],
    public methods: Map<string, FunctionValue>,
    public env: Env,
    public pos: Pos,
  ) {}

  toString(): string {
    return `<struct ${this.name}>`;
  }
}

export class StructInstance {
  constructor(
    public type: StructType,
    public fields: Map<string, Value>,
  ) {}

  toString(): string {
    const parts = [...this.fields.entries()].map(([k, v]) => `${k}: ${show(v)}`);
    return `${this.type.name}(${parts.join(', ')})`;
  }
}

export type Value = Q | boolean | string | Value[] | Shape | FontValue | LayerValue | RangeValue | RandomValue | StructType | StructInstance | Enum | Closure | Component | Builtin | BBox | Module | null;
export type Arg = [string | null, Value, Pos];

export class Env {
  vars = new Map<string, Value>();
  constructor(public parent: Env | null = null) {}

  has(name: string): boolean {
    for (let e: Env | null = this; e; e = e.parent) if (e.vars.has(name)) return true;
    return false;
  }

  lookup(name: string): Value {
    for (let e: Env | null = this; e; e = e.parent) if (e.vars.has(name)) return e.vars.get(name)!;
    throw new Error('KeyError: ' + name);
  }

  names(): Set<string> {
    const out = new Set<string>();
    for (let e: Env | null = this; e; e = e.parent) for (const k of e.vars.keys()) out.add(k);
    return out;
  }

  define(name: string, val: Value, pos: Pos): void {
    if (this.vars.has(name)) throw new FormaError(`'${name}' is already defined here; pick another name`, pos);
    this.vars.set(name, val);
  }
}

export function typename(v: Value): string {
  if (v instanceof Q) {
    return ({ len: 'a length', area: 'an area', vol: 'a volume', angle: 'an angle', null: 'a number' } as any)[String(v.dim)];
  }
  if (typeof v === 'boolean') return 'true/false';
  if (typeof v === 'string') return 'text';
  if (Array.isArray(v)) return 'a list';
  if (v instanceof Shape) return 'a shape';
  if (v instanceof FontValue) return 'a font';
  if (v instanceof LayerValue) return 'a layer';
  if (v instanceof RangeValue) return 'a range';
  if (v instanceof RandomValue) return 'a random generator';
  if (v instanceof StructType) return `struct '${v.name}'`;
  if (v instanceof StructInstance) return `${v.type.name}`;
  if (v instanceof Enum) return `the option '${v}'`;
  if (v instanceof Component || v instanceof Builtin || v instanceof Closure) return 'a function';
  if (v instanceof BBox) return 'a bounding box';
  if (v instanceof Module) return `the module '${v.name}'`;
  if (v === null || v === undefined) return 'nothing';
  return typeof v;
}

export function show(v: Value): string {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return '[' + v.map(show).join(', ') + ']';
  if (typeof v === 'string') return v;
  if (v instanceof Shape) {
    const bb = v.bbox();
    if (bb) return `Shape(size: ${[0, 1, 2].map((k) => new Q(bb[1][k] - bb[0][k], 'len')).join(' x ')})`;
    return 'Shape(empty)';
  }
  if (v === null || v === undefined) return 'None';
  if (v instanceof Q || v instanceof Enum || v instanceof FontValue || v instanceof LayerValue || v instanceof RangeValue || v instanceof RandomValue || v instanceof StructType || v instanceof StructInstance) return v.toString();
  if (v instanceof Module) return `<module ${v.name}>`;
  return `<${typename(v)}>`;
}

export function flattenShapes(v: Value, out: Shape[]): void {
  if (v instanceof Shape) out.push(v);
  else if (Array.isArray(v)) for (const x of v) flattenShapes(x, out);
}
