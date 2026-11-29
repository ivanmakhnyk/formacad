// Messages between the page and the engine worker.

import type { BuildReport } from '../../core/src/index.js';

export interface BuildRequest {
  id: number;
  /** Project revision key (source + params + quality) captured when this build was requested. */
  revision: string;
  /** Project files by path relative to the project root, e.g. "main.forma", "assets/logo.svg". */
  files: Record<string, string | Uint8Array>;
  main: string;
  defines: Record<string, string>;
  quality: 'draft' | 'normal' | 'fine';
}

export interface LayerTransfer {
  name: string;
  export: boolean;
  visible: boolean;
  opacity: number;
  color: string | null;
  overlay: boolean;
  positions: Float32Array;
  normals: Float32Array;
  triangleColors: string[];
}

export interface BuildResponse {
  id: number;
  /** Echoed project revision key from the originating BuildRequest. */
  revision: string;
  report: BuildReport;
  /** Combined exportable mesh for STL/3MF export, when the build succeeded. */
  mesh?: {
    positions: Float32Array;
    normals: Float32Array;
    /** Per-triangle colour as "#rrggbb", or "" for the default colour. */
    triangleColors: string[];
    bbox: [[number, number, number], [number, number, number]];
  };
  /** Per-layer meshes for multi-layer WebGL rendering and instant visibility toggles. */
  layers?: LayerTransfer[];
  /** Set when the engine itself failed (a bug, not a mistake in the model). */
  crash?: string;
}

export interface Export2dRequest {
  export2d: 'svg' | 'dxf' | 'pdf';
  /** Expected compiled revision; the worker refuses to export if its cached model does not match. */
  revision: string;
}

export interface Export2dResponse {
  export2d: 'svg' | 'dxf' | 'pdf';
  revision: string;
  bytes?: Uint8Array;
  error?: string;
}

export type WorkerRequest = BuildRequest | Export2dRequest;
export type WorkerResponse = BuildResponse | Export2dResponse;

export const PROJECT_ROOT = '/project/';
