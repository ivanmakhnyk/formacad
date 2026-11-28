// Zero-dependency TrueType (.ttf) glyph outline parser & multilingual text layout.
// Supports simple & composite glyphs (Latin Extended, Cyrillic/Ukrainian, Greek, etc.),
// cmap format 4 & 12, format 0 kerning, and bundled Roboto (Regular & Bold).

import { Vec2 } from './geometry.js';

interface TableEntry { offset: number; length: number }

export class TtfFont {
  private dv: DataView;
  private tables = new Map<string, TableEntry>();
  readonly unitsPerEm: number;
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap: number;
  private indexToLocFormat: number;
  private numGlyphs: number;
  private numHMetrics: number;
  private locaOffset: number;
  private glyfOffset: number;
  private hmtxOffset: number;
  private cmapLookup: (cp: number) => number;
  private kerning = new Map<number, number>();
  private glyphCache = new Map<number, Vec2[][]>();

  constructor(data: Uint8Array) {
    this.dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.byteLength < 12) throw new Error('file is too small to be a TrueType font');
    const numTables = this.dv.getUint16(4, false);
    for (let i = 0; i < numTables; i++) {
      const p = 12 + i * 16;
      if (p + 16 > data.byteLength) break;
      const tag = String.fromCharCode(data[p], data[p + 1], data[p + 2], data[p + 3]);
      this.tables.set(tag, {
        offset: this.dv.getUint32(p + 8, false),
        length: this.dv.getUint32(p + 12, false),
      });
    }
    const req = (t: string): TableEntry => {
      const e = this.tables.get(t);
      if (!e) throw new Error(`TrueType font is missing required '${t}' table (only .ttf glyph outlines are supported)`);
      return e;
    };
    const head = req('head');
    const hhea = req('hhea');
    const maxp = req('maxp');
    const hmtx = req('hmtx');
    const loca = req('loca');
    const glyf = req('glyf');
    const cmap = req('cmap');

    this.unitsPerEm = this.dv.getUint16(head.offset + 18, false);
    this.indexToLocFormat = this.dv.getInt16(head.offset + 50, false);
    this.ascent = this.dv.getInt16(hhea.offset + 4, false);
    this.descent = this.dv.getInt16(hhea.offset + 6, false);
    this.lineGap = this.dv.getInt16(hhea.offset + 8, false);
    this.numHMetrics = this.dv.getUint16(hhea.offset + 34, false);
    this.numGlyphs = this.dv.getUint16(maxp.offset + 4, false);
    this.hmtxOffset = hmtx.offset;
    this.locaOffset = loca.offset;
    this.glyfOffset = glyf.offset;
    this.cmapLookup = this.parseCmap(cmap.offset);

