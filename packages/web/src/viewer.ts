// A dependency-free WebGL viewer for Forma meshes: orbit / pan / zoom (mouse and touch),
// a build-plate grid, standard views and screenshots. Z is up, units are millimetres.

export interface MeshData {
  positions: Float32Array; // 3 floats per vertex, 3 vertices per triangle
  normals: Float32Array;
  colors: Float32Array; // rgb per vertex, 0..1
  bbox: [[number, number, number], [number, number, number]];
}

export type LayerMode = 'normal' | 'ghost' | 'hidden';

export interface ViewerLayer {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  opacity: number;
  mode: LayerMode;
  overlay: boolean;
}

type Vec3 = [number, number, number];
type Mat4 = Float32Array;

const VS = `
attribute vec3 aPos; attribute vec3 aNormal; attribute vec3 aColor;
uniform mat4 uView; uniform mat4 uProj;
varying vec3 vNormal; varying vec3 vColor; varying vec3 vViewPos; varying vec3 vWorldPos;
void main() {
  vWorldPos = aPos;
  vec4 p = uView * vec4(aPos, 1.0);
  vViewPos = p.xyz;
  vNormal = mat3(uView) * aNormal;
  vColor = aColor;
  gl_Position = uProj * p;
}`;

const FS = `
precision mediump float;
varying vec3 vNormal; varying vec3 vColor; varying vec3 vViewPos; varying vec3 vWorldPos;
uniform float uFlat;
uniform float uAlpha;
uniform vec4 uClip;
void main() {
  if (uFlat > 0.5) { gl_FragColor = vec4(vColor, uAlpha); return; }
  float clipOn = step(0.5, length(uClip.xyz));
  if (clipOn > 0.5 && dot(vWorldPos, uClip.xyz) > uClip.w) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(-vViewPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 key = normalize(vec3(0.45, 0.7, 0.55));
  vec3 fill = normalize(vec3(-0.6, -0.2, 0.4));
  float d = max(dot(n, key), 0.0) * 0.75 + max(dot(n, fill), 0.0) * 0.25;
  vec3 h = normalize(key + v);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.18;
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.12;
  vec3 baseCol = (clipOn > 0.5 && !gl_FrontFacing) ? mix(vColor, vec3(0.92, 0.42, 0.15), 0.55) : vColor;
  vec3 c = baseCol * (0.32 + 0.72 * d) + spec + rim;
  gl_FragColor = vec4(c, uAlpha);
}`;

function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function ortho(w: number, h: number, near: number, far: number): Mat4 {
  const nf = 1 / (near - far);
  return new Float32Array([2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, 2 * nf, 0, 0, 0, (far + near) * nf, 1]);
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}

export type ViewName = 'iso' | 'front' | 'top' | 'right';
export type ClipAxis = 'off' | 'x' | 'y' | 'z';
export interface MeasureResult {
  p1: Vec3;
  p2?: Vec3;
  dist?: number;
  dx?: number;
  dy?: number;
  dz?: number;
  snapped?: boolean;
}

