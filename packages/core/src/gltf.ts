// Static glTF 2.0 (.gltf and binary .glb) exporter — zero dependencies.
// Converts Forma Z-up millimetres to glTF Y-up metres: (x, y, z) -> (x/1000, z/1000, -y/1000).

import { fan, Poly } from './geometry.js';

const DEFAULT_RGB: [number, number, number] = [0.72, 0.77, 0.84];

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseHexLinear(hex: string | null): [number, number, number] {
  if (!hex) return [srgbToLinear(DEFAULT_RGB[0]), srgbToLinear(DEFAULT_RGB[1]), srgbToLinear(DEFAULT_RGB[2])];
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return [srgbToLinear(DEFAULT_RGB[0]), srgbToLinear(DEFAULT_RGB[1]), srgbToLinear(DEFAULT_RGB[2])];
  return [
    srgbToLinear(parseInt(m[1], 16) / 255),
    srgbToLinear(parseInt(m[2], 16) / 255),
    srgbToLinear(parseInt(m[3], 16) / 255),
  ];
}

function buildGltfData(polys: Poly[], name: string): { jsonObj: Record<string, unknown>; bin: Uint8Array } {
  const tris: { v: [[number, number, number], [number, number, number], [number, number, number]]; n: [number, number, number]; c: string | null }[] = [];
  for (const p of polys) {
    for (const tri of fan(p.v)) {
      tris.push({ v: [tri[0], tri[1], tri[2]], n: p.n, c: p.c });
    }
  }
  const vertCount = tris.length * 3;
  const pos = new Float32Array(vertCount * 3);
  const nrm = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vi = 0;
  for (const t of tris) {
    const nx = t.n[0], ny = t.n[2], nz = -t.n[1];
    const [r, g, b] = parseHexLinear(t.c);
    for (let k = 0; k < 3; k++) {
      const x = t.v[k][0] * 0.001;
      const y = t.v[k][2] * 0.001;
      const z = -t.v[k][1] * 0.001;
      pos[vi] = x; pos[vi + 1] = y; pos[vi + 2] = z;
      nrm[vi] = nx; nrm[vi + 1] = ny; nrm[vi + 2] = nz;
      col[vi] = r; col[vi + 1] = g; col[vi + 2] = b;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      vi += 3;
    }
  }
  if (!vertCount) {
    minX = minY = minZ = maxX = maxY = maxZ = 0;
  }

  const posBytes = pos.byteLength;
  const nrmBytes = nrm.byteLength;
  const colBytes = col.byteLength;
  const totalBin = posBytes + nrmBytes + colBytes;
  const bin = new Uint8Array(totalBin);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(nrm.buffer), posBytes);
  bin.set(new Uint8Array(col.buffer), posBytes + nrmBytes);

  const jsonObj: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'Forma CAD' },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    materials: [{
      name: 'FormaMaterial',
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.05, roughnessFactor: 0.65 },
    }],
    meshes: [{
      name,
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
        material: 0,
        mode: 4,
      }],
    }],
    buffers: [{ byteLength: totalBin }],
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

  return { jsonObj, bin };
}

function toBase64(bytes: Uint8Array): string {
  const g: any = globalThis as any;
  if (typeof g.Buffer !== 'undefined') return g.Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Export a 3D mesh as a standalone glTF 2.0 JSON string (with embedded base64 buffer). */
export function gltfText(polys: Poly[], name = 'Forma model'): string {
  const { jsonObj, bin } = buildGltfData(polys, name);
  (jsonObj.buffers as any[])[0].uri = `data:application/octet-stream;base64,${toBase64(bin)}`;
  return JSON.stringify(jsonObj, null, 2) + '\n';
}

export function gltfBytes(polys: Poly[], name = 'Forma model'): Uint8Array {
  return new TextEncoder().encode(gltfText(polys, name));
}

/** Export a 3D mesh as a self-contained binary glTF 2.0 (.glb) container. */
export function glbBytes(polys: Poly[], name = 'Forma model'): Uint8Array {
  const { jsonObj, bin } = buildGltfData(polys, name);
  const rawJson = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (rawJson.length % 4)) % 4;
  const jsonLen = rawJson.length + jsonPad;
  const binPad = (4 - (bin.length % 4)) % 4;
  const binLen = bin.length + binPad;

  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  // Header: magic "glTF", version 2, total length
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  // JSON chunk
  let off = 12;
  dv.setUint32(off, jsonLen, true);
  dv.setUint32(off + 4, 0x4e4f534a, true);
  out.set(rawJson, off + 8);
  for (let i = 0; i < jsonPad; i++) out[off + 8 + rawJson.length + i] = 0x20;
  off += 8 + jsonLen;
  // BIN chunk
  dv.setUint32(off, binLen, true);
  dv.setUint32(off + 4, 0x004e4942, true);
  out.set(bin, off + 8);
  return out;
}
