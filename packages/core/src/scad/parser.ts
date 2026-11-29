// OpenSCAD source → AST. Written from scratch from the public OpenSCAD language documentation;
// no code from the OpenSCAD project is used. Only what the converter needs is kept:
// positions (line, column), comments (for Customizer annotations) and the statement tree.

export interface SPos { line: number; col: number }

export class ScadSyntaxError extends Error {
  constructor(message: string, public pos: SPos) {
    super(message);
  }
}

// ---- lexer ----------------------------------------------------------------------------------

type TKind = 'num' | 'str' | 'id' | 'op' | 'path' | 'eof';

export interface STok { kind: TKind; val: string; num?: number; pos: SPos; }

export interface SComment { line: number; endLine: number; text: string; block: boolean; trailing: boolean }

const OPS2 = ['<=', '>=', '==', '!=', '&&', '||'];
const OPS1 = new Set('+-*/%^<>=!?:;,.()[]{}#'.split(''));

export function lexScad(src: string): { toks: STok[]; comments: SComment[] } {
  const toks: STok[] = [];
  const comments: SComment[] = [];
  let i = 0, line = 1, col = 1;
  const n = src.length;
  let lastTokLine = 0;
  const adv = (k: number) => {
    for (let j = 0; j < k; j++) {
      if (src[i] === '\n') { line++; col = 1; } else col++;
      i++;
    }
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '﻿') { adv(1); continue; }
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      comments.push({ line, endLine: line, text: src.slice(i + 2, j), block: false, trailing: lastTokLine === line });
      adv(j - i);
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const start: SPos = { line, col };
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new ScadSyntaxError('a /* comment is never closed', start);
      const text = src.slice(i + 2, end);
      const startLine = line;
      const trailing = lastTokLine === line;
      adv(end + 2 - i);
      comments.push({ line: startLine, endLine: line, text, block: true, trailing });
      continue;
    }
    const pos: SPos = { line, col };
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i, i + 64))!;
      // a number glued to letters is an identifier in OpenSCAD (e.g. 3d_part)
      const after = src[i + m[0].length] ?? '';
      if (/[A-Za-z_$]/.test(after) && !/[eE]/.test(m[0])) {
        let j = i;
        while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
        toks.push({ kind: 'id', val: src.slice(i, j), pos });
        adv(j - i);
      } else {
        toks.push({ kind: 'num', val: m[0], num: parseFloat(m[0]), pos });
        adv(m[0].length);
      }
      lastTokLine = pos.line;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      toks.push({ kind: 'id', val: word, pos });
      adv(j - i);
      lastTokLine = pos.line;
      // include <path> / use <path>
      if ((word === 'include' || word === 'use')) {
        let k = i;
        while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === '<') {
          const close = src.indexOf('>', k + 1);
          const nl = src.indexOf('\n', k + 1);
          if (close < 0 || (nl >= 0 && nl < close)) throw new ScadSyntaxError(`${word} <...> is never closed with '>'`, { line, col: col + (k - i) });
          adv(k - i);
          const ppos: SPos = { line, col };
          toks.push({ kind: 'path', val: src.slice(k + 1, close).trim(), pos: ppos });
          adv(close + 1 - k);
        }
      }
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let out = '';
      for (;;) {
        if (j >= n) throw new ScadSyntaxError('a text started with " is never closed', pos);
        const ch = src[j];
        if (ch === '"') break;
        if (ch === '\\' && j + 1 < n) {
          const e = src[j + 1];
          if (e === 'n') out += '\n';
          else if (e === 't') out += '\t';
          else if (e === 'r') out += '\r';
          else if (e === 'x' && /^[0-9a-fA-F]{2}/.test(src.slice(j + 2, j + 4))) { out += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16)); j += 2; }
          else if (e === 'u' && /^[0-9a-fA-F]{4}/.test(src.slice(j + 2, j + 6))) { out += String.fromCodePoint(parseInt(src.slice(j + 2, j + 6), 16)); j += 4; }
          else if (e === 'U' && /^[0-9a-fA-F]{6}/.test(src.slice(j + 2, j + 8))) { out += String.fromCodePoint(parseInt(src.slice(j + 2, j + 8), 16)); j += 6; }
          else out += e;
          j += 2;
          continue;
        }
        out += ch;
        j++;
      }
      toks.push({ kind: 'str', val: out, pos });
      adv(j + 1 - i);
      lastTokLine = line;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two)) {
      toks.push({ kind: 'op', val: two, pos });
      adv(2);
      lastTokLine = pos.line;
      continue;
    }
    if (OPS1.has(c)) {
      toks.push({ kind: 'op', val: c, pos });
      adv(1);
      lastTokLine = pos.line;
      continue;
    }
    throw new ScadSyntaxError(`unexpected character '${c}'`, pos);
  }
  toks.push({ kind: 'eof', val: '', pos: { line, col } });
  return { toks, comments };
}

