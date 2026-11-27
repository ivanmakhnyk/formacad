// Raw DEFLATE (RFC 1951) decoder and a minimal zip reader — enough to open 3MF files
// without any dependency. Structure follows Mark Adler's "puff".

class BitReader {
  pos = 0;
  bitbuf = 0;
  bitcnt = 0;
  constructor(public data: Uint8Array) {}

  bits(need: number): number {
    let val = this.bitbuf;
    while (this.bitcnt < need) {
      if (this.pos >= this.data.length) throw new Error('compressed data ends too early');
      val |= this.data[this.pos++] << this.bitcnt;
      this.bitcnt += 8;
    }
    this.bitbuf = val >>> need;
    this.bitcnt -= need;
    return val & ((1 << need) - 1);
  }
}

interface Huffman { count: Uint16Array; symbol: Uint16Array }

function construct(lengths: Uint8Array | number[], n: number): Huffman {
  const count = new Uint16Array(16);
  const symbol = new Uint16Array(n);
  for (let s = 0; s < n; s++) count[lengths[s]]++;
  const offs = new Uint16Array(16);
  for (let len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
  for (let s = 0; s < n; s++) if (lengths[s] !== 0) symbol[offs[lengths[s]]++] = s;
  return { count, symbol };
}

function decode(br: BitReader, h: Huffman): number {
  let code = 0, first = 0, index = 0;
  for (let len = 1; len <= 15; len++) {
    code |= br.bits(1);
    const count = h.count[len];
    if (code - count < first) return h.symbol[index + (code - first)];
    index += count;
    first += count;
    first <<= 1;
    code <<= 1;
  }
  throw new Error('bad Huffman code');
}

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

let FIXED: [Huffman, Huffman] | null = null;
function fixedTables(): [Huffman, Huffman] {
  if (!FIXED) {
    const l = new Uint8Array(288);
    for (let s = 0; s < 144; s++) l[s] = 8;
    for (let s = 144; s < 256; s++) l[s] = 9;
    for (let s = 256; s < 280; s++) l[s] = 7;
    for (let s = 280; s < 288; s++) l[s] = 8;
    FIXED = [construct(l, 288), construct(new Uint8Array(30).fill(5), 30)];
  }
  return FIXED;
}

export function inflateRaw(data: Uint8Array, sizeHint = 0): Uint8Array {
  const br = new BitReader(data);
  let out = new Uint8Array(Math.max(sizeHint, 1024));
  let o = 0;
  const ensure = (extra: number) => {
    if (o + extra <= out.length) return;
    let size = out.length * 2;
    while (size < o + extra) size *= 2;
    const bigger = new Uint8Array(size);
    bigger.set(out.subarray(0, o));
    out = bigger;
  };
  let last = 0;
  do {
    last = br.bits(1);
    const type = br.bits(2);
    if (type === 0) {
      br.bitbuf = 0;
      br.bitcnt = 0;
      if (br.pos + 4 > data.length) throw new Error('compressed data ends too early');
      const len = data[br.pos] | (data[br.pos + 1] << 8);
      br.pos += 4;
      if (br.pos + len > data.length) throw new Error('compressed data ends too early');
      ensure(len);
      out.set(data.subarray(br.pos, br.pos + len), o);
      o += len;
      br.pos += len;
    } else if (type === 1 || type === 2) {
      let lencode: Huffman, distcode: Huffman;
      if (type === 1) {
        [lencode, distcode] = fixedTables();
      } else {
        const nlen = br.bits(5) + 257, ndist = br.bits(5) + 1, ncode = br.bits(4) + 4;
        const lengths = new Uint8Array(320);
        for (let k = 0; k < ncode; k++) lengths[ORDER[k]] = br.bits(3);
        const lencodeLens = construct(lengths, 19);
        const all = new Uint8Array(nlen + ndist);
        let idx = 0;
        while (idx < nlen + ndist) {
          let sym = decode(br, lencodeLens);
          if (sym < 16) { all[idx++] = sym; continue; }
          let len = 0, rep: number;
          if (sym === 16) {
            if (idx === 0) throw new Error('bad repeat');
            len = all[idx - 1];
            rep = 3 + br.bits(2);
          } else if (sym === 17) rep = 3 + br.bits(3);
          else rep = 11 + br.bits(7);
          if (idx + rep > nlen + ndist) throw new Error('too many lengths');
          while (rep--) all[idx++] = len;
        }
        lencode = construct(all.subarray(0, nlen), nlen);
        distcode = construct(all.subarray(nlen), ndist);
      }
      for (;;) {
        let sym = decode(br, lencode);
        if (sym < 256) {
          ensure(1);
          out[o++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          sym -= 257;
          if (sym >= 29) throw new Error('bad length code');
          const len = LBASE[sym] + br.bits(LEXT[sym]);
          const ds = decode(br, distcode);
          if (ds >= 30) throw new Error('bad distance code');
          const dist = DBASE[ds] + br.bits(DEXT[ds]);
          if (dist > o) throw new Error('distance too far back');
          ensure(len);
          for (let k = 0; k < len; k++) { out[o] = out[o - dist]; o++; }
        }
      }
    } else {
      throw new Error('invalid block type');
    }
  } while (!last);
  return out.subarray(0, o);
}

export interface ZipEntry { name: string; method: number; csize: number; usize: number; offset: number }

export class ZipReader {
  entries = new Map<string, ZipEntry>();

  constructor(private data: Uint8Array) {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let eocd = -1;
    for (let p = data.length - 22; p >= Math.max(0, data.length - 22 - 65535); p--) {
      if (dv.getUint32(p, true) === 0x06054b50) { eocd = p; break; }
    }
    if (eocd < 0) throw new Error('not a zip archive');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const utf8 = new TextDecoder('utf-8');
    const latin1 = new TextDecoder('latin1');
    for (let k = 0; k < count; k++) {
      if (p + 46 > data.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('broken zip directory');
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const offset = dv.getUint32(p + 42, true);
      const raw = data.subarray(p + 46, p + 46 + nlen);
      const name = (flags & 0x800 ? utf8 : latin1).decode(raw);
      this.entries.set(name, { name, method, csize, usize, offset });
      p += 46 + nlen + xlen + clen;
    }
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  read(name: string): Uint8Array {
    const e = this.entries.get(name);
    if (!e) throw new Error(`no ${name} in the archive`);
    const dv = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error('broken zip entry');
    const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
    const raw = this.data.subarray(start, start + e.csize);
    if (e.method === 0) return raw;
    if (e.method === 8) return inflateRaw(raw, e.usize);
    throw new Error(`unsupported zip compression method ${e.method}`);
  }
}
