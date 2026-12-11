// Builds formacad.mcpb: an MCP Bundle that Claude Desktop installs in one click.
// It is a zip of mcpb/manifest.json (version taken from package.json), build/core, build/cli,
// the manifold-3d runtime files, package.json, LICENSE and README.md. No dependencies: zip is written here.
//   npm run build:mcpb            → dist/formacad-<version>.mcpb
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const out = path.join(ROOT, 'dist', `formacad-${pkg.version}.mcpb`);

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcpb', 'manifest.json'), 'utf8'));
manifest.version = pkg.version;

const entries = []; // [name in zip, bytes]
const add = (name, bytes) => entries.push([name.replace(/\\/g, '/'), bytes]);
function addDir(rel, keep = () => true) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) throw new Error(`missing ${rel} — run npm run build first`);
  for (const name of fs.readdirSync(abs).sort()) {
    const r = path.join(rel, name);
    if (fs.statSync(path.join(ROOT, r)).isDirectory()) addDir(r, keep);
    else if (keep(r)) add(r, fs.readFileSync(path.join(ROOT, r)));
  }
}

add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
const slimPkg = { name: pkg.name, version: pkg.version, type: pkg.type, license: pkg.license, bin: pkg.bin, dependencies: pkg.dependencies };
add('package.json', Buffer.from(JSON.stringify(slimPkg, null, 2) + '\n'));
add('LICENSE', fs.readFileSync(path.join(ROOT, 'LICENSE')));
add('README.md', fs.readFileSync(path.join(ROOT, 'README.md')));
const noMaps = (r) => !r.endsWith('.map') && !r.endsWith('.d.ts');
addDir('build/core', noMaps);
addDir('build/cli', noMaps);
const mf = 'node_modules/manifold-3d';
for (const f of ['package.json', 'LICENSE', 'manifold.js', 'manifold.wasm']) add(`${mf}/${f}`, fs.readFileSync(path.join(ROOT, mf, f)));

// ---- a minimal zip writer (deflate, no zip64) ----
const parts = [];
const central = [];
let offset = 0;
for (const [name, data] of entries) {
  const nameBytes = Buffer.from(name, 'utf8');
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const crc = zlib.crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0x21, 12); // 1980-01-01
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  local.writeUInt16LE(0, 28);
  parts.push(local, nameBytes, body);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(0x0314, 4); // made by: unix
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(useDeflate ? 8 : 0, 10);
  cen.writeUInt16LE(0, 12);
  cen.writeUInt16LE(0x21, 14);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(body.length, 20);
  cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(nameBytes.length, 28);
  cen.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  cen.writeUInt32LE(offset, 42);
  central.push(cen, nameBytes);
  offset += 30 + nameBytes.length + body.length;
}
const cenSize = central.reduce((s, b) => s + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(cenSize, 12);
end.writeUInt32LE(offset, 16);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([...parts, ...central, end]));
console.log(`wrote ${path.relative(ROOT, out)} (${entries.length} files, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