// ---- AST ------------------------------------------------------------------------------------

export type Expr =
  | { k: 'num'; v: number; pos: SPos }
  | { k: 'str'; v: string; pos: SPos }
  | { k: 'bool'; v: boolean; pos: SPos }
  | { k: 'undef'; pos: SPos }
  | { k: 'id'; name: string; pos: SPos }
  | { k: 'vec'; items: Elem[]; pos: SPos }
  | { k: 'range'; lo: Expr; step: Expr | null; hi: Expr; pos: SPos }
  | { k: 'bin'; op: string; a: Expr; b: Expr; pos: SPos }
  | { k: 'un'; op: string; e: Expr; pos: SPos }
  | { k: 'tern'; c: Expr; a: Expr; b: Expr; pos: SPos }
  | { k: 'call'; fn: Expr; args: Arg[]; pos: SPos }
  | { k: 'index'; obj: Expr; idx: Expr; pos: SPos }
  | { k: 'member'; obj: Expr; name: string; pos: SPos }
  | { k: 'let'; assigns: Assign[]; body: Expr; pos: SPos }
  | { k: 'echo' | 'assert'; args: Arg[]; body: Expr | null; pos: SPos }
  | { k: 'lambda'; params: Param[]; body: Expr; pos: SPos };

/** An element of a list: an expression or a list-comprehension clause. */
export type Elem =
  | Expr
  | { k: 'lc-for'; assigns: Assign[]; body: Elem; pos: SPos }
  | { k: 'lc-cfor'; pos: SPos }
  | { k: 'lc-if'; cond: Expr; then: Elem; else: Elem | null; pos: SPos }
  | { k: 'lc-let'; assigns: Assign[]; body: Elem; pos: SPos }
  | { k: 'lc-each'; e: Elem; pos: SPos };

export interface Arg { name: string | null; e: Expr; pos: SPos }
export interface Param { name: string; def: Expr | null; pos: SPos }
export interface Assign { name: string; e: Expr; pos: SPos }

export type Stmt =
  | { k: 'assign'; name: string; e: Expr; pos: SPos; endLine: number }
  | { k: 'module'; name: string; params: Param[]; body: Stmt[]; pos: SPos }
  | { k: 'function'; name: string; params: Param[]; body: Expr; pos: SPos }
  | { k: 'include' | 'use'; path: string; pos: SPos }
  | { k: 'block'; body: Stmt[]; pos: SPos }
  | { k: 'empty'; pos: SPos }
  | { k: 'if'; cond: Expr; then: Stmt; else: Stmt | null; pos: SPos; mods: string }
  | { k: 'for' | 'intersection_for'; assigns: Assign[]; body: Stmt; pos: SPos; mods: string }
  | { k: 'let'; assigns: Assign[]; body: Stmt; pos: SPos; mods: string }
  | { k: 'inst'; name: string; args: Arg[]; child: Stmt | null; pos: SPos; mods: string };

// ---- parser ---------------------------------------------------------------------------------

export class ScadParser {
  private i = 0;
  constructor(private t: STok[]) {}

  private peek(k = 0): STok { return this.t[Math.min(this.i + k, this.t.length - 1)]; }
  private next(): STok { const tok = this.t[this.i]; if (tok.kind !== 'eof') this.i++; return tok; }
  private isOp(v: string, k = 0): boolean { const t = this.peek(k); return t.kind === 'op' && t.val === v; }
  private isId(v: string, k = 0): boolean { const t = this.peek(k); return t.kind === 'id' && t.val === v; }
  private desc(t: STok): string {
    if (t.kind === 'eof') return 'the end of the file';
    if (t.kind === 'str') return 'a text';
    return `'${t.val}'`;
  }
  private expectOp(v: string, ctx = ''): STok {
    const t = this.peek();
    if (!(t.kind === 'op' && t.val === v)) throw new ScadSyntaxError(`expected '${v}'${ctx}, found ${this.desc(t)}`, t.pos);
    return this.next();
  }
  private expectId(what: string): STok {
    const t = this.peek();
    if (t.kind !== 'id') throw new ScadSyntaxError(`expected ${what}, found ${this.desc(t)}`, t.pos);
    return this.next();
  }

