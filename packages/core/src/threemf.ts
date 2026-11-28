// 3MF exporter (ZIP archive, stored, with XML model and per-triangle colours).
// Zero runtime dependencies — works identically in Node.js (CLI) and browsers.

import { Poly } from './geometry.js';

let CRC_TABLE: Uint32Array | null = null;

function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBytes, 46);
    chunks.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of all) { out.set(c, o); o += c.length; }
  return out;
}

/** Binary 3MF archive (with per-triangle colours for multi-colour slicers). */
export function threeMfBytes(polys: Poly[], name = 'Forma model', defaultColor = '#b8c4d6'): Uint8Array {
  const index = new Map<string, number>();
  const verts: string[] = [];
  const tris: string[] = [];
  const colors: string[] = [];
  const colorIndex = new Map<string, number>();

  const fmt = (x: number) => (Math.round(x * 1e5) / 1e5).toString();
  const vertId = (x: number, y: number, z: number): number => {
    const sx = fmt(x), sy = fmt(y), sz = fmt(z);
    const key = sx + ' ' + sy + ' ' + sz;
    let id = index.get(key);
    if (id === undefined) {
      id = verts.length;
      index.set(key, id);
      verts.push(`<vertex x="${sx}" y="${sy}" z="${sz}"/>`);
    }
    return id;
  };

  for (const p of polys) {
    const v = p.v;
    if (v.length < 3) continue;
    const raw = (p.c || defaultColor).toUpperCase();
    const col = raw.length === 7 ? raw + 'FF' : raw;
    let ci = colorIndex.get(col);
    if (ci === undefined) { ci = colors.length; colorIndex.set(col, ci); colors.push(col); }
    const i0 = vertId(v[0][0], v[0][1], v[0][2]);
    for (let i = 1; i < v.length - 1; i++) {
      const i1 = vertId(v[i][0], v[i][1], v[i][2]);
      const i2 = vertId(v[i + 1][0], v[i + 1][1], v[i + 1][2]);
      if (i0 === i1 || i1 === i2 || i0 === i2) continue;
      tris.push(`<triangle v1="${i0}" v2="${i1}" v3="${i2}" pid="1" p1="${ci}"/>`);
    }
  }

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Application">Forma</metadata>
<resources>
<basematerials id="1">${colors.map((c, i) => `<base name="Color ${i + 1}" displaycolor="${c}"/>`).join('')}</basematerials>
<object id="2" type="model" name="${esc(name)}" pid="1" pindex="0"><mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>
</resources>
<build><item objectid="2"/></build>
</model>`;
  const enc = new TextEncoder();
  return zipStore([
    ['[Content_Types].xml', enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')],
    ['_rels/.rels', enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')],
    ['3D/3dmodel.model', enc.encode(model)],
  ]);
}
