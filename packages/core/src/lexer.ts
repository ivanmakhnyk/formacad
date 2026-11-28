import { FormaError, Pos } from './errors.js';

export type Dim = null | 'len' | 'area' | 'vol' | 'angle';

export const KEYWORDS = new Set(['let', 'param', 'component', 'func', 'struct', 'return', 'import', 'export',
  'for', 'in', 'if', 'else', 'true', 'false']);
export const UNITS: Record<string, [number, Dim]> = {
  mm: [1.0, 'len'], cm: [10.0, 'len'], m: [1000.0, 'len'], deg: [1.0, 'angle'], rad: [180.0 / Math.PI, 'angle'],
};
const OPS3 = ['..<', '...'];
const OPS2 = ['<=', '>=', '==', '!=', '&&', '||', '->'];
const OPS1 = new Set('(){}[],:.=+-*/%^<>!?;');

const isDigit = (c: string) => c >= '0' && c <= '9';
const isAlpha = (c: string) => /^\p{L}$/u.test(c);
const isAlnum = (c: string) => /^[\p{L}\p{N}]$/u.test(c);

export type TokKind = 'num' | 'str' | 'fstr' | 'id' | 'kw' | 'op' | 'eof';

export class Tok {
  constructor(public kind: TokKind, public val: any, public pos: Pos, public nl: boolean) {}

  desc(): string {
    if (this.kind === 'eof') return 'end of file';
    if (this.kind === 'str') return `text "${this.val}"`;
    if (this.kind === 'fstr') return 'interpolated text';
    if (this.kind === 'num') return `number '${this.val[2]}'`;
    return `'${this.val}'`;
  }
}

export function lex(source: string, file: string | null = null): Tok[] {
  const src = Array.from(source); // index by code points, like Python strings
  const toks: Tok[] = [];
  let i = 0, line = 1, col = 1, nl = true;
  const n = src.length;
  const startsWith = (s: string, at: number) => {
    for (let k = 0; k < s.length; k++) if (src[at + k] !== s[k]) return false;
    return true;
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { i++; line++; col = 1; nl = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; col++; continue; }
    if (startsWith('//', i)) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (startsWith('/*', i)) {
      let end = -1;
      for (let k = i + 2; k < n - 1; k++) if (src[k] === '*' && src[k + 1] === '/') { end = k; break; }
      if (end < 0) throw new FormaError('comment started with /* is never closed with */', [line, col, file]);
      const chunk = src.slice(i, end + 2);
      const nls = chunk.filter((ch) => ch === '\n').length;
      if (nls) {
        line += nls;
        col = chunk.length - chunk.lastIndexOf('\n');
        nl = true;
      } else {
        col += chunk.length;
      }
      i = end + 2;
      continue;
    }
    const pos: Pos = [line, col, file];
    const start = i;
    if (isDigit(c)) {
      while (i < n && isDigit(src[i])) i++;
      if (i + 1 < n && src[i] === '.' && isDigit(src[i + 1])) {
        i++;
        while (i < n && isDigit(src[i])) i++;
      }
      const numtext = src.slice(start, i).join('');
      let j = i;
      while (j < n && (isAlpha(src[j]) || src[j] === '_')) j++;
      const unit = src.slice(i, j).join('');
      if (unit && !(unit in UNITS)) {
        throw new FormaError(`unknown unit '${unit}' after ${numtext}; use mm, cm, m, deg or rad`, pos);
      }
      const [scale, dim]: [number, Dim] = unit ? UNITS[unit] : [1.0, null];
      i = j;
      toks.push(new Tok('num', [parseFloat(numtext) * scale, dim, src.slice(start, i).join('')], pos, nl));
    } else if (c === '"') {
      i++;
      const buf: string[] = [];
      let parts: Array<{ kind: 'lit'; text: string } | { kind: 'expr'; text: string; pos: Pos }> | null = null;
      for (;;) {
        if (i >= n || src[i] === '\n') throw new FormaError('text started with " is never closed', pos);
        if (src[i] === '\\' && i + 1 < n) {
          const e = src[i + 1];
          if (e === '(') {
            if (!parts) parts = [];
            if (buf.length) { parts.push({ kind: 'lit', text: buf.join('') }); buf.length = 0; }
            const exprPos: Pos = [line, col + (i - start) + 2, file];
            i += 2;
            const eBuf: string[] = [];
            let depth = 1;
            let inStr = false;
            while (i < n && depth > 0) {
              if (src[i] === '\n') throw new FormaError('unclosed \\( ... ) inside text', exprPos);
              if (inStr) {
                if (src[i] === '\\' && i + 1 < n) { eBuf.push(src[i], src[i + 1]); i += 2; continue; }
                if (src[i] === '"') inStr = false;
                eBuf.push(src[i]);
                i++;
                continue;
              }
              if (src[i] === '"') { inStr = true; eBuf.push(src[i]); i++; continue; }
              if (src[i] === '(') depth++;
              else if (src[i] === ')') {
                depth--;
                if (depth === 0) { i++; break; }
              }
              eBuf.push(src[i]);
              i++;
            }
            if (depth !== 0) throw new FormaError('unclosed \\( ... ) inside text', exprPos);
            parts.push({ kind: 'expr', text: eBuf.join(''), pos: exprPos });
            continue;
          }
          buf.push(e === 'n' ? '\n' : e === 't' ? '\t' : e);
          i += 2;
          continue;
        }
        if (src[i] === '"') { i++; break; }
        buf.push(src[i]);
        i++;
      }
      if (parts) {
        if (buf.length) parts.push({ kind: 'lit', text: buf.join('') });
        toks.push(new Tok('fstr', parts, pos, nl));
      } else {
        toks.push(new Tok('str', buf.join(''), pos, nl));
      }
    } else if (isAlpha(c) || c === '_') {
      while (i < n && (isAlnum(src[i]) || src[i] === '_')) i++;
      const word = src.slice(start, i).join('');
      toks.push(new Tok(KEYWORDS.has(word) ? 'kw' : 'id', word, pos, nl));
    } else {
      let op: string | null = null;
      for (const cand of [...OPS3, ...OPS2]) {
        if (startsWith(cand, i)) { op = cand; break; }
      }
      if (op === null) {
        if (!OPS1.has(c)) throw new FormaError(`unexpected character '${c}'`, pos);
        op = c;
      }
      i += op.length;
      toks.push(new Tok('op', op, pos, nl));
    }
    col += i - start;
    nl = false;
  }
  toks.push(new Tok('eof', null, [line, col, file], true));
  return toks;
}