  program(): Stmt[] {
    const out: Stmt[] = [];
    while (this.peek().kind !== 'eof') out.push(this.stmt());
    return out;
  }

  private stmt(): Stmt {
    const t = this.peek();
    if (this.isOp(';')) { this.next(); return { k: 'empty', pos: t.pos }; }
    if (this.isOp('{')) {
      this.next();
      const body: Stmt[] = [];
      while (!this.isOp('}')) {
        if (this.peek().kind === 'eof') throw new ScadSyntaxError("this '{' is never closed with '}'", t.pos);
        body.push(this.stmt());
      }
      this.next();
      return { k: 'block', body, pos: t.pos };
    }
    if (t.kind === 'id' && (t.val === 'include' || t.val === 'use') && this.peek(1).kind === 'path') {
      this.next();
      const p = this.next();
      if (this.isOp(';')) this.next();
      return { k: t.val as 'include' | 'use', path: p.val, pos: t.pos };
    }
    if (this.isId('module') && this.peek(1).kind === 'id') {
      this.next();
      const name = this.next().val;
      const params = this.params();
      const body = this.stmt();
      return { k: 'module', name, params, body: body.k === 'block' ? body.body : [body], pos: t.pos };
    }
    if (this.isId('function') && this.peek(1).kind === 'id' && this.isOp('(', 2)) {
      this.next();
      const name = this.next().val;
      const params = this.params();
      this.expectOp('=', ` after function ${name}(...)`);
      const body = this.expr();
      this.expectOp(';', ' after the function body');
      return { k: 'function', name, params, body, pos: t.pos };
    }
    if (t.kind === 'id' && this.isOp('=', 1)) {
      this.next();
      this.next();
      const e = this.expr();
      const semi = this.expectOp(';', ` after '${t.val} = ...'`);
      return { k: 'assign', name: t.val, e, pos: t.pos, endLine: semi.pos.line };
    }
    return this.inst('');
  }

  private inst(mods: string): Stmt {
    const t = this.peek();
    if (t.kind === 'op' && ['!', '#', '%', '*'].includes(t.val)) {
      this.next();
      return this.inst(mods + t.val);
    }
    if (this.isId('if')) {
      this.next();
      this.expectOp('(', " after 'if'");
      const cond = this.expr();
      this.expectOp(')', ' to close the if condition');
      const then = this.stmt();
      let other: Stmt | null = null;
      if (this.isId('else')) { this.next(); other = this.stmt(); }
      return { k: 'if', cond, then, else: other, pos: t.pos, mods };
    }
    if (t.kind === 'id' && (t.val === 'for' || t.val === 'intersection_for' || t.val === 'let') && this.isOp('(', 1)) {
      this.next();
      const assigns = this.assigns();
      const body = this.stmt();
      return { k: t.val as 'for' | 'intersection_for' | 'let', assigns, body, pos: t.pos, mods };
    }
    if (t.kind === 'eof') throw new ScadSyntaxError("the file ends too early (a '}' may be missing)", t.pos);
    if (t.kind !== 'id') throw new ScadSyntaxError(`unexpected ${this.desc(t)}`, t.pos);
    this.next();
    if (!this.isOp('(')) {
      const nt = this.peek();
      throw new ScadSyntaxError(`expected '(' or '=' after '${t.val}', found ${this.desc(nt)}`, nt.pos);
    }
    const args = this.args();
    let child: Stmt | null;
    if (this.isOp(';')) { this.next(); child = null; }
    else child = this.stmt();
    return { k: 'inst', name: t.val, args, child, pos: t.pos, mods };
  }

  private params(): Param[] {
    this.expectOp('(');
    const out: Param[] = [];
    while (!this.isOp(')')) {
      const id = this.expectId('a parameter name');
      let def: Expr | null = null;
      if (this.isOp('=')) { this.next(); def = this.expr(); }
      out.push({ name: id.val, def, pos: id.pos });
      if (!this.isOp(',')) break;
      this.next();
    }
    this.expectOp(')', ' to close the parameter list');
    return out;
  }