    const kern = this.tables.get('kern');
    if (kern) this.parseKern(kern.offset);
  }

  private parseCmap(base: number): (cp: number) => number {
    const numSub = this.dv.getUint16(base + 2, false);
    let fmt12 = -1;
    let fmt4 = -1;
    for (let i = 0; i < numSub; i++) {
      const rec = base + 4 + i * 8;
      const pid = this.dv.getUint16(rec, false);
      const eid = this.dv.getUint16(rec + 2, false);
      const sub = base + this.dv.getUint32(rec + 4, false);
      const fmt = this.dv.getUint16(sub, false);
      if (fmt === 12 && ((pid === 3 && eid === 10) || pid === 0)) fmt12 = sub;
      else if (fmt === 4 && ((pid === 3 && eid === 1) || pid === 0) && fmt4 < 0) fmt4 = sub;
    }

    if (fmt12 >= 0) {
      const nGroups = this.dv.getUint32(fmt12 + 12, false);
      const groups: [number, number, number][] = [];
      for (let i = 0; i < nGroups; i++) {
        const g = fmt12 + 16 + i * 12;
        groups.push([
          this.dv.getUint32(g, false),
          this.dv.getUint32(g + 4, false),
          this.dv.getUint32(g + 8, false),
        ]);
      }
      return (cp: number) => {
        let lo = 0, hi = groups.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const [s, e, gid] = groups[mid];
          if (cp < s) hi = mid - 1;
          else if (cp > e) lo = mid + 1;
          else return gid + (cp - s);
        }
        return 0;
      };
    }

    if (fmt4 >= 0) {
      const segCount = this.dv.getUint16(fmt4 + 6, false) >>> 1;
      const endCodes = fmt4 + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      const idDeltas = startCodes + segCount * 2;
      const idRangeOffsets = idDeltas + segCount * 2;
      return (cp: number) => {
        if (cp > 0xffff) return 0;
        let lo = 0, hi = segCount - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const end = this.dv.getUint16(endCodes + mid * 2, false);
          const start = this.dv.getUint16(startCodes + mid * 2, false);
          if (cp < start) hi = mid - 1;
          else if (cp > end) lo = mid + 1;
          else {
            const roPos = idRangeOffsets + mid * 2;
            const ro = this.dv.getUint16(roPos, false);
            const delta = this.dv.getInt16(idDeltas + mid * 2, false);
            if (ro === 0) return (cp + delta) & 0xffff;
            const gidAddr = roPos + ro + (cp - start) * 2;
            const gid = this.dv.getUint16(gidAddr, false);
            return gid === 0 ? 0 : (gid + delta) & 0xffff;
          }
        }
        return 0;
      };
    }

    throw new Error('TrueType font has no Unicode cmap table (format 4 or 12)');
  }

  private parseKern(base: number): void {
    const nTables = this.dv.getUint16(base + 2, false);
    let p = base + 4;
    for (let t = 0; t < nTables; t++) {
      if (p + 6 > this.dv.byteLength) break;
      const len = this.dv.getUint16(p + 2, false);
      const cov = this.dv.getUint16(p + 4, false);
      const format = cov >>> 8;
      if (format === 0 && (cov & 1) === 1) {
        const nPairs = this.dv.getUint16(p + 6, false);
        let q = p + 14;
        for (let i = 0; i < nPairs; i++) {
          const left = this.dv.getUint16(q, false);
          const right = this.dv.getUint16(q + 2, false);
          const val = this.dv.getInt16(q + 4, false);
          this.kerning.set((left << 16) | right, val);
          q += 6;
        }
      }
      p += len;
    }
  }

  glyphId(codePoint: number): number {
    return this.cmapLookup(codePoint);
  }

  advanceWidth(gid: number): number {
    const idx = Math.min(gid, this.numHMetrics - 1);
    return this.dv.getUint16(this.hmtxOffset + idx * 4, false);
  }

  kern(leftGid: number, rightGid: number): number {
    return this.kerning.get((leftGid << 16) | rightGid) ?? 0;
  }

  private glyphBounds(gid: number): [number, number] {
    if (gid < 0 || gid >= this.numGlyphs) return [0, 0];
    if (this.indexToLocFormat === 0) {
      const a = this.dv.getUint16(this.locaOffset + gid * 2, false) * 2;
      const b = this.dv.getUint16(this.locaOffset + (gid + 1) * 2, false) * 2;
      return [a, b - a];
    }
    const a = this.dv.getUint32(this.locaOffset + gid * 4, false);
    const b = this.dv.getUint32(this.locaOffset + (gid + 1) * 4, false);
    return [a, b - a];
  }

  /** Extract flattened contours for glyph `gid` in font units (CCW outer / CW hole). */
  glyphContours(gid: number, curveSteps: number, depth = 0): Vec2[][] {
    if (depth > 8) return [];
    const cacheKey = (gid << 8) | Math.min(curveSteps, 255);
    const cached = this.glyphCache.get(cacheKey);
    if (cached) return cached;

    const [relOff, len] = this.glyphBounds(gid);
    if (len <= 0) return [];
    const base = this.glyfOffset + relOff;
    const nContours = this.dv.getInt16(base, false);
    const out: Vec2[][] = [];

    if (nContours > 0) {
      const endPts: number[] = [];
      for (let i = 0; i < nContours; i++) endPts.push(this.dv.getUint16(base + 10 + i * 2, false));
      const numPts = endPts[nContours - 1] + 1;
      let p = base + 10 + nContours * 2;
      const instrLen = this.dv.getUint16(p, false);
      p += 2 + instrLen;

      const flags = new Uint8Array(numPts);
      for (let i = 0; i < numPts; i++) {
        const f = this.dv.getUint8(p++);
        flags[i] = f;
        if (f & 0x08) {
          const repeat = this.dv.getUint8(p++);
          for (let r = 0; r < repeat && i + 1 < numPts; r++) flags[++i] = f;
        }
      }

      const xs = new Float64Array(numPts);
      let x = 0;
      for (let i = 0; i < numPts; i++) {
        const f = flags[i];
        if (f & 0x02) {
          const dx = this.dv.getUint8(p++);
          x += (f & 0x10) ? dx : -dx;
        } else if (!(f & 0x10)) {
          x += this.dv.getInt16(p, false);
          p += 2;
        }
        xs[i] = x;
      }

      const ys = new Float64Array(numPts);
      let y = 0;
      for (let i = 0; i < numPts; i++) {
        const f = flags[i];
        if (f & 0x04) {
          const dy = this.dv.getUint8(p++);
          y += (f & 0x20) ? dy : -dy;
        } else if (!(f & 0x20)) {
          y += this.dv.getInt16(p, false);
          p += 2;
        }
        ys[i] = y;
      }

      let start = 0;
      for (let c = 0; c < nContours; c++) {
        const end = endPts[c];
        const ring = flattenContour(xs, ys, flags, start, end, curveSteps);
        if (ring.length >= 3) {
          // TrueType outer contours are CW, holes are CCW; reverse to CCW outer / CW hole for Clipper2.
          ring.reverse();
          out.push(ring);
        }
        start = end + 1;
      }
    } else if (nContours < 0) {
      // Composite glyph (e.g., accented Latin & Cyrillic characters like ї, é, ü, ą)
      let p = base + 10;
      let flags = 0x0020;
      while (flags & 0x0020) {
        flags = this.dv.getUint16(p, false);
        const subGid = this.dv.getUint16(p + 2, false);
        p += 4;
        let dx = 0, dy = 0;
        if (flags & 0x0001) {
          // ARG_1_AND_2_ARE_WORDS
          if (flags & 0x0002) { dx = this.dv.getInt16(p, false); dy = this.dv.getInt16(p + 2, false); }
          p += 4;
        } else {
          if (flags & 0x0002) { dx = this.dv.getInt8(p); dy = this.dv.getInt8(p + 1); }
          p += 2;
        }
        let a = 1, b = 0, c = 0, d = 1;
        if (flags & 0x0008) {
          a = d = this.dv.getInt16(p, false) / 16384;
          p += 2;
        } else if (flags & 0x0040) {
          a = this.dv.getInt16(p, false) / 16384;
          d = this.dv.getInt16(p + 2, false) / 16384;
          p += 4;
        } else if (flags & 0x0080) {
          a = this.dv.getInt16(p, false) / 16384;
          b = this.dv.getInt16(p + 2, false) / 16384;
          c = this.dv.getInt16(p + 4, false) / 16384;
          d = this.dv.getInt16(p + 6, false) / 16384;
          p += 8;
        }
        const sub = this.glyphContours(subGid, curveSteps, depth + 1);
        for (const ring of sub) {
          out.push(ring.map(([px, py]): Vec2 => [a * px + c * py + dx, b * px + d * py + dy]));
        }
      }
    }

    this.glyphCache.set(cacheKey, out);
    return out;
  }
}

