import { FormaError, Pos } from './errors.js';
import { lex, Tok } from './lexer.js';

/**
 * AST nodes are arrays: [kind, pos, ...fields] — the same shape as in the Python reference engine.
 *   statements:  let/param [k, pos, name, expr] · component/func [k, pos, name, params, body]
 *                return/export/expr [k, pos, expr] · import [k, pos, path, alias]
 *                for [k, pos, var, iter, body] · if [k, pos, cond, body, elseBody|null]
 *   expressions: num [k, pos, value, dim] · str/bool [k, pos, value] · name/enum [k, pos, name]
 *                list [k, pos, items] · bin [k, pos, op, a, b] · neg/not [k, pos, e]
 *                range [k, pos, lo, hi, inclusive] · ternary [k, pos, cond, a, b]
 *                member [k, pos, obj, name] · index [k, pos, obj, idx]
 *                call [k, pos, callee, args: [label|null, expr, pos][], closure|null]
 *                closure [k, pos, params: string[], body]
 */
export type Node = any[];
export type Param = [string, Node | null];

export class Parser {
  private i = 0;

  constructor(private t: Tok[]) {}

  peek(k = 0): Tok {
    return this.t[Math.min(this.i + k, this.t.length - 1)];
  }

  next(): Tok {
    const tok = this.t[this.i];
    if (tok.kind !== 'eof') this.i++;
    return tok;
  }

  isOp(v: string, k = 0): boolean {
    const tok = this.peek(k);
    return tok.kind === 'op' && tok.val === v;
  }

  isKw(v: string, k = 0): boolean {
    const tok = this.peek(k);
    return tok.kind === 'kw' && tok.val === v;
  }

  expectOp(v: string, context = ''): Tok {
    const tok = this.peek();
    if (!(tok.kind === 'op' && tok.val === v)) {
      throw new FormaError(`expected '${v}'${context}, found ${tok.desc()}`, tok.pos);
    }
    return this.next();
  }

  expectId(what = 'a name'): Tok {
    const tok = this.peek();
    if (tok.kind !== 'id') throw new FormaError(`expected ${what}, found ${tok.desc()}`, tok.pos);
    return this.next();
  }

  // ---- statements --------------------------------------------------------------

  program(): Node[] {
    return this.stmtList(true);
  }

  stmtList(top = false, opened: Pos | null = null): Node[] {
    const stmts: Node[] = [];
    for (;;) {
      while (this.isOp(';')) this.next();
      const tok = this.peek();
      if (tok.kind === 'eof') {
        if (!top) throw new FormaError("this '{' is never closed — add a matching '}'", opened ?? tok.pos);
        return stmts;
      }
      if (!top && this.isOp('}')) return stmts;
      stmts.push(this.stmt());
      const after = this.peek();
      if (!(after.nl || after.kind === 'eof' || (after.kind === 'op' && (after.val === '}' || after.val === ';')))) {
        if (after.kind === 'op' && after.val === '=') {
          throw new FormaError("use 'let name = value' to define a value", after.pos);
        }
        throw new FormaError(`expected a new line before ${after.desc()}`, after.pos);
      }
    }
  }

  block(what: string): Node[] {
    const opened = this.expectOp('{', ' to start ' + what).pos;
    const body = this.stmtList(false, opened);
    this.expectOp('}', ' to close ' + what);
    return body;
  }