export class Viewer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private loc: Record<string, any> = {};
  private layers: { name: string; buf: WebGLBuffer; positions: Float32Array; count: number; opacity: number; mode: LayerMode; overlay: boolean }[] = [];
  private soloLayer: string | null = null;
  private lines: { buf: WebGLBuffer; count: number } | null = null;
  private measureBuf: { buf: WebGLBuffer; count: number } | null = null;
  private bbox: MeshData['bbox'] | null = null;
  private target: Vec3 = [0, 0, 0];
  private yaw = -0.9;
  private pitch = 0.45;
  private dist = 200;
  private orthoView = false;
  showGrid = true;
  private clipAxis: ClipAxis = 'off';
  private clipFraction = 0.5;
  private clipFlip = false;
  private measureEnabled = false;
  private measurePts: Vec3[] = [];
  private onMeasureCb: ((res: MeasureResult | null) => void) | null = null;
  private downPos = new Map<number, { x: number; y: number }>();
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private frame = 0;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewer-canvas';
    container.appendChild(this.canvas);
    const gl = this.canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL is not available in this browser');
    this.gl = gl;
    this.prog = this.compile();
    for (const a of ['aPos', 'aNormal', 'aColor']) this.loc[a] = gl.getAttribLocation(this.prog, a);
    for (const u of ['uView', 'uProj', 'uFlat', 'uAlpha', 'uClip']) this.loc[u] = gl.getUniformLocation(this.prog, u);
    new ResizeObserver(() => this.redraw()).observe(container);
    this.bindInput();
    this.redraw();
  }

  private compile(): WebGLProgram {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error');
    return p;
  }

  /** Interleaves position, normal and colour (9 floats per vertex). */
  private upload(pos: Float32Array, nrm: Float32Array, col: Float32Array): WebGLBuffer {
    const n = pos.length / 3;
    const data = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      data.set(pos.subarray(i * 3, i * 3 + 3), i * 9);
      data.set(nrm.subarray(i * 3, i * 3 + 3), i * 9 + 3);
      data.set(col.subarray(i * 3, i * 3 + 3), i * 9 + 6);
    }
    const gl = this.gl;
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return buf;
  }

  /** Shows a single mesh. With fit=true the camera frames it; otherwise the view is kept (for live editing). */
  setMesh(m: MeshData | null, fit = false): void {
    if (!m) { this.setLayers([], null, fit); return; }
    this.setLayers([{ name: 'default', positions: m.positions, normals: m.normals, colors: m.colors, opacity: 1, mode: 'normal', overlay: false }], m.bbox, fit);
  }

  /** Shows multiple layers with independent visibility, ghosting and alpha blending. */
  setLayers(list: ViewerLayer[], bbox: MeshData['bbox'] | null, fit = false): void {
    const gl = this.gl;
    for (const l of this.layers) gl.deleteBuffer(l.buf);
    this.layers = [];
    const first = this.bbox === null;
    this.bbox = bbox;
    for (const l of list) {
      if (!l.positions.length) continue;
      this.layers.push({
        name: l.name,
        buf: this.upload(l.positions, l.normals, l.colors),
        positions: l.positions,
        count: l.positions.length / 3,
        opacity: l.opacity,
        mode: l.mode,
        overlay: l.overlay,
      });
    }
    if (this.soloLayer && !this.layers.some((l) => l.name === this.soloLayer)) this.soloLayer = null;
    this.buildGrid();
    if (bbox && (fit || first)) this.fit();
    this.redraw();
  }

  setLayerMode(name: string, mode: LayerMode): void {
    const l = this.layers.find((x) => x.name === name);
    if (l) { l.mode = mode; this.redraw(); }
  }

  setSoloLayer(name: string | null): void {
    this.soloLayer = name;
    this.redraw();
  }

  /** Configures the WebGL section clip plane (60 FPS shader clipping, zero CSG rebuilds). */
  setClipPlane(axis: ClipAxis, fraction = this.clipFraction, flip = this.clipFlip): number | null {
    this.clipAxis = axis;
    this.clipFraction = Math.max(0, Math.min(1, fraction));
    this.clipFlip = flip;
    this.redraw();
    return this.getClipCoord();
  }

  getClipCoord(): number | null {
    if (this.clipAxis === 'off' || !this.bbox) return null;
    const idx = this.clipAxis === 'x' ? 0 : this.clipAxis === 'y' ? 1 : 2;
    const lo = this.bbox[0][idx], hi = this.bbox[1][idx];
    return lo + (hi - lo) * this.clipFraction;
  }

  private currentClipVec(): [number, number, number, number] {
    const coord = this.getClipCoord();
    if (coord === null) return [0, 0, 0, 0];
    const sign = this.clipFlip ? -1 : 1;
    if (this.clipAxis === 'x') return [sign, 0, 0, sign * coord];
    if (this.clipAxis === 'y') return [0, sign, 0, sign * coord];
    return [0, 0, sign, sign * coord];
  }

  setMeasureMode(on: boolean, onMeasure?: (res: MeasureResult | null) => void): void {
    this.measureEnabled = on;
    if (onMeasure) this.onMeasureCb = onMeasure;
    this.canvas.style.cursor = on ? 'crosshair' : '';
    if (!on) this.clearMeasure();
  }

  clearMeasure(): void {
    this.measurePts = [];
    if (this.measureBuf) {
      this.gl.deleteBuffer(this.measureBuf.buf);
      this.measureBuf = null;
    }
    this.onMeasureCb?.(null);
    this.redraw();
  }

  private rebuildMeasureOverlay(): void {
    const gl = this.gl;
    if (this.measureBuf) { gl.deleteBuffer(this.measureBuf.buf); this.measureBuf = null; }
    if (!this.measurePts.length) return;
    const pos: number[] = [], col: number[] = [];
    const s = Math.max(this.dist * 0.015, 0.5);
    const addLine = (a: Vec3, b: Vec3, c: [number, number, number]) => { pos.push(...a, ...b); col.push(...c, ...c); };
    const accent: [number, number, number] = [0.95, 0.38, 0.08];
    for (const p of this.measurePts) {
      addLine([p[0] - s, p[1], p[2]], [p[0] + s, p[1], p[2]], accent);
      addLine([p[0], p[1] - s, p[2]], [p[0], p[1] + s, p[2]], accent);
      addLine([p[0], p[1], p[2] - s], [p[0], p[1], p[2] + s], accent);
    }
    if (this.measurePts.length === 2) {
      addLine(this.measurePts[0], this.measurePts[1], accent);
    }
    const pArr = new Float32Array(pos);
    this.measureBuf = { buf: this.upload(pArr, new Float32Array(pArr.length), new Float32Array(col)), count: pArr.length / 3 };
  }

  private pickSurfacePoint(clientX: number, clientY: number): { pt: Vec3; snapped: boolean } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const aspect = rect.width / rect.height;
    const eye = this.eye();
    const up: Vec3 = Math.abs(this.pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
    const zAxis = norm(sub(eye, this.target));
    const xAxis = norm(cross(up, zAxis));
    const yAxis = cross(zAxis, xAxis);
    const halfH = Math.tan((40 * Math.PI) / 360);
    const halfW = halfH * aspect;

    let ro: Vec3, rd: Vec3;
    if (this.orthoView) {
      const hSpan = this.dist * halfH;
      const wSpan = hSpan * aspect;
      ro = [
        eye[0] + xAxis[0] * nx * wSpan + yAxis[0] * ny * hSpan,
        eye[1] + xAxis[1] * nx * wSpan + yAxis[1] * ny * hSpan,
        eye[2] + xAxis[2] * nx * wSpan + yAxis[2] * ny * hSpan,
      ];
      rd = [-zAxis[0], -zAxis[1], -zAxis[2]];
    } else {
      ro = eye;
      rd = norm([
        -zAxis[0] + xAxis[0] * nx * halfW + yAxis[0] * ny * halfH,
        -zAxis[1] + xAxis[1] * nx * halfW + yAxis[1] * ny * halfH,
        -zAxis[2] + xAxis[2] * nx * halfW + yAxis[2] * ny * halfH,
      ]);
    }

    const clip = this.currentClipVec();
    const clipOn = Math.hypot(clip[0], clip[1], clip[2]) > 0.5;
    let bestT = Infinity;
    let bestHit: Vec3 | null = null;
    let bestTri: [Vec3, Vec3, Vec3] | null = null;

    const visible = this.layers.filter((l) => (this.soloLayer !== null ? l.name === this.soloLayer : l.mode !== 'hidden'));
    for (const l of visible) {
      const p = l.positions;
      for (let i = 0; i < p.length; i += 9) {
        const a: Vec3 = [p[i], p[i + 1], p[i + 2]];
        const b: Vec3 = [p[i + 3], p[i + 4], p[i + 5]];
        const c: Vec3 = [p[i + 6], p[i + 7], p[i + 8]];
        const e1 = sub(b, a), e2 = sub(c, a);
        const h = cross(rd, e2);
        const det = dot(e1, h);
        if (Math.abs(det) < 1e-8) continue;
        const inv = 1 / det;
        const s = sub(ro, a);
        const u = inv * dot(s, h);
        if (u < 0 || u > 1) continue;
        const q = cross(s, e1);
        const v = inv * dot(rd, q);
        if (v < 0 || u + v > 1) continue;
        const t = inv * dot(e2, q);
        if (t <= 1e-4 || t >= bestT) continue;
        const hit: Vec3 = [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
        if (clipOn && hit[0] * clip[0] + hit[1] * clip[1] + hit[2] * clip[2] > clip[3] + 1e-4) continue;
        bestT = t;
        bestHit = hit;
        bestTri = [a, b, c];
      }
    }
    if (!bestHit || !bestTri) return null;

    // Vertex snapping: snap to closest triangle vertex if within ~10px in screen space
    const near = Math.max(this.dist / 1000, 0.01), far = this.dist * 50 + 1000;
    const proj = this.orthoView
      ? ortho(2 * this.dist * halfW, 2 * this.dist * halfH, -far, far)
      : perspective((40 * Math.PI) / 180, aspect, near, far);
    const view = lookAt(eye, this.target, up);
    const toScreen = (pt: Vec3): [number, number] => {
      const vx = view[0] * pt[0] + view[4] * pt[1] + view[8] * pt[2] + view[12];
      const vy = view[1] * pt[0] + view[5] * pt[1] + view[9] * pt[2] + view[13];
      const vz = view[2] * pt[0] + view[6] * pt[1] + view[10] * pt[2] + view[14];
      const cx = proj[0] * vx + proj[4] * vy + proj[8] * vz + proj[12];
      const cy = proj[1] * vx + proj[5] * vy + proj[9] * vz + proj[13];
      const cw = proj[3] * vx + proj[7] * vy + proj[11] * vz + proj[15] || 1;
      return [(cx / cw * 0.5 + 0.5) * rect.width + rect.left, (0.5 - cy / cw * 0.5) * rect.height + rect.top];
    };
    let snappedPt = bestHit;
    let snapped = false;
    let bestPx = 10;
    for (const vtx of bestTri) {
      const [sx, sy] = toScreen(vtx);
      const px = Math.hypot(sx - clientX, sy - clientY);
      if (px < bestPx) { bestPx = px; snappedPt = vtx; snapped = true; }
    }
    return { pt: snappedPt, snapped };
  }

  private buildGrid(): void {
    const gl = this.gl;
    if (this.lines) gl.deleteBuffer(this.lines.buf);
    const bb = this.bbox ?? [[-50, -50, 0], [50, 50, 0]];
    const span = Math.max(bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], 20);
    const step = span > 400 ? 50 : span > 150 ? 20 : span > 40 ? 10 : 5;
    const half = Math.ceil((span * 0.9 + Math.max(Math.abs(bb[0][0]), Math.abs(bb[1][0]), Math.abs(bb[0][1]), Math.abs(bb[1][1]))) / step) * step;
    const z = Math.min(0, bb[0][2]) - 0.01;
    const pos: number[] = [], col: number[] = [];
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const minor = dark ? [0.22, 0.24, 0.28] : [0.84, 0.86, 0.89];
    const major = dark ? [0.32, 0.35, 0.4] : [0.72, 0.75, 0.8];
    const line = (a: Vec3, b: Vec3, c: number[]) => { pos.push(...a, ...b); col.push(...c, ...c); };
    for (let v = -half; v <= half + 1e-9; v += step) {
      const c = Math.abs(v) < 1e-9 ? major : Math.round(v / step) % 5 === 0 ? major : minor;
      line([v, -half, z], [v, half, z], c);
      line([-half, v, z], [half, v, z], c);
    }
    const axis = Math.min(half, Math.max(10, step * 2));
    line([0, 0, z + 0.02], [axis, 0, z + 0.02], [0.86, 0.3, 0.3]);
    line([0, 0, z + 0.02], [0, axis, z + 0.02], [0.3, 0.72, 0.36]);
    line([0, 0, z], [0, 0, z + axis], [0.32, 0.5, 0.92]);
    const p = new Float32Array(pos);
    this.lines = { buf: this.upload(p, new Float32Array(p.length), new Float32Array(col)), count: p.length / 3 };
  }

  fit(): void {
    const bb = this.bbox;
    if (!bb) return;
    this.target = [(bb[0][0] + bb[1][0]) / 2, (bb[0][1] + bb[1][1]) / 2, (bb[0][2] + bb[1][2]) / 2];
    const r = Math.max(Math.hypot(bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], bb[1][2] - bb[0][2]) / 2, 1);
    this.dist = r / Math.sin((40 * Math.PI) / 360) * 1.1;
    this.redraw();
  }

  view(name: ViewName): void {
    const angles: Record<ViewName, [number, number, boolean]> = {
      iso: [-0.9, 0.45, false], front: [-Math.PI / 2, 0, true], top: [-Math.PI / 2, Math.PI / 2 - 1e-4, true], right: [0, 0, true],
    };
    [this.yaw, this.pitch, this.orthoView] = angles[name];
    this.fit();
  }

  screenshot(): string {
    this.draw();
    return this.canvas.toDataURL('image/png');
  }

  redraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private eye(): Vec3 {
    const cp = Math.cos(this.pitch);
    return [this.target[0] + this.dist * cp * Math.cos(this.yaw), this.target[1] + this.dist * cp * Math.sin(this.yaw),
      this.target[2] + this.dist * Math.sin(this.pitch)];
  }

  private draw(): void {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    const bg = getComputedStyle(c).getPropertyValue('--viewer-bg').trim() || '#f3f5f8';
    const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bg);
    gl.clearColor(rgb ? parseInt(rgb[1], 16) / 255 : 0.95, rgb ? parseInt(rgb[2], 16) / 255 : 0.96, rgb ? parseInt(rgb[3], 16) / 255 : 0.97, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.prog);
    const aspect = w / h;
    const near = Math.max(this.dist / 1000, 0.01), far = this.dist * 50 + 1000;
    const proj = this.orthoView
      ? ortho(2 * this.dist * Math.tan((40 * Math.PI) / 360) * aspect, 2 * this.dist * Math.tan((40 * Math.PI) / 360), -far, far)
      : perspective((40 * Math.PI) / 180, aspect, near, far);
    const up: Vec3 = Math.abs(this.pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
    gl.uniformMatrix4fv(this.loc.uProj, false, proj);
    gl.uniformMatrix4fv(this.loc.uView, false, lookAt(this.eye(), this.target, up));
    const clip = this.currentClipVec();
    gl.uniform4f(this.loc.uClip, clip[0], clip[1], clip[2], clip[3]);
    const bind = (buf: WebGLBuffer) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const stride = 36;
      for (const [name, off] of [['aPos', 0], ['aNormal', 12], ['aColor', 24]] as [string, number][]) {
        gl.enableVertexAttribArray(this.loc[name]);
        gl.vertexAttribPointer(this.loc[name], 3, gl.FLOAT, false, stride, off);
      }
    };
    if (this.lines && this.showGrid) {
      gl.uniform1f(this.loc.uFlat, 1);
      gl.uniform1f(this.loc.uAlpha, 1);
      bind(this.lines.buf);
      gl.drawArrays(gl.LINES, 0, this.lines.count);
    }
    const visible = this.layers.filter((l) => {
      if (this.soloLayer !== null) return l.name === this.soloLayer;
      return l.mode !== 'hidden';
    });
    const alphaOf = (l: typeof this.layers[number]) =>
      l.mode === 'ghost' ? Math.min(l.opacity, 0.28) : l.opacity;

    const opaque = visible.filter((l) => alphaOf(l) >= 0.99);
    const translucent = visible.filter((l) => alphaOf(l) < 0.99);

    gl.uniform1f(this.loc.uFlat, 0);
    if (opaque.length) {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.uniform1f(this.loc.uAlpha, 1);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      for (const l of opaque) {
        bind(l.buf);
        gl.drawArrays(gl.TRIANGLES, 0, l.count);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (translucent.length) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const l of translucent) {
        gl.uniform1f(this.loc.uAlpha, alphaOf(l));
        bind(l.buf);
        gl.drawArrays(gl.TRIANGLES, 0, l.count);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (this.measureBuf) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(this.loc.uFlat, 1);
      gl.uniform1f(this.loc.uAlpha, 1);
      bind(this.measureBuf.buf);
      gl.drawArrays(gl.LINES, 0, this.measureBuf.count);
      gl.enable(gl.DEPTH_TEST);
    }
  }

  private bindInput(): void {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.downPos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) this.pinch = this.pinchDist();
    });
    const end = (e: PointerEvent) => {
      const start = this.downPos.get(e.pointerId);
      this.downPos.delete(e.pointerId);
      this.pointers.delete(e.pointerId);
      this.pinch = 0;
      if (this.measureEnabled && e.button === 0 && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 4) {
        const picked = this.pickSurfacePoint(e.clientX, e.clientY);
        if (picked) {
          if (this.measurePts.length >= 2) this.measurePts = [];
          this.measurePts.push(picked.pt);
          this.rebuildMeasureOverlay();
          this.redraw();
          if (this.measurePts.length === 1) {
            this.onMeasureCb?.({ p1: this.measurePts[0], snapped: picked.snapped });
          } else {
            const [a, b] = this.measurePts;
            const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), dz = Math.abs(b[2] - a[2]);
            this.onMeasureCb?.({ p1: a, p2: b, dist: Math.hypot(dx, dy, dz), dx, dy, dz, snapped: picked.snapped });
          }
        }
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this.pointers.size === 2) {
        const d = this.pinchDist();
        if (this.pinch) this.zoom(this.pinch / d);
        this.pinch = d;
        this.pan(dx / 2, dy / 2);
      } else if (e.buttons & 6 || e.shiftKey) {
        this.pan(dx, dy);
      } else {
        this.orthoView = false;
        this.yaw -= dx * 0.008;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + dy * 0.008));
      }
      this.redraw();
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.0015));
    }, { passive: false });
    c.addEventListener('dblclick', () => this.fit());
  }

  private pinchDist(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  }

  private zoom(f: number): void {
    this.dist = Math.max(1, Math.min(1e5, this.dist * f));
    this.redraw();
  }

  private pan(dx: number, dy: number): void {
    const eye = this.eye();
    const fwd = norm(sub(this.target, eye));
    const up: Vec3 = Math.abs(this.pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
    const right = norm(cross(fwd, up));
    const camUp = cross(right, fwd);
    const s = (2 * this.dist * Math.tan((20 * Math.PI) / 180)) / Math.max(this.canvas.clientHeight, 1);
    for (let k = 0; k < 3; k++) this.target[k] += (-right[k] * dx + camUp[k] * dy) * s;
    this.redraw();
  }
}