function flattenContour(
  xs: Float64Array, ys: Float64Array, flags: Uint8Array,
  start: number, end: number, steps: number,
): Vec2[] {
  const count = end - start + 1;
  if (count < 2) return [];
  const pts: { x: number; y: number; on: boolean }[] = [];
  for (let i = start; i <= end; i++) pts.push({ x: xs[i], y: ys[i], on: Boolean(flags[i] & 1) });

  // Build explicit sequence starting at an on-curve point
  const firstOn = pts.findIndex((p) => p.on);
  let seq: { x: number; y: number; on: boolean }[];
  if (firstOn >= 0) {
    seq = pts.slice(firstOn).concat(pts.slice(0, firstOn));
  } else {
    const mid = { x: (pts[count - 1].x + pts[0].x) / 2, y: (pts[count - 1].y + pts[0].y) / 2, on: true };
    seq = [mid, ...pts];
  }

  const out: Vec2[] = [];
  const push = (x: number, y: number) => {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - x) > 1e-6 || Math.abs(prev[1] - y) > 1e-6) out.push([x, y]);
  };

  let cur = seq[0];
  push(cur.x, cur.y);
  let i = 1;
  while (i < seq.length) {
    const next = seq[i];
    if (next.on) {
      push(next.x, next.y);
      cur = next;
      i++;
    } else {
      const ctrl = next;
      let target: { x: number; y: number; on: boolean };
      if (i + 1 < seq.length && seq[i + 1].on) {
        target = seq[i + 1];
        i += 2;
      } else {
        const after = i + 1 < seq.length ? seq[i + 1] : seq[0];
        target = { x: (ctrl.x + after.x) / 2, y: (ctrl.y + after.y) / 2, on: true };
        i += 1;
      }
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        push(
          u * u * cur.x + 2 * u * t * ctrl.x + t * t * target.x,
          u * u * cur.y + 2 * u * t * ctrl.y + t * t * target.y,
        );
      }
      cur = target;
    }
  }
  // Close quadratic if last point wasn't back at seq[0]
  const first = out[0], last = out[out.length - 1];
  if (out.length > 1 && Math.abs(first[0] - last[0]) <= 1e-6 && Math.abs(first[1] - last[1]) <= 1e-6) out.pop();
  return out;
}