  private args(): Arg[] {
    this.expectOp('(');
    const out: Arg[] = [];
    while (!this.isOp(')')) {
      const p = this.peek().pos;
      let name: string | null = null;
      if (this.peek().kind === 'id' && this.isOp('=', 1)) { name = this.next().val; this.next(); }
      out.push({ name, e: this.expr(), pos: p });
      if (!this.isOp(',')) break;
      this.next();
    }
    this.expectOp(')', ' to close the argument list');
    return out;
  }

  private assigns(): Assign[] {
    this.expectOp('(');
    const out: Assign[] = [];
    while (!this.isOp(')')) {
      const id = this.expectId('a name');
      this.expectOp('=', ` after '${id.val}'`);
      out.push({ name: id.val, e: this.expr(), pos: id.pos });
      if (!this.isOp(',')) break;
      this.next();
    }
    this.expectOp(')');
    return out;
  }

  // ---- expressions ----

  expr(): Expr {
    const t = this.peek();
    if (this.isId('function') && this.isOp('(', 1)) {
      this.next();
      const params = this.params();
      return { k: 'lambda', params, body: this.expr(), pos: t.pos };
    }
    if (this.isId('let') && this.isOp('(', 1)) {
      this.next();
      const assigns = this.assigns();
      return { k: 'let', assigns, body: this.expr(), pos: t.pos };
    }
    if ((this.isId('echo') || this.isId('assert')) && this.isOp('(', 1)) {
      this.next();
      const args = this.args();
      const body = this.startsExpr() ? this.expr() : null;
      return { k: t.val as 'echo' | 'assert', args, body, pos: t.pos };
    }
    const c = this.or();
    if (this.isOp('?')) {
      const p = this.next().pos;
      const a = this.expr();
      this.expectOp(':', " in 'condition ? a : b'");
      const b = this.expr();
      return { k: 'tern', c, a, b, pos: p };
    }
    return c;
  }

  private startsExpr(): boolean {
    const t = this.peek();
    if (t.kind === 'eof') return false;
    if (t.kind === 'op') return ['(', '[', '-', '+', '!'].includes(t.val);
    return true;
  }

  private bin(next: () => Expr, ops: string[]): Expr {
    let e = next();
    for (;;) {
      const t = this.peek();
      if (t.kind === 'op' && ops.includes(t.val)) {
        this.next();
        e = { k: 'bin', op: t.val, a: e, b: next(), pos: t.pos };
      } else return e;
    }
  }
  private or(): Expr { return this.bin(() => this.and(), ['||']); }
  private and(): Expr { return this.bin(() => this.eq(), ['&&']); }
  private eq(): Expr { return this.bin(() => this.cmp(), ['==', '!=']); }
  private cmp(): Expr { return this.bin(() => this.add(), ['<', '<=', '>', '>=']); }
  private add(): Expr { return this.bin(() => this.mul(), ['+', '-']); }
  private mul(): Expr { return this.bin(() => this.unary(), ['*', '/', '%']); }

  private unary(): Expr {
    const t = this.peek();
    if (t.kind === 'op' && (t.val === '-' || t.val === '+' || t.val === '!')) {
      this.next();
      const e = this.unary();
      if (t.val === '+') return e;
      if (t.val === '-' && e.k === 'num') return { k: 'num', v: -e.v, pos: t.pos };
      return { k: 'un', op: t.val, e, pos: t.pos };
    }
    return this.pow();
  }

  private pow(): Expr {
    const base = this.postfix();
    if (this.isOp('^')) {
      const p = this.next().pos;
      return { k: 'bin', op: '^', a: base, b: this.unary(), pos: p };
    }
    return base;
  }

