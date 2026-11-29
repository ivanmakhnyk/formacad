// File exports from the playground: binary STL and 3MF (with colours, for multi-colour printing).

export function stlFromMesh(positions: Float32Array, normals: Float32Array): Uint8Array {
  const n = positions.length / 9;
  const buf = new ArrayBuffer(84 + 50 * n);
  const bytes = new Uint8Array(buf);
  const header = 'Forma STL'.padEnd(80, ' ');
  for (let i = 0; i < 80; i++) bytes[i] = header.charCodeAt(i);
  const dv = new DataView(buf);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) { dv.setFloat32(o, normals[t * 9 + k], true); o += 4; }
    for (let k = 0; k < 9; k++) { dv.setFloat32(o, positions[t * 9 + k], true); o += 4; }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return bytes;
}

// ---- 3MF: a zip archive (stored, no compression) with an XML model -------------------------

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

export function threeMfFromMesh(positions: Float32Array, triangleColors: string[], name = 'Forma model',
                                defaultColor = '#b8c4d6'): Uint8Array {
  const index = new Map<string, number>();
  const verts: string[] = [];
  const tris: string[] = [];
  const colors: string[] = [];
  const colorIndex = new Map<string, number>();
  const n = positions.length / 9;
  const fmt = (x: number) => (Math.round(x * 1e5) / 1e5).toString();
  for (let t = 0; t < n; t++) {
    const ids: number[] = [];
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      const key = fmt(positions[o]) + ' ' + fmt(positions[o + 1]) + ' ' + fmt(positions[o + 2]);
      let id = index.get(key);
      if (id === undefined) {
        id = verts.length;
        index.set(key, id);
        const [x, y, z] = key.split(' ');
        verts.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
      }
      ids.push(id);
    }
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    const col = (triangleColors[t] || defaultColor).toUpperCase();
    let ci = colorIndex.get(col);
    if (ci === undefined) { ci = colors.length; colorIndex.set(col, ci); colors.push(col); }
    tris.push(`<triangle v1="${ids[0]}" v2="${ids[1]}" v3="${ids[2]}" pid="1" p1="${ci}"/>`);
  }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Application">Forma</metadata>
<resources>
<basematerials id="1">${colors.map((c, i) => `<base name="Color ${i + 1}" displaycolor="${c}FF"/>`).join('')}</basematerials>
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

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function glbFromMesh(
  positions: Float32Array,
  normals: Float32Array,
  triangleColors: string[],
  name = 'Forma model',
  defaultColor = '#b8c4d6',
): Uint8Array {
  const vertCount = positions.length / 3;
  const pos = new Float32Array(positions.length);
  const nrm = new Float32Array(normals.length);
  const col = new Float32Array(positions.length);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const hexCache = new Map<string, [number, number, number]>();
  const getRgb = (hex: string): [number, number, number] => {
    let rgb = hexCache.get(hex);
    if (!rgb) {
      const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
      rgb = m
        ? [srgbToLinear(parseInt(m[1], 16) / 255), srgbToLinear(parseInt(m[2], 16) / 255), srgbToLinear(parseInt(m[3], 16) / 255)]
        : [srgbToLinear(0.72), srgbToLinear(0.77), srgbToLinear(0.84)];
      hexCache.set(hex, rgb);
    }
    return rgb;
  };
  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const x = positions[o] * 0.001, y = positions[o + 2] * 0.001, z = -positions[o + 1] * 0.001;
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    nrm[o] = normals[o]; nrm[o + 1] = normals[o + 2]; nrm[o + 2] = -normals[o + 1];
    const [r, g, b] = getRgb(triangleColors[Math.floor(v / 3)] || defaultColor);
    col[o] = r; col[o + 1] = g; col[o + 2] = b;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!vertCount) minX = minY = minZ = maxX = maxY = maxZ = 0;

  const posBytes = pos.byteLength, nrmBytes = nrm.byteLength, colBytes = col.byteLength;
  const binLenRaw = posBytes + nrmBytes + colBytes;
  const bin = new Uint8Array(binLenRaw);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(nrm.buffer), posBytes);
  bin.set(new Uint8Array(col.buffer), posBytes + nrmBytes);

  const jsonObj = {
    asset: { version: '2.0', generator: 'Forma CAD' },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    materials: [{ name: 'FormaMaterial', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.05, roughnessFactor: 0.65 } }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, material: 0, mode: 4 }] }],
    buffers: [{ byteLength: binLenRaw }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes, byteLength: nrmBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes + nrmBytes, byteLength: colBytes, target: 34962 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: vertCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertCount, type: 'VEC3' },
    ],
  };
  const rawJson = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (rawJson.length % 4)) % 4;
  const jsonLen = rawJson.length + jsonPad;
  const binPad = (4 - (bin.length % 4)) % 4;
  const binLen = bin.length + binPad;
  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  let off = 12;
  dv.setUint32(off, jsonLen, true);
  dv.setUint32(off + 4, 0x4e4f534a, true);
  out.set(rawJson, off + 8);
  for (let i = 0; i < jsonPad; i++) out[off + 8 + rawJson.length + i] = 0x20;
  off += 8 + jsonLen;
  dv.setUint32(off, binLen, true);
  dv.setUint32(off + 4, 0x004e4942, true);
  out.set(bin, off + 8);
  return out;
}

export function download(name: string, data: Uint8Array | string, type = 'application/octet-stream'): void {
  const blob = new Blob([data as BlobPart], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
