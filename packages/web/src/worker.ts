// Runs the Forma engine in a Web Worker so the page stays responsive during long builds.
// Note: core/index.js uses top-level await to initialize Manifold WASM. Registering `onmessage`
// synchronously and dynamically importing core ensures the initial build message is never dropped
// while WASM is loading.

import type { Poly } from '../../core/src/index.js';
import type { BuildResponse, Export2dResponse, LayerTransfer, WorkerRequest } from './protocol.js';
import { PROJECT_ROOT } from './protocol.js';

const ctx: any = self;
const corePromise = import('../../core/src/index.js');

let lastPolys: Poly[] | null = null;
let lastIs2d = false;
let lastRevision: string | null = null;
let queue: Promise<void> = Promise.resolve();

function packPolys(polys: Poly[]): { positions: Float32Array; normals: Float32Array; triangleColors: string[] } {
  let n = 0;
  for (const p of polys) n += p.v.length - 2;
  const positions = new Float32Array(n * 9), normals = new Float32Array(n * 9);
  const triangleColors: string[] = new Array(n);
  let t = 0;
  for (const p of polys) {
    const v = p.v;
    const [nx, ny, nz] = p.n;
    const [x0, y0, z0] = v[0];
    const col = p.c ? p.c.slice(0, 7) : '';
    for (let i = 1; i < v.length - 1; i++) {
      const [x1, y1, z1] = v[i];
      const [x2, y2, z2] = v[i + 1];
      const o = t * 9;
      positions[o] = x0; positions[o + 1] = y0; positions[o + 2] = z0;
      positions[o + 3] = x1; positions[o + 4] = y1; positions[o + 5] = z1;
      positions[o + 6] = x2; positions[o + 7] = y2; positions[o + 8] = z2;
      normals[o] = nx; normals[o + 1] = ny; normals[o + 2] = nz;
      normals[o + 3] = nx; normals[o + 4] = ny; normals[o + 5] = nz;
      normals[o + 6] = nx; normals[o + 7] = ny; normals[o + 8] = nz;
      triangleColors[t] = col;
      t++;
    }
  }
  return { positions, normals, triangleColors };
}

async function handleMessage(msg: WorkerRequest): Promise<void> {
  const { build, dxfBytes, MemoryHost, pdfBytes, svgBytes } = await corePromise;
  if ('export2d' in msg) {
    let res: Export2dResponse;
    try {
      if (!lastPolys || lastRevision !== msg.revision) throw new Error('model is outdated — rebuild before exporting');
      const bytes = msg.export2d === 'svg'
        ? svgBytes(lastPolys, lastIs2d)
        : msg.export2d === 'pdf'
          ? pdfBytes(lastPolys, lastIs2d)
          : dxfBytes(lastPolys, lastIs2d);
      res = { export2d: msg.export2d, revision: msg.revision, bytes };
      ctx.postMessage(res, [bytes.buffer]);
    } catch (e: any) {
      res = { export2d: msg.export2d, revision: msg.revision, error: String(e?.msg ?? e?.message ?? e) };
      ctx.postMessage(res);
    }
    return;
  }
  const req = msg;
  lastPolys = null;
  lastRevision = null;
  const files: Record<string, string | Uint8Array> = {};
  for (const [rel, data] of Object.entries(req.files)) files[PROJECT_ROOT + rel] = data;
  let res: BuildResponse;
  const transfers: Transferable[] = [];
  try {
    const host = new MemoryHost(files, PROJECT_ROOT);
    const { report, polys, layers, is2d } = build({ host, file: PROJECT_ROOT + req.main, defines: req.defines, quality: req.quality });
    lastPolys = report.ok ? polys : null;
    lastIs2d = Boolean(is2d);
    lastRevision = report.ok && polys ? req.revision : null;
    if (report.error?.file) report.error.file = report.error.file.replace(PROJECT_ROOT, '');
    res = { id: req.id, revision: req.revision, report };
    if (report.ok && polys) {
      const packed = packPolys(polys);
      const bb = report.bbox_mm!;
      res.mesh = { ...packed, bbox: [bb.min, bb.max] };
      transfers.push(packed.positions.buffer, packed.normals.buffer);
      if (layers && layers.length) {
        res.layers = layers.map((l): LayerTransfer => {
          const lp = packPolys(l.polys);
          transfers.push(lp.positions.buffer, lp.normals.buffer);
          return {
            name: l.name, export: l.export, visible: l.visible, opacity: l.opacity,
            color: l.color, overlay: l.overlay, ...lp,
          };
        });
      }
    }
  } catch (e: any) {
    lastPolys = null;
    lastRevision = null;
    res = { id: req.id, revision: req.revision, report: { ok: false }, crash: String(e?.stack ?? e) };
  }
  ctx.postMessage(res, transfers);
}

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  queue = queue.then(() => handleMessage(ev.data));
};
