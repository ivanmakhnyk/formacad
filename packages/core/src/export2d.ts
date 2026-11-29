// 2D SVG and DXF exporters (for laser cutters, CNC, and 2D CAD).
// Extracts exact 2D contours (with holes) via Manifold CrossSection (slice for 2D shapes, XY projection for 3D).

import { FormaError } from './errors.js';
import { Poly, Vec2 } from './geometry.js';
import { manifoldContours2d } from './manifold.js';

const fmt = (n: number): string => {
  const r = Math.round(n * 1e4) / 1e4;
  return Object.is(r, -0) ? '0' : String(r);
};

function getContours(polys: Poly[], is2d: boolean): { contours: Vec2[][]; minX: number; minY: number; maxX: number; maxY: number } {
  const contours = manifoldContours2d(polys, is2d);
  if (contours === null) throw new FormaError('2D export requires a closed (manifold) shape');
  const nonEmpty = contours.filter((c) => c.length >= 3);
  if (!nonEmpty.length) throw new FormaError('2D export produced an empty outline');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of nonEmpty) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { contours: nonEmpty, minX, minY, maxX, maxY };
}

/** Export 2D contours as an SVG document in millimetres (1:1 scale, Y-flipped to SVG coords, holes via evenodd). */
export function svgText(polys: Poly[], is2d = false): string {
  const { contours, minX, minY, maxX, maxY } = getContours(polys, is2d);
  const w = Math.max(maxX - minX, 1e-4);
  const h = Math.max(maxY - minY, 1e-4);
  const parts: string[] = [];
  for (const ring of contours) {
    const cmds = ring.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x - minX)} ${fmt(maxY - y)}`);
    parts.push(cmds.join(' ') + ' Z');
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w)}mm" height="${fmt(h)}mm" viewBox="0 0 ${fmt(w)} ${fmt(h)}">`,
    `  <path d="${parts.join(' ')}" fill="#1d1f22" fill-rule="evenodd" stroke="#000000" stroke-width="0.2"/>`,
    '</svg>',
    '',
  ].join('\n');
}

export function svgBytes(polys: Poly[], is2d = false): Uint8Array {
  return new TextEncoder().encode(svgText(polys, is2d));
}

/** Export 2D contours as an ASCII AutoCAD R12 DXF document in millimetres (closed POLYLINE entities). */
export function dxfText(polys: Poly[], is2d = false): string {
  const { contours, minX, minY, maxX, maxY } = getContours(polys, is2d);
  const lines: string[] = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1009',
    '9', '$INSUNITS', '70', '4',
    '9', '$EXTMIN', '10', fmt(minX), '20', fmt(minY), '30', '0',
    '9', '$EXTMAX', '10', fmt(maxX), '20', fmt(maxY), '30', '0',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
  ];
  for (const ring of contours) {
    lines.push('0', 'POLYLINE', '8', '0', '66', '1', '70', '1', '10', '0', '20', '0', '30', '0');
    for (const [x, y] of ring) {
      lines.push('0', 'VERTEX', '8', '0', '10', fmt(x), '20', fmt(y), '30', '0');
    }
    lines.push('0', 'SEQEND', '8', '0');
  }
  lines.push('0', 'ENDSEC', '0', 'EOF', '');
  return lines.join('\n');
}

export function dxfBytes(polys: Poly[], is2d = false): Uint8Array {
  return new TextEncoder().encode(dxfText(polys, is2d));
}

const MM_TO_PT = 72 / 25.4;

/** Export 2D contours as a 1:1 millimetre-scale PDF 1.4 vector template (10mm margin, even-odd fill + hairline stroke). */
export function pdfText(polys: Poly[], is2d = false): string {
  const { contours, minX, minY, maxX, maxY } = getContours(polys, is2d);
  const marginMm = 10;
  const pageW = Math.max(maxX - minX, 1e-4) + marginMm * 2;
  const pageH = Math.max(maxY - minY, 1e-4) + marginMm * 2;
  const wPt = fmt(pageW * MM_TO_PT);
  const hPt = fmt(pageH * MM_TO_PT);

  const ops: string[] = [
    '0.567 w',
    '0 0 0 RG',
    '0.94 0.95 0.96 rg',
  ];
  for (const ring of contours) {
    ring.forEach(([x, y], i) => {
      const px = fmt((x - minX + marginMm) * MM_TO_PT);
      const py = fmt((y - minY + marginMm) * MM_TO_PT);
      ops.push(`${px} ${py} ${i === 0 ? 'm' : 'l'}`);
    });
    ops.push('h');
  }
  ops.push('B*');
  const stream = ops.join('\n') + '\n';

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Contents 4 0 R /Resources << >> >>\nendobj\n`,
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`,
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(out.length);
    out += obj;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return out;
}

export function pdfBytes(polys: Poly[], is2d = false): Uint8Array {
  return new TextEncoder().encode(pdfText(polys, is2d));
}
