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
        for (let i = 1; i < v.length - 1; i++) {
          const tri = [v[0], v[i], v[i + 1]];
          for (let k = 0; k < 3; k++) {
            positions.set(tri[k], t * 9 + k * 3);
            normals.set(p.n, t * 9 + k * 3);
          }
          triangleColors[t] = p.c ? p.c.slice(0, 7) : '';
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
