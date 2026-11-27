// Everything the engine needs from the outside world. The CLI implements it with the disk;
// the website and the VSCode extension can implement it with virtual or workspace files.

export interface Host {
  /** Reads a file as bytes; throws if it is missing. */
  readBytes(path: string): Uint8Array;
  /** True if the path is an existing file. */
  isFile(path: string): boolean;
  /** Directory used for relative paths when no file is known. */
  cwd(): string;
}

export function readText(host: Host, path: string): string {
  return new TextDecoder('utf-8').decode(host.readBytes(path));
}

/** In-memory files, e.g. for the browser or for tests: { "/project/main.forma": "..." }. */
export class MemoryHost implements Host {
  private files = new Map<string, Uint8Array>();

  constructor(files: Record<string, string | Uint8Array> = {}, private dir = '/') {
    for (const [k, v] of Object.entries(files)) this.write(k, v);
  }

  write(path: string, data: string | Uint8Array): void {
    this.files.set(normalize(path), typeof data === 'string' ? new TextEncoder().encode(data) : data);
  }

  readBytes(path: string): Uint8Array {
    const f = this.files.get(normalize(path));
    if (!f) throw new Error(`No such file: '${path}'`);
    return f;
  }

  isFile(path: string): boolean {
    return this.files.has(normalize(path));
  }

  cwd(): string {
    return this.dir;
  }
}

// ---- paths: forward slashes everywhere; "C:/..." is understood as absolute ----------------

const toSlash = (p: string) => p.replace(/\\/g, '/');

export function isAbsolute(p: string): boolean {
  p = toSlash(p);
  return p.startsWith('/') || /^[A-Za-z]:\//.test(p);
}

export function normalize(p: string): string {
  p = toSlash(p);
  let prefix = '';
  const drive = /^[A-Za-z]:/.exec(p);
  if (drive) { prefix = drive[0]; p = p.slice(2); }
  const abs = p.startsWith('/');
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!abs) out.push('..');
    } else {
      out.push(part);
    }
  }
  const body = out.join('/');
  return prefix + (abs ? '/' + body : body || '.');
}

export function join(...parts: string[]): string {
  let acc = '';
  for (const part of parts) {
    if (!part) continue;
    acc = isAbsolute(part) || !acc ? toSlash(part) : acc.replace(/\/$/, '') + '/' + toSlash(part);
  }
  return normalize(acc || '.');
}

export function dirname(p: string): string {
  p = normalize(p);
  const i = p.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  if (/^[A-Za-z]:$/.test(p.slice(0, i))) return p.slice(0, i + 1);
  return p.slice(0, i);
}

export function basename(p: string): string {
  p = toSlash(p);
  return p.slice(p.lastIndexOf('/') + 1);
}

/** Like Python's os.path.splitext(...)[1]: ".stl", or "" (a leading dot is not an extension). */
export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  if (i <= 0) return '';
  let k = 0;
  while (b[k] === '.') k++;
  return i >= k ? b.slice(i) : '';
}

export function stem(p: string): string {
  const b = basename(p);
  const e = extname(b);
  return e ? b.slice(0, -e.length) : b;
}

export function relative(from: string, to: string): string {
  const a = normalize(from).split('/').filter(Boolean);
  const b = normalize(to).split('/').filter(Boolean);
  if (a[0] !== b[0] && (/:$/.test(a[0] ?? '') || /:$/.test(b[0] ?? ''))) return normalize(to);
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return [...a.slice(k).map(() => '..'), ...b.slice(k)].join('/') || '.';
}
