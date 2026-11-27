// Share links: the project's text files are compressed into the URL fragment (#p=...),
// so sharing needs no server.

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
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
  main: string;
  files: Record<string, string>;
}

export async function encodeProject(p: SharedProject): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(p));
  return toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeProject(text: string): Promise<SharedProject> {
  const raw = await pipe(fromBase64Url(text), new DecompressionStream('deflate-raw'));
  const p = JSON.parse(new TextDecoder().decode(raw));
  if (typeof p?.main !== 'string' || typeof p?.files !== 'object') throw new Error('not a Forma project link');
  return p;
}