  stmt(): Node {
    const tok = this.peek();
    if (tok.kind === 'kw') {
      const kw = tok.val;
      if (kw === 'let' || kw === 'param') {
        this.next();
        const name = this.expectId(`a name after ${kw}`).val;
        this.expectOp('=', ` after '${kw} ${name}'`);
        let valExpr = this.expr();
        const stripAnimate = (node: Node): [Node, { pos: Pos; args: [string | null, Node, Pos][]; closure: Node | null } | null] => {
          if (node[0] === 'call' && node[2][0] === 'member' && node[2][3] === 'animate') {
            return [node[2][2], { pos: node[2][1], args: node[3], closure: node[4] }];
          }
          return [node, null];
        };
        let constraint: any = null;
        if (kw === 'param' && !this.peek().nl && this.peek().kind === 'kw' && this.peek().val === 'in') {
          this.next();
          let spec = this.expr();
          let animateCall: { pos: Pos; args: [string | null, Node, Pos][]; closure: Node | null } | null = null;
          [spec, animateCall] = stripAnimate(spec);
          if (spec[0] === 'range') {
            if (!spec[4]) throw new FormaError("use inclusive '...' for param ranges (for example 10mm...50mm)", spec[1]);
            let hiExpr: Node = spec[3];
            if (!animateCall) [hiExpr, animateCall] = stripAnimate(hiExpr);
            let stepExpr: Node | null = null;
            if (!this.peek().nl && this.isOp(',')) {
              this.next();
              const label = this.expectId("expected 'step:' after ',' in param range");
              if (label.val !== 'step') throw new FormaError(`unknown param option '${label.val}' (expected 'step')`, label.pos);
              this.expectOp(':', " after 'step'");
              stepExpr = this.expr();
              if (!animateCall) [stepExpr, animateCall] = stripAnimate(stepExpr);
            }
            constraint = { kind: 'range', min: spec[2], max: hiExpr, step: stepExpr, animate: animateCall };
          } else {
            if (animateCall) {
              throw new FormaError("'.animate()' requires a numeric range like 0deg...360deg, not an options list", animateCall.pos);
            }
            constraint = { kind: 'options', expr: spec };
          }
        } else if (kw === 'param') {
          const [, badAnim] = stripAnimate(valExpr);
          if (badAnim) {
            throw new FormaError("'.animate()' requires a range (for example: param angle = 0deg in 0deg...360deg.animate())", badAnim.pos);
          }
        }
        return [kw, tok.pos, name, valExpr, constraint];
      }
      if (kw === 'component') {
        this.next();
        const name = this.expectId('a component name').val;
        const params = this.paramList('component');
        const body = this.block(`component '${name}'`);
        return ['component', tok.pos, name, params, body];
      }
      if (kw === 'func') {
        this.next();
        const name = this.expectId('a function name').val;
        const params = this.paramList('function');
        if (this.isOp('->')) {
          this.next();
          this.typeAnn("a result type after '->' (for example Length)");
        }
        const body = this.block(`function '${name}'`);
        return ['func', tok.pos, name, params, body];
      }
      if (kw === 'struct') {
        this.next();
        const name = this.expectId('a struct name').val;
        const opened = this.expectOp('{', ` to start struct '${name}'`).pos;
        const fields: [string, Node | null, Pos][] = [];
        const methods: Node[] = [];
        for (;;) {
          while (this.isOp(';')) this.next();
          const t = this.peek();
          if (t.kind === 'eof') throw new FormaError("this '{' is never closed — add a matching '}'", opened);
          if (this.isOp('}')) { this.next(); break; }
          if (t.kind === 'kw' && t.val === 'func') {
            methods.push(this.stmt());
          } else {
            const ft = this.expectId(`a field name inside struct '${name}'`);
            if (this.isOp(':')) {
              this.next();
              this.typeAnn(`a type after '${ft.val}:'`);
            }
            let def: Node | null = null;
            if (this.isOp('=')) {
              this.next();
              def = this.expr();
            }
            fields.push([ft.val, def, ft.pos]);
          }
          const after = this.peek();
          if (!(after.nl || after.kind === 'eof' || (after.kind === 'op' && (after.val === '}' || after.val === ';')))) {
            throw new FormaError(`expected a new line before ${after.desc()}`, after.pos);
          }
        }
        return ['struct', tok.pos, name, fields, methods];
      }
      if (kw === 'return') {
        this.next();
        return ['return', tok.pos, this.expr()];
      }
      if (kw === 'import') {
        this.next();
        const path = this.peek();
        if (path.kind !== 'str') {
          throw new FormaError('import needs a file name in quotes, like import "parts/bolts.forma"', path.pos);
        }
        this.next();
        let alias: string | null = null;
        if (this.peek().kind === 'id' && this.peek().val === 'as') {
          this.next();
          alias = this.expectId("a name after 'as'").val;
        }
        return ['import', tok.pos, path.val, alias];
      }
      if (kw === 'export') {
        this.next();
        return ['export', tok.pos, this.expr()];
      }
      if (kw === 'for') {
        this.next();
        const v = this.expectId('a loop variable').val;
        if (!this.isKw('in')) throw new FormaError(`expected 'in' after 'for ${v}'`, this.peek().pos);
        this.next();
        const it = this.expr(true);
        return ['for', tok.pos, v, it, this.block('the loop body')];
      }
      if (kw === 'if') return this.ifStmt();
    }
    return ['expr', tok.pos, this.expr()];
  }

