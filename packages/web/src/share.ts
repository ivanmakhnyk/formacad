// Share links: the project's text files are compressed into the URL fragment (#p=...),
// so sharing needs no server.

export const SHARE_SCHEMA_VERSION = 1;
export const MAX_ENCODED_CHARS = 512_000;
export const MAX_DECOMPRESSED_BYTES = 1024 * 1024; // 1 MB
export const MAX_SHARED_FILES = 32;
export const MAX_SHARED_FILE_BYTES = 256 * 1024; // 256 KB

async function pipe(
  data: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  maxOutputBytes?: number,
): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  if (!maxOutputBytes) return new Uint8Array(await new Response(out).arrayBuffer());
  const reader = out.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxOutputBytes) {
        await reader.cancel();
        throw new Error('shared project exceeds the maximum allowed size');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  return merged;
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export interface SharedProject {
  v?: number;
  main: string;
  files: Record<string, string>;
}

function isSafePath(p: string): boolean {
  if (!p || p.length > 200 || p.startsWith('/') || p.includes('\\') || p.includes('\0')) return false;
  return !p.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

export function validateSharedProject(raw: unknown): SharedProject {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('not a Forma project link');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.v !== undefined && obj.v !== SHARE_SCHEMA_VERSION) {
    throw new Error(`unsupported shared project version (${String(obj.v)})`);
  }
  if (typeof obj.main !== 'string' || !isSafePath(obj.main)) {
    throw new Error('invalid main filename in shared project');
  }
  if (!obj.files || typeof obj.files !== 'object' || Array.isArray(obj.files)) {
    throw new Error('not a Forma project link');
  }
  const entries = Object.entries(obj.files as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_SHARED_FILES) {
    throw new Error(`shared project must contain 1–${MAX_SHARED_FILES} files`);
  }
  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (const [k, v] of entries) {
    if (!isSafePath(k)) throw new Error(`invalid filename '${k}' in shared project`);
    if (typeof v !== 'string') throw new Error(`file '${k}' must be text in shared project`);
    const len = new TextEncoder().encode(v).byteLength;
    if (len > MAX_SHARED_FILE_BYTES) throw new Error(`file '${k}' exceeds the shared file size limit`);
    totalBytes += len;
    if (totalBytes > MAX_DECOMPRESSED_BYTES) throw new Error('shared project exceeds the maximum allowed size');
    files[k] = v;
  }
  if (!(obj.main in files)) {
    throw new Error(`main file '${obj.main}' is missing from shared project`);
  }
  return { v: SHARE_SCHEMA_VERSION, main: obj.main, files };
}

export async function encodeProject(p: SharedProject): Promise<string> {
  const valid = validateSharedProject({ v: SHARE_SCHEMA_VERSION, main: p.main, files: p.files });
  const json = new TextEncoder().encode(JSON.stringify(valid));
  return toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeProject(text: string): Promise<SharedProject> {
  if (typeof text !== 'string' || !text.length || text.length > MAX_ENCODED_CHARS) {
    throw new Error('shared project link is invalid or too large');
  }
  const raw = await pipe(fromBase64Url(text), new DecompressionStream('deflate-raw'), MAX_DECOMPRESSED_BYTES);
  const parsed = JSON.parse(new TextDecoder().decode(raw));
  return validateSharedProject(parsed);
}
