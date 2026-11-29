// Playground asset validation (file size, PNG header/resolution limits, DAT/CSV grid validation)
// and editor snippet generation for dropped project files.

export const MAX_ASSET_BYTES = 16 * 1024 * 1024; // 16 MB per file
export const MAX_PROJECT_ASSET_BYTES = 32 * 1024 * 1024; // 32 MB total project budget
export const MAX_PNG_DIM = 4096;
export const MAX_PNG_PIXELS = 4096 * 4096;
export const MAX_GRID_CELLS = 250_000;

export const ALLOWED_DROP_EXTS = ['forma', 'stl', 'obj', 'mtl', '3mf', 'svg', 'dxf', 'ttf', 'png', 'dat', 'csv'] as const;

export type AssetKind = 'forma' | 'import' | 'font' | 'surface' | 'asset';

export type AssetValidationResult =
  | { ok: true; kind: AssetKind; info?: string }
  | { ok: false; error: string };

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function validatePng(name: string, bytes: Uint8Array): AssetValidationResult {
  if (bytes.length < 33 || PNG_SIG.some((b, i) => bytes[i] !== b)) {
    return { ok: false, error: `${name}: not a valid PNG image` };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let foundIhdr = false;
  let p = 8;
  while (p + 8 <= bytes.length) {
    const len = dv.getUint32(p, false);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const bodyStart = p + 8;
    const bodyEnd = bodyStart + len;
    if (bodyEnd > bytes.length) break;
    if (type === 'IHDR' && len >= 13) {
      width = dv.getUint32(bodyStart, false);
      height = dv.getUint32(bodyStart + 4, false);
      bitDepth = bytes[bodyStart + 8];
      colorType = bytes[bodyStart + 9];
      interlace = bytes[bodyStart + 12];
      foundIhdr = true;
      break;
    }
    p = bodyEnd + 4;
  }
  if (!foundIhdr || !width || !height) {
    return { ok: false, error: `${name}: PNG header (IHDR) is missing or corrupt` };
  }
  if (width < 2 || height < 2) {
    return { ok: false, error: `${name}: PNG must be at least 2×2 pixels (got ${width}×${height})` };
  }
  if (width > MAX_PNG_DIM || height > MAX_PNG_DIM || width * height > MAX_PNG_PIXELS) {
    return { ok: false, error: `${name}: PNG resolution ${width}×${height} exceeds the ${MAX_PNG_DIM}×${MAX_PNG_DIM} limit — resize it first` };
  }
  if (interlace !== 0) {
    return { ok: false, error: `${name}: interlaced PNGs are not supported — re-save as non-interlaced PNG` };
  }
  if (bitDepth !== 8 && bitDepth !== 16) {
    return { ok: false, error: `${name}: unsupported PNG bit depth ${bitDepth} (use 8-bit or 16-bit PNG)` };
  }
  if (![0, 2, 3, 4, 6].includes(colorType)) {
    return { ok: false, error: `${name}: unsupported PNG color type ${colorType}` };
  }
  return { ok: true, kind: 'surface', info: `${width}×${height} px` };
}

function validateHeightGrid(name: string, bytes: Uint8Array): AssetValidationResult {
  const text = new TextDecoder().decode(bytes);
  let rows = 0;
  let cols = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(#|\/\/).*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/[\s,;]+/);
    for (const part of parts) {
      if (!Number.isFinite(Number(part))) {
        return { ok: false, error: `${name}: non-numeric value '${part.slice(0, 24)}' on row ${rows + 1}` };
      }
    }
    if (rows === 0) cols = parts.length;
    else if (parts.length !== cols) {
      return { ok: false, error: `${name}: row ${rows + 1} has ${parts.length} columns, expected ${cols}` };
    }
    rows++;
    if (rows * cols > MAX_GRID_CELLS) {
      return { ok: false, error: `${name}: height grid exceeds the ${MAX_GRID_CELLS.toLocaleString('en')} cell limit` };
    }
  }
  if (rows < 2 || cols < 2) {
    return { ok: false, error: `${name}: height file needs at least a 2×2 grid of numbers` };
  }
  return { ok: true, kind: 'surface', info: `${cols}×${rows} grid` };
}

export function validateDroppedFileMeta(
  name: string,
  size: number,
  currentProjectBytes = 0,
): { ok: true } | { ok: false; error: string } {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (!(ALLOWED_DROP_EXTS as readonly string[]).includes(ext)) {
    return {
      ok: false,
      error: `${name}: only .forma, .stl, .obj, .mtl, .3mf, .svg, .dxf, .ttf, .png, .dat and .csv files can be added`,
    };
  }
  if (size <= 0) {
    return { ok: false, error: `${name}: file is empty` };
  }
  if (size > MAX_ASSET_BYTES) {
    return { ok: false, error: `${name}: file exceeds the ${MAX_ASSET_BYTES / (1024 * 1024)} MB limit` };
  }
  if (currentProjectBytes + size > MAX_PROJECT_ASSET_BYTES) {
    return {
      ok: false,
      error: `${name}: adding this file exceeds the ${MAX_PROJECT_ASSET_BYTES / (1024 * 1024)} MB total project asset limit`,
    };
  }
  return { ok: true };
}

export function uniqueFilename(name: string, existing: Iterable<string>): string {
  const set = existing instanceof Set ? existing : new Set(existing);
  if (!set.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (set.has(`${stem}_${n}${ext}`)) n++;
  return `${stem}_${n}${ext}`;
}

export function validateDroppedAsset(name: string, bytes: Uint8Array, currentProjectBytes = 0): AssetValidationResult {
  const meta = validateDroppedFileMeta(name, bytes.byteLength, currentProjectBytes);
  if (!meta.ok) return meta;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'forma') return { ok: true, kind: 'forma' };
  if (ext === 'png') return validatePng(name, bytes);
  if (ext === 'dat' || ext === 'csv') return validateHeightGrid(name, bytes);
  if (ext === 'ttf') return { ok: true, kind: 'font' };
  if (ext === 'mtl') return { ok: true, kind: 'asset' };
  return { ok: true, kind: 'import' };
}

export function snippetForAsset(name: string): { label: string; code: string } | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'png') {
    return { label: 'insert Surface', code: `Surface("${name}", width: 80mm, height: 3mm, base: 1mm)` };
  }
  if (ext === 'dat' || ext === 'csv') {
    return { label: 'insert Surface', code: `Surface("${name}", width: 80mm, depth: 80mm, height: 10mm, base: 2mm)` };
  }
  if (ext === 'ttf') {
    return { label: 'insert Font', code: `Font("${name}", size: 10mm)` };
  }
  if (ext === 'mtl') return null;
  return { label: 'insert Import', code: `Import("${name}")` };
}