  private postfix(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.isOp('(')) { e = { k: 'call', fn: e, args: this.args(), pos: e.pos }; }
      else if (this.isOp('[')) {
        this.next();
        const idx = this.expr();
        this.expectOp(']', ' to close the index');
        e = { k: 'index', obj: e, idx, pos: e.pos };
      } else if (this.isOp('.')) {
        this.next();
        const id = this.expectId("a name after '.'");
        e = { k: 'member', obj: e, name: id.val, pos: e.pos };
      } else return e;
    }
  }

  private primary(): Expr {
    const t = this.next();
    if (t.kind === 'num') return { k: 'num', v: t.num!, pos: t.pos };
    if (t.kind === 'str') return { k: 'str', v: t.val, pos: t.pos };
    if (t.kind === 'id') {
      if (t.val === 'true' || t.val === 'false') return { k: 'bool', v: t.val === 'true', pos: t.pos };
      if (t.val === 'undef') return { k: 'undef', pos: t.pos };
      return { k: 'id', name: t.val, pos: t.pos };
    }
    if (t.kind === 'op' && t.val === '(') {
      const e = this.expr();
      this.expectOp(')');
      return e;
    }
    if (t.kind === 'op' && t.val === '[') return this.vector(t.pos);
    if (t.kind === 'eof') throw new ScadSyntaxError("the file ends too early (a ')', ']' or '}' may be missing)", t.pos);
    throw new ScadSyntaxError(`unexpected ${this.desc(t)}`, t.pos);
  }

  private vector(pos: SPos): Expr {
    if (this.isOp(']')) { this.next(); return { k: 'vec', items: [], pos }; }
    const first = this.elem();
    if (this.isOp(':') && !isClause(first)) {
      this.next();
      const second = this.expr();
      if (this.isOp(':')) {
        this.next();
        const third = this.expr();
        this.expectOp(']', ' to close the range');
        return { k: 'range', lo: first as Expr, step: second, hi: third, pos };
      }
      this.expectOp(']', ' to close the range');
      return { k: 'range', lo: first as Expr, step: null, hi: second, pos };
    }
    const items: Elem[] = [first];
    while (this.isOp(',')) {
      this.next();
      if (this.isOp(']')) break; // trailing comma
      items.push(this.elem());
    }
    this.expectOp(']', ' to close the list');
    return { k: 'vec', items, pos };
  }

  private elem(): Elem {
    const t = this.peek();
    if (this.isId('for') && this.isOp('(', 1)) {
      this.next();
      // C-style for (init; cond; next) is detected and reported later
      const save = this.i;
      this.expectOp('(');
      let depth = 1, cstyle = false;
      for (let j = this.i; j < this.t.length; j++) {
        const tk = this.t[j];
        if (tk.kind === 'op' && (tk.val === '(' || tk.val === '[')) depth++;
        if (tk.kind === 'op' && (tk.val === ')' || tk.val === ']')) { depth--; if (depth === 0) break; }
        if (depth === 1 && tk.kind === 'op' && tk.val === ';') { cstyle = true; break; }
      }
      this.i = save;
      if (cstyle) {
        let d = 0;
        do {
          const tk = this.next();
          if (tk.kind === 'op' && tk.val === '(') d++;
          if (tk.kind === 'op' && tk.val === ')') d--;
          if (tk.kind === 'eof') break;
        } while (d > 0);
        this.elem();
        return { k: 'lc-cfor', pos: t.pos };
      }
      const assigns = this.assigns();
      return { k: 'lc-for', assigns, body: this.elem(), pos: t.pos };
    }
    if (this.isId('if') && this.isOp('(', 1)) {
      this.next();
      this.expectOp('(');
      const cond = this.expr();
      this.expectOp(')');
      const then = this.elem();
      let other: Elem | null = null;
      if (this.isId('else')) { this.next(); other = this.elem(); }
      return { k: 'lc-if', cond, then, else: other, pos: t.pos };
    }
    if (this.isId('let') && this.isOp('(', 1)) {
      // let inside a comprehension applies to the element that follows
      const save = this.i;
      this.next();
      const assigns = this.assigns();
      if (this.peekIsClause()) return { k: 'lc-let', assigns, body: this.elem(), pos: t.pos };
      this.i = save;
    }
    if (this.isId('each')) {
      this.next();
      return { k: 'lc-each', e: this.elem(), pos: t.pos };
    }
    if (this.isOp('(') && this.parenClause()) {
      this.next();
      const e = this.elem();
      this.expectOp(')');
      return e;
    }
    return this.expr();
  }

  private peekIsClause(): boolean {
    return (this.isId('for') || this.isId('if') || this.isId('let') || this.isId('each')) && (this.isOp('(', 1) || this.isId('each'));
  }

  private parenClause(): boolean {
    return (this.isId('for', 1) || this.isId('if', 1) || this.isId('each', 1)) && (this.isOp('(', 2) || this.isId('each', 1));
  }
}

function isClause(e: Elem): boolean {
  return e.k.startsWith('lc-');
}

export function parseScad(src: string): { prog: Stmt[]; comments: SComment[] } {
  const { toks, comments } = lexScad(src);
  return { prog: new ScadParser(toks).program(), comments };
}
