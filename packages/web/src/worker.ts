// Runs the Forma engine in a Web Worker so the page stays responsive during long builds.

import { build, MemoryHost } from '../../core/src/index.js';
import type { BuildRequest, BuildResponse } from './protocol.js';
import { PROJECT_ROOT } from './protocol.js';

const ctx: any = self;

ctx.onmessage = (ev: MessageEvent<BuildRequest>) => {
  const req = ev.data;
  const files: Record<string, string | Uint8Array> = {};
  for (const [rel, data] of Object.entries(req.files)) files[PROJECT_ROOT + rel] = data;
  let res: BuildResponse;
  try {
    const host = new MemoryHost(files, PROJECT_ROOT);
    const { report, polys } = build({ host, file: PROJECT_ROOT + req.main, defines: req.defines, quality: req.quality });
    if (report.error?.file) report.error.file = report.error.file.replace(PROJECT_ROOT, '');
    res = { id: req.id, report };
    if (report.ok && polys) {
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
      const bb = report.bbox_mm!;
      res.mesh = { positions, normals, triangleColors, bbox: [bb.min, bb.max] };
    }
  } catch (e: any) {
    res = { id: req.id, report: { ok: false }, crash: String(e?.stack ?? e) };
  }
  ctx.postMessage(res, res.mesh ? [res.mesh.positions.buffer, res.mesh.normals.buffer] : []);
};
