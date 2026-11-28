// Syntax highlighting for Forma code, line by line (so errors can be marked by line and column).

const KEYWORDS = new Set(['let', 'param', 'component', 'func', 'struct', 'return', 'import', 'export', 'for', 'in', 'if', 'else',
  'true', 'false', 'as']);

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Tok = [cls: string, text: string];

/** Splits one line into classed tokens. `inComment` carries an open /* comment between lines. */
export function tokenizeLine(line: string, inComment: boolean): { toks: Tok[]; inComment: boolean } {
  const toks: Tok[] = [];
  let i = 0;
  const push = (cls: string, text: string) => { if (text) toks.push([cls, text]); };
  if (inComment) {
    const end = line.indexOf('*/');
    if (end < 0) return { toks: [['c', line]], inComment: true };
    push('c', line.slice(0, end + 2));
    i = end + 2;
    inComment = false;
  }
  const re = /(\/\/.*$)|(\/\*)|("(?:[^"\\]|\\.)*"?)|(\d+(?:\.\d+)?(?:mm|cm|m|deg|rad)?)|([\p{L}_][\p{L}\p{N}_]*)|(\.\.<|\.\.\.|->|[(){}\[\],:.=+\-*\/%^<>!?;&|])|(\s+)|(.)/uy;
  while (i < line.length) {
    re.lastIndex = i;
    const m = re.exec(line);
    if (!m) break;
    const [text, comment, blockStart, str, num, ident, op] = m;
    if (comment) push('c', text);
    else if (blockStart) {
      const end = line.indexOf('*/', i + 2);
      if (end < 0) { push('c', line.slice(i)); return { toks, inComment: true }; }
      push('c', line.slice(i, end + 2));
      i = end + 2;
      continue;
    } else if (str) push('s', text);
    else if (num) push('n', text);
    else if (ident) {
      const prev = toks.length ? toks[toks.length - 1][1] : '';
      if (KEYWORDS.has(text)) push('k', text);
      else if (prev === '.') push('m', text);
      else if (/^[A-Z]/.test(text)) push('t', text);
      else if (line.slice(re.lastIndex).trimStart().startsWith(':') && /[(,]\s*$/.test(line.slice(0, i))) push('l', text);
      else push('', text);
    } else if (op) push('o', text);
    else push('', text);
    i = re.lastIndex;
  }
  return { toks, inComment };
}

/**
 * HTML for the whole source: one <div class="l"> per line. If `error` is given, its line gets the
 * class "err" and the word at the error column is wrapped in <span class="squiggle">.
 */
export function highlight(source: string, error?: { line: number; col: number } | null): string {
  const lines = source.split('\n');
  let inComment = false;
  const out: string[] = [];
  lines.forEach((line, idx) => {
    const res = tokenizeLine(line, inComment);
    inComment = res.inComment;
    let html = '';
    let col = 1;
    const errHere = error && error.line === idx + 1 ? error : null;
    // column positions count code points, like the engine
    for (const [cls, text] of res.toks) {
      const cps = Array.from(text);
      const start = col, end = col + cps.length;
      let inner: string;
      if (errHere && errHere.col >= start && errHere.col < end) {
        const k = errHere.col - start;
        const before = cps.slice(0, k).join(''), rest = cps.slice(k).join('');
        const m = /^[\p{L}\p{N}_.]+|^./u.exec(rest)!;
        inner = escapeHtml(before) + `<span class="squiggle">${escapeHtml(m[0])}</span>` + escapeHtml(rest.slice(m[0].length));
      } else {
        inner = escapeHtml(text);
      }
      html += cls ? `<span class="h-${cls}">${inner}</span>` : inner;
      col = end;
    }
    if (errHere && errHere.col >= col) html += '<span class="squiggle"> </span>';
    out.push(`<div class="l${errHere ? ' err' : ''}">${html || '&#8203;'}</div>`);
  });
  return out.join('');
}