  ifStmt(): Node {
    const tok = this.next();
    const cond = this.expr(true);
    const body = this.block("the 'if' body");
    let other: Node[] | null = null;
    if (this.isKw('else')) {
      this.next();
      other = this.isKw('if') ? [this.ifStmt()] : this.block("the 'else' body");
    }
    return ['if', tok.pos, cond, body, other];
  }

  typeAnn(what: string): void {
    if (this.isOp('[')) { // Swift array type: [Length]
      this.next();
      this.typeAnn(what);
      this.expectOp(']', ' to close the array type');
    } else {
      this.expectId(what);
    }
  }

  paramList(what: string): Param[] {
    this.expectOp('(', ` after the ${what} name`);
    const params: Param[] = [];
    while (!this.isOp(')')) {
      const name = this.expectId('a parameter name').val;
      if (this.isOp(':')) {
        this.next();
        this.typeAnn('a type name (for example Length)');
      }
      let def: Node | null = null;
      if (this.isOp('=')) {
        this.next();
        def = this.expr();
      }
      params.push([name, def]);
      if (!this.isOp(',')) break;
      this.next();
    }
    this.expectOp(')', ' to close the parameter list');
    return params;
  }

  // ---- expressions -------------------------------------------------------------

  expr(nt = false): Node {
    const cond = this.orExpr(nt);
    if (this.isOp('?')) {
      const p = this.next().pos;
      const a = this.expr(nt);
      this.expectOp(':', " in 'condition ? value : otherValue'");
      const b = this.expr(nt);
      return ['ternary', p, cond, a, b];
    }
    return cond;
  }

  orExpr(nt: boolean): Node {
    let e = this.andExpr(nt);
    while (this.isOp('||')) {
      const p = this.next().pos;
      e = ['bin', p, '||', e, this.andExpr(nt)];
    }
    return e;
  }

  andExpr(nt: boolean): Node {
    let e = this.cmpExpr(nt);
    while (this.isOp('&&')) {
      const p = this.next().pos;
      e = ['bin', p, '&&', e, this.cmpExpr(nt)];
    }
    return e;
  }

  cmpExpr(nt: boolean): Node {
    let e = this.rangeExpr(nt);
    const tok = this.peek();
    if (tok.kind === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(tok.val)) {
      this.next();
      e = ['bin', tok.pos, tok.val, e, this.rangeExpr(nt)];
    }
    return e;
  }

  rangeExpr(nt: boolean): Node {
    let e = this.addExpr(nt);
    const tok = this.peek();
    if (tok.kind === 'op' && (tok.val === '..<' || tok.val === '...')) {
      this.next();
      e = ['range', tok.pos, e, this.addExpr(nt), tok.val === '...'];
    }
    return e;
  }

  addExpr(nt: boolean): Node {
    let e = this.mulExpr(nt);
    for (;;) {
      const tok = this.peek();
      if (tok.kind === 'op' && (tok.val === '+' || tok.val === '-')) {
        this.next();
        e = ['bin', tok.pos, tok.val, e, this.mulExpr(nt)];
      } else {
        return e;
      }
    }
  }

  mulExpr(nt: boolean): Node {
    let e = this.unary(nt);
    for (;;) {
      const tok = this.peek();
      if (tok.kind === 'op' && (tok.val === '*' || tok.val === '/' || tok.val === '%')) {
        this.next();
        e = ['bin', tok.pos, tok.val, e, this.unary(nt)];
      } else {
        return e;
      }
    }
  }

  unary(nt: boolean): Node {
    const tok = this.peek();
    if (tok.kind === 'op' && tok.val === '-') {
      this.next();
      return ['neg', tok.pos, this.unary(nt)];
    }
    if (tok.kind === 'op' && tok.val === '!') {
      this.next();
      return ['not', tok.pos, this.unary(nt)];
    }
    const base = this.postfix(nt);
    if (this.isOp('^')) {
      const p = this.next().pos;
      return ['bin', p, '^', base, this.unary(nt)];
    }
    return base;
  }

