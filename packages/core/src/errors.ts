/** Position in a source file: [line, column, file]. Lines and columns start at 1. */
export type Pos = [number, number, string | null];

export class FormaError extends Error {
  msg: string;
  line: number | null;
  col: number | null;
  file: string | null;

  constructor(msg: string, pos?: Pos | null) {
    super(msg);
    this.msg = msg;
    this.line = pos ? pos[0] : null;
    this.col = pos ? pos[1] : null;
    this.file = pos && pos.length > 2 ? pos[2] : null;
  }
}

/** What kind of mistake an error is, so an AI agent can decide how to fix it. */
export type ErrorKind = 'syntax' | 'name' | 'unit' | 'type' | 'geometry' | 'io' | 'timeout' | 'error';

export function errorKind(message: string): ErrorKind {
  const m = message.toLowerCase();
  if (/timed out|time limit/.test(m)) return 'timeout';
  if (/can't find|file not found|outside the allowed|can't read|not a (png|valid)/.test(m)) return 'io';
  if (/unknown name|has no (parameter|property|method|field|object)|has nothing called|unknown (color|built-in layer|standard library|topic)|there is no 'param/.test(m)) return 'name';
  if (/expected .*(\)|\}|\]|'|name|value|expression)|unexpected|unclosed|unterminated|missing '|invalid character/.test(m)) return 'syntax';
  if (/can't (add|subtract|multiply|divide|take the remainder|compare)|needs an angle|\bunits?\b|mm²|mm³|would give mm/.test(m)) return 'unit';
  if (/empty|flat 2d|2d and 3d|closed mesh|open edges|nested too deeply|recursion|didn't create any shapes|doesn't create any shapes/.test(m)) return 'geometry';
  if (/must be|expects|expected|needs|got /.test(m)) return 'type';
  return 'error';
}

/** Pulls the "did you mean 'X'?" suggestion out of a message, if there is one. */
export function errorHint(message: string): string | null {
  const m = /\((did you mean '[^']+'\?)\)/.exec(message);
  if (m) return m[1];
  const t = / — (.+)$/.exec(message);
  return t ? t[1] : null;
}

/** Two lines: the source line with its number, and a caret under the column. */
export function errorExcerpt(source: string | null, line: number | null, column: number | null): string | null {
  if (source === null || !line) return null;
  const lines = source.split(/\r?\n/);
  const text = lines[line - 1];
  if (text === undefined) return null;
  const gutter = `${line} | `;
  const caretAt = Math.max(0, Math.min((column ?? 1) - 1, text.length));
  return `${gutter}${text}\n${' '.repeat(gutter.length - 2)}| ${' '.repeat(caretAt)}^`;
}