export interface TextLayoutOptions {
  size: number;
  spacing: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  valign: 'baseline' | 'bottom' | 'center' | 'top';
  curveSteps: number;
}

/** Lay out single- or multi-line Unicode text into 2D contours in millimetres. */
export function layoutText(font: TtfFont, text: string, opts: TextLayoutOptions): Vec2[][] {
  const scale = opts.size / font.unitsPerEm;
  const lineStep = font.unitsPerEm * opts.lineHeight;
  const lines = text.split('\n');

  interface LineData { contours: Vec2[][]; width: number; y: number }
  const laidOut: LineData[] = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineY = -li * lineStep;
    const lineContours: Vec2[][] = [];
    let cursorX = 0;
    let prevGid = -1;

    for (const ch of line) {
      const cp = ch.codePointAt(0)!;
      const gid = font.glyphId(cp);
      if (prevGid >= 0) cursorX += font.kern(prevGid, gid);
      const glyph = font.glyphContours(gid, opts.curveSteps);
      for (const ring of glyph) {
        lineContours.push(ring.map(([px, py]): Vec2 => [px + cursorX, py + lineY]));
      }
      cursorX += font.advanceWidth(gid) * opts.spacing;
      prevGid = gid;
    }
    laidOut.push({ contours: lineContours, width: cursorX, y: lineY });
  }

  // Horizontal alignment per line
  const all: Vec2[][] = [];
  for (const line of laidOut) {
    const dx = opts.align === 'center' ? -line.width / 2 : opts.align === 'right' ? -line.width : 0;
    for (const ring of line.contours) {
      const shifted: Vec2[] = ring.map(([px, py]): Vec2 => {
        const x = (px + dx) * scale;
        const y = py * scale;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        return [x, y];
      });
      all.push(shifted);
    }
  }

  if (!all.length) return [];

  // Vertical alignment
  let dy = 0;
  if (opts.valign === 'center') dy = -(minY + maxY) / 2;
  else if (opts.valign === 'bottom') dy = -minY;
  else if (opts.valign === 'top') dy = -maxY;
  if (dy !== 0) {
    for (const ring of all) {
      for (let i = 0; i < ring.length; i++) ring[i] = [ring[i][0], ring[i][1] + dy];
    }
  }
  return all;
}

// ---- Bundled Roboto font loader (Node.js + Browser/Web Worker) --------------------------------

const defaultFonts = new Map<'regular' | 'bold', TtfFont>();
const customFontCache = new WeakMap<Uint8Array, TtfFont>();

async function loadBundledFont(weight: 'regular' | 'bold'): Promise<TtfFont | null> {
  const filename = weight === 'bold' ? 'Roboto-Bold.ttf' : 'Roboto-Regular.ttf';
  try {
    const proc: any = (globalThis as any).process;
    if (proc?.versions?.node) {
      const fs = proc.getBuiltinModule('fs');
      const url = proc.getBuiltinModule('url');
      for (const rel of ['../fonts/' + filename, '../../../packages/core/fonts/' + filename]) {
        const p = url.fileURLToPath(new URL(rel, import.meta.url));
        if (fs.existsSync(p)) return new TtfFont(new Uint8Array(fs.readFileSync(p)));
      }
      return null;
    }
    const resp = await fetch(new URL('../fonts/' + filename, import.meta.url).href);
    if (!resp.ok) return null;
    return new TtfFont(new Uint8Array(await resp.arrayBuffer()));
  } catch {
    return null;
  }
}

const [regFont, boldFont] = await Promise.all([loadBundledFont('regular'), loadBundledFont('bold')]);
if (regFont) defaultFonts.set('regular', regFont);
if (boldFont) defaultFonts.set('bold', boldFont);

export function getBundledFont(weight: 'regular' | 'bold'): TtfFont | null {
  return defaultFonts.get(weight) ?? defaultFonts.get('regular') ?? null;
}

export function parseTtfBytes(bytes: Uint8Array): TtfFont {
  let cached = customFontCache.get(bytes);
  if (!cached) {
    cached = new TtfFont(bytes);
    customFontCache.set(bytes, cached);
  }
  return cached;
}