  postfix(nt: boolean): Node {
    let e = this.primary();
    for (;;) {
      const tok = this.peek();
      if (tok.kind === 'op' && tok.val === '.') {
        this.next();
        const ntok = this.expectId("a name after '.'");
        e = ['member', ntok.pos, e, ntok.val];
      } else if (tok.kind === 'op' && tok.val === '[' && !tok.nl) {
        this.next();
        const idx = this.expr();
        this.expectOp(']', ' to close the index');
        e = ['index', e[1], e, idx];
      } else if (tok.kind === 'op' && tok.val === '(' && !tok.nl) {
        const args = this.args();
        let closure: Node | null = null;
        if (this.isOp('{') && !this.peek().nl && !nt) closure = this.closure();
        e = ['call', e[1], e, args, closure];
      } else if (tok.kind === 'op' && tok.val === '{' && !tok.nl && !nt && (e[0] === 'name' || e[0] === 'member')) {
        e = ['call', e[1], e, [], this.closure()];
      } else {
        return e;
      }
    }
  }

  args(): [string | null, Node, Pos][] {
    this.expectOp('(');
    const args: [string | null, Node, Pos][] = [];
    while (!this.isOp(')')) {
      let label: string | null = null;
      const p = this.peek().pos;
      if ((this.peek().kind === 'id' || this.peek().kind === 'kw') && this.isOp(':', 1)) {
        label = this.next().val;
        this.next();
      }
      args.push([label, this.expr(), p]);
      if (!this.isOp(',')) break;
      this.next();
    }
    this.expectOp(')', ' to close the argument list');
    return args;
  }

  closure(): Node {
    const start = this.expectOp('{');
    let params: string[] = [];
    if (this.isKw('in', 0)) {
      this.i += 1;
    } else {
      let k = 0;
      while (this.peek(k).kind === 'id' && (this.isOp(',', k + 1) || this.isKw('in', k + 1))) {
        if (this.isKw('in', k + 1)) {
          params = [];
          for (let j = 0; j <= k; j += 2) params.push(this.peek(j).val);
          this.i += k + 2;
          break;
        }
        k += 2;
      }
    }
    const body = this.stmtList(false, start.pos);
    this.expectOp('}', ' to close the block');
    return ['closure', start.pos, params, body];
  }

  primary(): Node {
    const tok = this.next();
    const k = tok.kind;
    if (k === 'num') return ['num', tok.pos, tok.val[0], tok.val[1]];
    if (k === 'str') return ['str', tok.pos, tok.val];
    if (k === 'fstr') {
      const parts = (tok.val as Array<{ kind: 'lit'; text: string } | { kind: 'expr'; text: string; pos: Pos }>).map((part) => {
        if (part.kind === 'lit') return ['str', tok.pos, part.text];
        if (!part.text.trim()) throw new FormaError('empty interpolation \\() inside text', part.pos);
        const sub = new Parser(lex(part.text, part.pos[2]));
        const expr = sub.expr();
        if (sub.peek().kind !== 'eof') {
          throw new FormaError(`unexpected ${sub.peek().desc()} inside \\( ... )`, part.pos);
        }
        return expr;
      });
      return ['fstr', tok.pos, parts];
    }
    if (k === 'kw' && (tok.val === 'true' || tok.val === 'false')) return ['bool', tok.pos, tok.val === 'true'];
    if (k === 'id') return ['name', tok.pos, tok.val];
    if (k === 'op') {
      if (tok.val === '{') {
        this.i--;
        return this.closure();
      }
      if (tok.val === '(') {
        const e = this.expr();
        this.expectOp(')');
        return e;
      }
      if (tok.val === '[') {
        const items: Node[] = [];
        while (!this.isOp(']')) {
          items.push(this.expr());
          if (!this.isOp(',')) break;
          this.next();
        }
        this.expectOp(']', ' to close the list');
        return ['list', tok.pos, items];
      }
      if (tok.val === '.') {
        const name = this.expectId("a name after '.'").val;
        return ['enum', tok.pos, name];
      }
    }
    throw new FormaError(`unexpected ${tok.desc()}`, tok.pos);
  }
}
