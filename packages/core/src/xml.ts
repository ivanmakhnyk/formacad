// A small, dependency-free XML parser — enough for SVG and 3MF files.
// Comments, processing instructions, DOCTYPE and text content are skipped, like ElementTree does
// for the parts Forma reads.

export interface XmlElement {
  tag: string;                 // local name, without namespace prefix
  qname: string;               // name as written, e.g. "svg:path"
  attrs: Map<string, string>;  // names as written, e.g. "p:path"
  children: XmlElement[];
}

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return e in ENTITIES ? ENTITIES[e] : m;
  });
}

export function localName(name: string): string {
  const i = name.indexOf(':');
  return i >= 0 ? name.slice(i + 1) : name;
}

/** The value of an attribute whose local name is `name` (any namespace prefix). */
export function attrLocal(el: XmlElement, name: string): string | undefined {
  for (const [k, v] of el.attrs) if (k === name || k.endsWith(':' + name)) return v;
  return undefined;
}

export function* iterElements(el: XmlElement): Generator<XmlElement> {
  yield el;
  for (const c of el.children) yield* iterElements(c);
}

export function parseXml(text: string): XmlElement {
  let i = 0;
  const n = text.length;
  let line = 1;
  const fail = (msg: string): never => {
    line = text.slice(0, i).split('\n').length;
    throw new XmlError(`${msg}: line ${line}`);
  };
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  const nameRe = /[^\s/>=]+/y;
  const attrRe = /\s*([^\s/>=]+)\s*=\s*("([^"]*)"|'([^']*)')/y;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      if (text.slice(i).trim()) fail('text outside the root element');
      break;
    }
    if (!stack.length && text.slice(i, lt).trim()) fail('syntax error');
    i = lt;
    if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4);
      if (e < 0) fail('unclosed comment');
      i = e + 3;
    } else if (text.startsWith('<?', i)) {
      const e = text.indexOf('?>', i + 2);
      if (e < 0) fail('unclosed processing instruction');
      i = e + 2;
    } else if (text.startsWith('<![CDATA[', i)) {
      const e = text.indexOf(']]>', i + 9);
      if (e < 0) fail('unclosed CDATA');
      i = e + 3;
    } else if (text.startsWith('<!', i)) {
      // DOCTYPE, possibly with an internal subset in [ ... ]
      let depth = 0;
      let j = i + 2;
      for (; j < n; j++) {
        const c = text[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      if (j >= n) fail('unclosed declaration');
      i = j + 1;
    } else if (text.startsWith('</', i)) {
      nameRe.lastIndex = i + 2;
      const m = nameRe.exec(text);
      if (!m) fail('bad closing tag');
      const close = m![0];
      const top = stack.pop();
      if (!top || top.qname !== close) fail(`mismatched tag </${close}>`);
      const gt = text.indexOf('>', nameRe.lastIndex);
      if (gt < 0) fail('unclosed tag');
      i = gt + 1;
    } else {
      nameRe.lastIndex = i + 1;
      const m = nameRe.exec(text);
      if (!m) fail('syntax error');
      const qname = m![0];
      let j = nameRe.lastIndex;
      const attrs = new Map<string, string>();
      for (;;) {
        attrRe.lastIndex = j;
        const a = attrRe.exec(text);
        if (!a) break;
        attrs.set(a[1], decodeEntities(a[3] ?? a[4] ?? ''));
        j = attrRe.lastIndex;
      }
      while (j < n && /\s/.test(text[j])) j++;
      let selfClosing = false;
      if (text[j] === '/' && text[j + 1] === '>') { selfClosing = true; j += 2; }
      else if (text[j] === '>') j += 1;
      else fail('not well-formed (invalid token)');
      const el: XmlElement = { tag: localName(qname), qname, attrs, children: [] };
      if (stack.length) stack[stack.length - 1].children.push(el);
      else if (root) fail('junk after document element');
      else root = el;
      if (!selfClosing) stack.push(el);
      i = j;
    }
  }
  if (stack.length) fail(`unclosed element <${stack[stack.length - 1].qname}>`);
  if (!root) { i = n; fail('no element found'); }
  return root!;
}
