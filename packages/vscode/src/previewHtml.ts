// Self-contained interactive WebGL 3D preview HTML for the VSCode Webview panel.
// Feature parity with the Forma Web Playground: XY grid & axes, ortho/perspective,
// 60 FPS section-plane cutaway, click-to-measure ruler with vertex snapping,
// normal/ghost/hidden/solo layers, interactive param sliders, .animate() timeline,
// print() console log, quality switcher, and PNG screenshot export.

export function getPreviewHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    font: 12px/1.4 var(--vscode-font-family, system-ui, sans-serif);
    color: var(--vscode-foreground, #e0e0e0);
    background: var(--vscode-editor-background, #1e1e1e);
    display: flex; flex-direction: column;
  }
  .bar {
    display: flex; align-items: center; gap: 5px; padding: 5px 8px; flex-wrap: wrap;
    border-bottom: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
  }
  .bar button, .bar select {
    font: inherit; font-size: 11px; padding: 3px 7px; border-radius: 4px; cursor: pointer;
    border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground, #3a3d41);
    color: var(--vscode-button-secondaryForeground, #fff);
  }
  .bar select { background: var(--vscode-dropdown-background, #3c3c3c); color: var(--vscode-dropdown-foreground, #eee); border-color: var(--vscode-dropdown-border, #555); }
  .bar button:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
  .bar button.primary { background: var(--vscode-button-background, #e8661c); color: var(--vscode-button-foreground, #fff); }
  .bar button.on { background: #e8661c; color: #fff; }
  .sep { width: 1px; height: 16px; background: var(--vscode-panel-border, #444); margin: 0 2px; }
  .spacer { flex: 1; }

  .subbar {
    display: flex; align-items: center; gap: 8px; padding: 5px 10px; flex-wrap: wrap;
    border-bottom: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-editorWidget-background, #202022);
    font-size: 11px;
  }
  .subbar[hidden] { display: none; }
  .subbar button {
    font: inherit; font-size: 11px; padding: 2px 7px; border-radius: 4px; cursor: pointer;
    border: 1px solid var(--vscode-panel-border, #444);
    background: var(--vscode-button-secondaryBackground, #3a3d41);
    color: var(--vscode-button-secondaryForeground, #fff);
  }
  .subbar button.on { background: #e8661c; color: #fff; border-color: #e8661c; }
  .subbar input[type=range] { width: 140px; accent-color: #e8661c; }
  .mono { font-family: var(--vscode-editor-font-family, monospace); }

  .main { display: flex; flex: 1; min-height: 0; position: relative; }
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; }
  canvas:active { cursor: grabbing; }
  canvas.measuring { cursor: crosshair; }

  .side {
    width: 230px; max-width: 45%; overflow-y: auto; padding: 8px 10px;
    border-left: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
    display: flex; flex-direction: column; gap: 10px;
  }
  .side[hidden] { display: none; }
  .side-hdr { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.85; }
  .side-hdr button { font-size: 10px; padding: 1px 6px; border-radius: 3px; cursor: pointer; border: 1px solid var(--vscode-panel-border, #444); background: transparent; color: inherit; }
  .param-row { display: flex; flex-direction: column; gap: 3px; }
  .param-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 11px; }
  .param-val { font-family: var(--vscode-editor-font-family, monospace); opacity: 0.85; }
  .param-row input[type=range] { width: 100%; accent-color: #e8661c; }
  .param-row select, .param-row input[type=text] {
    width: 100%; font: inherit; font-size: 11px; padding: 3px 6px; border-radius: 3px;
    background: var(--vscode-input-background, #3c3c3c); color: var(--vscode-input-foreground, #eee);
    border: 1px solid var(--vscode-input-border, #555);
  }

  .err {
    padding: 7px 10px; font-size: 12px; white-space: pre-wrap;
    background: rgba(210, 63, 49, 0.18); color: #ff8a80;
    border-bottom: 1px solid rgba(210, 63, 49, 0.45);
  }
  .err[hidden] { display: none; }

  .layers {
    display: flex; gap: 6px; flex-wrap: wrap; align-items: center; padding: 4px 8px; font-size: 11px;
    border-top: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
  }
  .layers[hidden] { display: none; }
  .layer-pill {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px;
    border: 1px solid var(--vscode-panel-border, #444); cursor: pointer; user-select: none;
  }
  .layer-pill.ghost { opacity: 0.65; border-style: dashed; }
  .layer-pill.hidden { opacity: 0.35; text-decoration: line-through; }
  .layer-pill.solo { border-color: #e8661c; box-shadow: 0 0 0 1px #e8661c; }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .layer-hint { margin-left: auto; opacity: 0.55; font-size: 10px; }

  .logbox {
    max-height: 120px; overflow-y: auto; padding: 6px 10px;
    border-top: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-panel-background, #1b1b1d);
    font: 11px/1.45 var(--vscode-editor-font-family, monospace);
  }
  .logbox[hidden] { display: none; }
  .log-line { white-space: pre-wrap; word-break: break-all; }
  .log-ln { opacity: 0.5; margin-right: 8px; }

  .stats {
    display: flex; gap: 12px; flex-wrap: wrap; align-items: center; padding: 5px 10px; font-size: 11px;
    border-top: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
  }
  .ok { color: #5cc98a; }
  .warn { color: #e3b341; }
</style>
</head>
<body>
<div class="bar">
  <button data-v="iso">Iso</button>
  <button data-v="front">Front</button>
  <button data-v="right">Right</button>
  <button data-v="top">Top</button>
  <button data-v="fit">Fit</button>
  <span class="sep"></span>
  <button id="btnGrid" class="on" title="Toggle XY build-plate grid and axes">Grid</button>
  <button id="btnOrtho" title="Toggle orthographic / perspective projection">Ortho</button>
  <button id="btnSection" title="60 FPS section-plane cutaway">Section</button>
  <button id="btnRuler" title="Click two points on the mesh to measure (vertex snapping)">Ruler</button>
  <span class="sep"></span>
  <button id="btnParams" hidden title="Toggle interactive param sliders">Params</button>
  <button id="btnLog" hidden title="Toggle print() console output">Log</button>
  <select id="selQuality" title="Curve smoothness">
    <option value="draft">Draft</option>
    <option value="normal" selected>Normal</option>
    <option value="fine">Fine</option>
  </select>
  <span class="spacer"></span>
  <button id="btnShot" title="Save PNG screenshot of current 3D view">PNG</button>
  <button class="primary" data-exp="stl">STL</button>
  <button data-exp="3mf">3MF</button>
  <button data-exp="glb">GLB</button>
  <button data-exp="pdf">PDF</button>
</div>

<div id="sectionBar" class="subbar" hidden>
  <span>Section:</span>
  <button data-clip="off" class="on">Off</button>
  <button data-clip="x">X</button>
  <button data-clip="y">Y</button>
  <button data-clip="z">Z</button>
  <input id="clipRange" type="range" min="0" max="1" step="0.005" value="0.5">
  <span id="clipVal" class="mono">—</span>
  <button id="btnClipFlip">Flip</button>
</div>

<div id="rulerBar" class="subbar" hidden>
  <span>Ruler:</span>
  <span id="rulerReadout" class="mono">Click two points on the model…</span>
  <button id="btnRulerClear">Clear</button>
</div>

<div id="animBar" class="subbar" hidden>
  <button id="btnAnimPlay">▶ Play</button>
  <input id="animRange" type="range" min="0" max="1" step="0.01" value="0">
  <span id="animReadout" class="mono">0%</span>
  <button id="btnAnimReset">Reset</button>
</div>

<div id="err" class="err" hidden></div>

<div class="main">
  <div class="stage"><canvas id="c"></canvas></div>
  <div id="paramsPanel" class="side" hidden>
    <div class="side-hdr">
      <span>Parameters</span>
      <button id="btnParamsReset">Reset</button>
    </div>
    <div id="paramsList"></div>
  </div>
</div>

<div id="layers" class="layers" hidden></div>
<div id="logBox" class="logbox" hidden></div>
<div id="stats" class="stats">Waiting for a .forma file...</div>

<script>
const vscode = acquireVsCodeApi();
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });

// ---- Math helpers ----
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function ortho(w, h, near, far) {
  const nf = 1 / (near - far);
  return new Float32Array([2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, 2 * nf, 0, 0, 0, (far + near) * nf, 1]);
}
function lookAt(eye, target, up) {
  const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}

// ---- WebGL shaders (Playground lighting + section clip + backface cutaway tint) ----
const VS = \`
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uView;
uniform mat4 uProj;
varying vec3 vNormal;
varying vec3 vColor;
varying vec3 vViewPos;
varying vec3 vWorldPos;
void main() {
  vWorldPos = aPos;
  vec4 p = uView * vec4(aPos, 1.0);
  vViewPos = p.xyz;
  vNormal = mat3(uView) * aNormal;
  vColor = aColor;
  gl_Position = uProj * p;
}\`;

const FS = \`
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
varying vec3 vViewPos;
varying vec3 vWorldPos;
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
}\`;

function compileShader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog);
const loc = {
  aPos: gl.getAttribLocation(prog, 'aPos'),
  aNormal: gl.getAttribLocation(prog, 'aNormal'),
  aColor: gl.getAttribLocation(prog, 'aColor'),
  uView: gl.getUniformLocation(prog, 'uView'),
  uProj: gl.getUniformLocation(prog, 'uProj'),
  uFlat: gl.getUniformLocation(prog, 'uFlat'),
  uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
  uClip: gl.getUniformLocation(prog, 'uClip'),
};

function uploadInterleaved(pos, nrm, col) {
  const n = pos.length / 3;
  const data = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    data[i * 9] = pos[i * 3]; data[i * 9 + 1] = pos[i * 3 + 1]; data[i * 9 + 2] = pos[i * 3 + 2];
    data[i * 9 + 3] = nrm[i * 3]; data[i * 9 + 4] = nrm[i * 3 + 1]; data[i * 9 + 5] = nrm[i * 3 + 2];
    data[i * 9 + 6] = col[i * 3]; data[i * 9 + 7] = col[i * 3 + 1]; data[i * 9 + 8] = col[i * 3 + 2];
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buf;
}

// ---- Viewer state ----
let layers = [];
let layerModes = new Map();   // name -> 'normal' | 'ghost' | 'hidden'
let soloLayer = null;
let gridBuf = null;
let measureBuf = null;
let measurePts = [];
let measureEnabled = false;
let showGrid = true;
let orthoView = false;
let clipAxis = 'off';
let clipFraction = 0.5;
let clipFlip = false;
let target = [0, 0, 0], dist = 140, yaw = -0.9, pitch = 0.45;
let bbox = null, firstFit = true, frameId = 0;

function eyePos() {
  const cp = Math.cos(pitch);
  return [
    target[0] + dist * cp * Math.cos(yaw),
    target[1] + dist * cp * Math.sin(yaw),
    target[2] + dist * Math.sin(pitch),
  ];
}

function getClipCoord() {
  if (clipAxis === 'off' || !bbox) return null;
  const idx = clipAxis === 'x' ? 0 : clipAxis === 'y' ? 1 : 2;
  return bbox[0][idx] + (bbox[1][idx] - bbox[0][idx]) * clipFraction;
}

function currentClipVec() {
  const coord = getClipCoord();
  if (coord === null) return [0, 0, 0, 0];
  const sign = clipFlip ? -1 : 1;
  if (clipAxis === 'x') return [sign, 0, 0, sign * coord];
  if (clipAxis === 'y') return [0, sign, 0, sign * coord];
  return [0, 0, sign, sign * coord];
}

function updateClipReadout() {
  const c = getClipCoord();
  document.getElementById('clipVal').textContent = c === null ? '—' : clipAxis.toUpperCase() + ' = ' + c.toFixed(1) + ' mm';
}

function buildGrid() {
  if (gridBuf) gl.deleteBuffer(gridBuf.buf);
  const bb = bbox || [[-50, -50, 0], [50, 50, 0]];
  const span = Math.max(bb[1][0] - bb[0][0], bb[1][1] - bb[0][1], 20);
  const step = span > 400 ? 50 : span > 150 ? 20 : span > 40 ? 10 : 5;
  const half = Math.ceil((span * 0.9 + Math.max(Math.abs(bb[0][0]), Math.abs(bb[1][0]), Math.abs(bb[0][1]), Math.abs(bb[1][1]))) / step) * step;
  const z = Math.min(0, bb[0][2]) - 0.01;
  const pos = [], col = [];
  const minor = [0.24, 0.26, 0.30];
  const major = [0.36, 0.39, 0.45];
  const line = (a, b, c) => { pos.push(...a, ...b); col.push(...c, ...c); };
  for (let v = -half; v <= half + 1e-9; v += step) {
    const c = (Math.abs(v) < 1e-9 || Math.round(v / step) % 5 === 0) ? major : minor;
    line([v, -half, z], [v, half, z], c);
    line([-half, v, z], [half, v, z], c);
  }
  const axis = Math.min(half, Math.max(10, step * 2));
  line([0, 0, z + 0.02], [axis, 0, z + 0.02], [0.88, 0.32, 0.32]);
  line([0, 0, z + 0.02], [0, axis, z + 0.02], [0.32, 0.76, 0.38]);
  line([0, 0, z], [0, 0, z + axis], [0.34, 0.54, 0.94]);
  const p = new Float32Array(pos);
  gridBuf = { buf: uploadInterleaved(p, new Float32Array(p.length), new Float32Array(col)), count: p.length / 3 };
}

function rebuildMeasureOverlay() {
  if (measureBuf) { gl.deleteBuffer(measureBuf.buf); measureBuf = null; }
  if (!measurePts.length) return;
  const pos = [], col = [];
  const s = Math.max(dist * 0.015, 0.6);
  const accent = [0.96, 0.42, 0.10];
  const addLine = (a, b) => { pos.push(...a, ...b); col.push(...accent, ...accent); };
  for (const p of measurePts) {
    addLine([p[0] - s, p[1], p[2]], [p[0] + s, p[1], p[2]]);
    addLine([p[0], p[1] - s, p[2]], [p[0], p[1] + s, p[2]]);
    addLine([p[0], p[1], p[2] - s], [p[0], p[1], p[2] + s]);
  }
  if (measurePts.length === 2) addLine(measurePts[0], measurePts[1]);
  const pArr = new Float32Array(pos);
  measureBuf = { buf: uploadInterleaved(pArr, new Float32Array(pArr.length), new Float32Array(col)), count: pArr.length / 3 };
}

function pickSurfacePoint(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
  const aspect = rect.width / rect.height;
  const eye = eyePos();
  const up = Math.abs(pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
  const zAxis = norm(sub(eye, target));
  const xAxis = norm(cross(up, zAxis));
  const yAxis = cross(zAxis, xAxis);
  const halfH = Math.tan((40 * Math.PI) / 360);
  const halfW = halfH * aspect;
  let ro, rd;
  if (orthoView) {
    const hSpan = dist * halfH, wSpan = hSpan * aspect;
    ro = [eye[0] + xAxis[0] * nx * wSpan + yAxis[0] * ny * hSpan, eye[1] + xAxis[1] * nx * wSpan + yAxis[1] * ny * hSpan, eye[2] + xAxis[2] * nx * wSpan + yAxis[2] * ny * hSpan];
    rd = [-zAxis[0], -zAxis[1], -zAxis[2]];
  } else {
    ro = eye;
    rd = norm([-zAxis[0] + xAxis[0] * nx * halfW + yAxis[0] * ny * halfH, -zAxis[1] + xAxis[1] * nx * halfW + yAxis[1] * ny * halfH, -zAxis[2] + xAxis[2] * nx * halfW + yAxis[2] * ny * halfH]);
  }
  const clip = currentClipVec();
  const clipOn = Math.hypot(clip[0], clip[1], clip[2]) > 0.5;
  let bestT = Infinity, bestHit = null, bestTri = null;
  const vis = layers.filter((l) => (soloLayer !== null ? l.name === soloLayer : (layerModes.get(l.name) || 'normal') !== 'hidden'));
  for (const l of vis) {
    const p = l.positions;
    for (let i = 0; i < p.length; i += 9) {
      const a = [p[i], p[i + 1], p[i + 2]], b = [p[i + 3], p[i + 4], p[i + 5]], c = [p[i + 6], p[i + 7], p[i + 8]];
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
      const hit = [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
      if (clipOn && hit[0] * clip[0] + hit[1] * clip[1] + hit[2] * clip[2] > clip[3] + 1e-4) continue;
      bestT = t; bestHit = hit; bestTri = [a, b, c];
    }
  }
  if (!bestHit || !bestTri) return null;
  const near = Math.max(dist / 1000, 0.01), far = dist * 50 + 1000;
  const proj = orthoView ? ortho(2 * dist * halfW, 2 * dist * halfH, -far, far) : perspective((40 * Math.PI) / 180, aspect, near, far);
  const view = lookAt(eye, target, up);
  const toScreen = (pt) => {
    const vx = view[0] * pt[0] + view[4] * pt[1] + view[8] * pt[2] + view[12];
    const vy = view[1] * pt[0] + view[5] * pt[1] + view[9] * pt[2] + view[13];
    const vz = view[2] * pt[0] + view[6] * pt[1] + view[10] * pt[2] + view[14];
    const cx = proj[0] * vx + proj[4] * vy + proj[8] * vz + proj[12];
    const cy = proj[1] * vx + proj[5] * vy + proj[9] * vz + proj[13];
    const cw = proj[3] * vx + proj[7] * vy + proj[11] * vz + proj[15] || 1;
    return [(cx / cw * 0.5 + 0.5) * rect.width + rect.left, (0.5 - cy / cw * 0.5) * rect.height + rect.top];
  };
  let snappedPt = bestHit, snapped = false, bestPx = 10;
  for (const vtx of bestTri) {
    const [sx, sy] = toScreen(vtx);
    const px = Math.hypot(sx - clientX, sy - clientY);
    if (px < bestPx) { bestPx = px; snappedPt = vtx; snapped = true; }
  }
  return { pt: snappedPt, snapped };
}

function fitView() {
  if (!bbox) return;
  target = [(bbox[0][0] + bbox[1][0]) / 2, (bbox[0][1] + bbox[1][1]) / 2, (bbox[0][2] + bbox[1][2]) / 2];
  const r = Math.max(Math.hypot(bbox[1][0] - bbox[0][0], bbox[1][1] - bbox[0][1], bbox[1][2] - bbox[0][2]) / 2, 1);
  dist = r / Math.sin((40 * Math.PI) / 360) * 1.1;
  redraw();
}

function redraw() {
  if (frameId) return;
  frameId = requestAnimationFrame(() => { frameId = 0; draw(); });
}

function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0.11, 0.12, 0.14, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(prog);

  const aspect = w / h;
  const near = Math.max(dist / 1000, 0.01), far = dist * 50 + 1000;
  const proj = orthoView
    ? ortho(2 * dist * Math.tan((40 * Math.PI) / 360) * aspect, 2 * dist * Math.tan((40 * Math.PI) / 360), -far, far)
    : perspective((40 * Math.PI) / 180, aspect, near, far);
  const up = Math.abs(pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
  gl.uniformMatrix4fv(loc.uProj, false, proj);
  gl.uniformMatrix4fv(loc.uView, false, lookAt(eyePos(), target, up));
  const clip = currentClipVec();
  gl.uniform4f(loc.uClip, clip[0], clip[1], clip[2], clip[3]);

  const bind = (buf) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(loc.aNormal); gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 36, 12);
    gl.enableVertexAttribArray(loc.aColor); gl.vertexAttribPointer(loc.aColor, 3, gl.FLOAT, false, 36, 24);
  };

  if (gridBuf && showGrid) {
    gl.uniform1f(loc.uFlat, 1);
    gl.uniform1f(loc.uAlpha, 1);
    bind(gridBuf.buf);
    gl.drawArrays(gl.LINES, 0, gridBuf.count);
  }

  const vis = layers.filter((l) => (soloLayer !== null ? l.name === soloLayer : (layerModes.get(l.name) || 'normal') !== 'hidden'));
  const alphaOf = (l) => (layerModes.get(l.name) === 'ghost' ? Math.min(l.opacity, 0.28) : l.opacity);
  const opaque = vis.filter((l) => alphaOf(l) >= 0.99);
  const translucent = vis.filter((l) => alphaOf(l) < 0.99);

  gl.uniform1f(loc.uFlat, 0);
  if (opaque.length) {
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.uniform1f(loc.uAlpha, 1);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    for (const l of opaque) { bind(l.buf); gl.drawArrays(gl.TRIANGLES, 0, l.count); }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  if (translucent.length) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const l of translucent) { gl.uniform1f(loc.uAlpha, alphaOf(l)); bind(l.buf); gl.drawArrays(gl.TRIANGLES, 0, l.count); }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
  if (measureBuf) {
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(loc.uFlat, 1);
    gl.uniform1f(loc.uAlpha, 1);
    bind(measureBuf.buf);
    gl.drawArrays(gl.LINES, 0, measureBuf.count);
    gl.enable(gl.DEPTH_TEST);
  }
}

function renderLayerPills() {
  const el = document.getElementById('layers');
  if (layers.length > 1) {
    el.hidden = false;
    el.innerHTML = layers.map((l) => {
      const m = layerModes.get(l.name) || 'normal';
      const cls = ['layer-pill', m === 'ghost' ? 'ghost' : '', m === 'hidden' ? 'hidden' : '', soloLayer === l.name ? 'solo' : ''].filter(Boolean).join(' ');
      const suffix = m === 'ghost' ? ' (ghost)' : '';
      return \`<span class="\${cls}" data-layer="\${l.name}" title="Click: Normal → Ghost → Hidden | Right-click: Solo"><span class="dot" style="background:\${l.color}"></span>\${l.name}\${suffix}</span>\`;
    }).join('') + '<span class="layer-hint">Click: Normal/Ghost/Hide · Right-click: Solo</span>';
    el.querySelectorAll('.layer-pill').forEach((p) => {
      p.onclick = () => {
        const n = p.dataset.layer;
        const cur = layerModes.get(n) || 'normal';
        const next = cur === 'normal' ? 'ghost' : cur === 'ghost' ? 'hidden' : 'normal';
        layerModes.set(n, next);
        soloLayer = null;
        renderLayerPills();
        redraw();
      };
      p.oncontextmenu = (e) => {
        e.preventDefault();
        const n = p.dataset.layer;
        soloLayer = soloLayer === n ? null : n;
        renderLayerPills();
        redraw();
      };
    });
  } else {
    el.hidden = true;
  }
}

function uploadLayers(raw) {
  for (const l of layers) gl.deleteBuffer(l.buf);
  layers = raw.filter((l) => l.positions.length > 0).map((l) => {
    const pos = new Float32Array(l.positions);
    const nrm = new Float32Array(l.normals);
    const col = new Float32Array(l.colors);
    if (!layerModes.has(l.name)) layerModes.set(l.name, 'normal');
    return { name: l.name, color: l.color, opacity: l.opacity, positions: pos, buf: uploadInterleaved(pos, nrm, col), count: pos.length / 3 };
  });
  if (soloLayer && !layers.some((l) => l.name === soloLayer)) soloLayer = null;
  renderLayerPills();
  buildGrid();
}

// ---- Pointer orbit / pan / zoom / ruler ----
let drag = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, pan: e.button === 2 || e.shiftKey };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && measureEnabled && e.button === 0 && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= 4) {
    const picked = pickSurfacePoint(e.clientX, e.clientY);
    if (picked) {
      if (measurePts.length >= 2) measurePts = [];
      measurePts.push(picked.pt);
      rebuildMeasureOverlay();
      redraw();
      const out = document.getElementById('rulerReadout');
      const snapTag = picked.snapped ? ' [snapped]' : '';
      if (measurePts.length === 1) {
        const p = measurePts[0];
        out.textContent = \`P1: (\${p[0].toFixed(2)}, \${p[1].toFixed(2)}, \${p[2].toFixed(2)}) mm\${snapTag} — click P2\`;
      } else {
        const [a, b] = measurePts;
        const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), dz = Math.abs(b[2] - a[2]);
        const d = Math.hypot(dx, dy, dz);
        out.textContent = \`Dist: \${d.toFixed(2)} mm  (ΔX \${dx.toFixed(2)}, ΔY \${dy.toFixed(2)}, ΔZ \${dz.toFixed(2)})\${snapTag}\`;
      }
    }
  }
  drag = null;
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.pan) {
    const eye = eyePos();
    const fwd = norm(sub(target, eye));
    const up = Math.abs(pitch) > Math.PI / 2 - 1e-3 ? [0, 1, 0] : [0, 0, 1];
    const right = norm(cross(fwd, up));
    const camUp = cross(right, fwd);
    const s = (2 * dist * Math.tan((20 * Math.PI) / 180)) / Math.max(canvas.clientHeight, 1);
    for (let k = 0; k < 3; k++) target[k] += (-right[k] * dx + camUp[k] * dy) * s;
  } else {
    orthoView = false;
    document.getElementById('btnOrtho').classList.remove('on');
    yaw -= dx * 0.008;
    pitch = Math.max(-1.55, Math.min(1.55, pitch + dy * 0.008));
  }
  redraw();
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.max(1, Math.min(1e5, dist * Math.exp(e.deltaY * 0.0015))); redraw(); }, { passive: false });
canvas.addEventListener('dblclick', fitView);
new ResizeObserver(() => redraw()).observe(canvas.parentElement);

// ---- Toolbar controls ----
document.querySelectorAll('[data-v]').forEach((b) => {
  b.onclick = () => {
    const v = b.dataset.v;
    if (v === 'iso') { yaw = -0.9; pitch = 0.45; orthoView = false; }
    else if (v === 'front') { yaw = -Math.PI / 2; pitch = 0; orthoView = true; }
    else if (v === 'right') { yaw = 0; pitch = 0; orthoView = true; }
    else if (v === 'top') { yaw = -Math.PI / 2; pitch = Math.PI / 2 - 1e-4; orthoView = true; }
    document.getElementById('btnOrtho').classList.toggle('on', orthoView);
    fitView();
  };
});

document.getElementById('btnGrid').onclick = (e) => {
  showGrid = !showGrid;
  e.target.classList.toggle('on', showGrid);
  redraw();
};
document.getElementById('btnOrtho').onclick = (e) => {
  orthoView = !orthoView;
  e.target.classList.toggle('on', orthoView);
  redraw();
};
document.getElementById('btnSection').onclick = (e) => {
  const bar = document.getElementById('sectionBar');
  bar.hidden = !bar.hidden;
  e.target.classList.toggle('on', !bar.hidden);
  if (bar.hidden) { clipAxis = 'off'; updateClipReadout(); redraw(); }
};
document.querySelectorAll('[data-clip]').forEach((b) => {
  b.onclick = () => {
    clipAxis = b.dataset.clip;
    document.querySelectorAll('[data-clip]').forEach((x) => x.classList.toggle('on', x === b));
    updateClipReadout();
    redraw();
  };
});
document.getElementById('clipRange').oninput = (e) => {
  clipFraction = parseFloat(e.target.value);
  updateClipReadout();
  redraw();
};
document.getElementById('btnClipFlip').onclick = (e) => {
  clipFlip = !clipFlip;
  e.target.classList.toggle('on', clipFlip);
  redraw();
};

document.getElementById('btnRuler').onclick = (e) => {
  measureEnabled = !measureEnabled;
  e.target.classList.toggle('on', measureEnabled);
  canvas.classList.toggle('measuring', measureEnabled);
  document.getElementById('rulerBar').hidden = !measureEnabled;
  if (!measureEnabled) { measurePts = []; rebuildMeasureOverlay(); redraw(); }
};
document.getElementById('btnRulerClear').onclick = () => {
  measurePts = [];
  rebuildMeasureOverlay();
  document.getElementById('rulerReadout').textContent = 'Click two points on the model…';
  redraw();
};

document.getElementById('selQuality').onchange = (e) => {
  vscode.postMessage({ type: 'quality', quality: e.target.value });
};
document.getElementById('btnShot').onclick = () => {
  draw();
  vscode.postMessage({ type: 'screenshot', dataUrl: canvas.toDataURL('image/png') });
};
document.querySelectorAll('[data-exp]').forEach((b) => {
  b.onclick = () => vscode.postMessage({ type: 'export', kind: b.dataset.exp });
});

// ---- Interactive params panel ----
let currentDefines = {};
let lastParamSig = '';
let paramTimer = null;

function parseQty(s) {
  const m = /^(-?\\d+(?:\\.\\d+)?)(.*)$/.exec(String(s).trim());
  return m ? [parseFloat(m[1]), m[2]] : null;
}

function sendDefines() {
  if (paramTimer) clearTimeout(paramTimer);
  paramTimer = setTimeout(() => vscode.postMessage({ type: 'params', defines: currentDefines }), 80);
}

function renderParams(params, paramMeta) {
  const names = Object.keys(params || {});
  const btn = document.getElementById('btnParams');
  const panel = document.getElementById('paramsPanel');
  if (!names.length) {
    btn.hidden = true;
    panel.hidden = true;
    lastParamSig = '';
    return;
  }
  btn.hidden = false;
  const sig = JSON.stringify({ names, paramMeta });
  if (sig === lastParamSig) return;
  lastParamSig = sig;
  const list = document.getElementById('paramsList');
  list.innerHTML = '';
  for (const name of names) {
    const meta = (paramMeta && paramMeta[name]) || {};
    const curVal = currentDefines[name] !== undefined ? currentDefines[name] : params[name];
    const row = document.createElement('div');
    row.className = 'param-row';
    const top = document.createElement('div');
    top.className = 'param-top';
    const lbl = document.createElement('span'); lbl.textContent = name;
    const valSpan = document.createElement('span'); valSpan.className = 'param-val'; valSpan.textContent = curVal;
    top.append(lbl, valSpan);
    row.appendChild(top);

    if (meta.options && meta.options.length) {
      const sel = document.createElement('select');
      for (const opt of meta.options) {
        const o = document.createElement('option');
        o.value = opt; o.textContent = opt;
        if (opt === curVal) o.selected = true;
        sel.appendChild(o);
      }
      sel.onchange = () => { currentDefines[name] = sel.value; valSpan.textContent = sel.value; sendDefines(); };
      row.appendChild(sel);
    } else if (curVal === 'true' || curVal === 'false') {
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = curVal === 'true';
      cb.onchange = () => { const v = cb.checked ? 'true' : 'false'; currentDefines[name] = v; valSpan.textContent = v; sendDefines(); };
      top.appendChild(cb);
    } else {
      const q = parseQty(curVal);
      if (q) {
        const [num, unit] = q;
        const lo = meta.min !== undefined ? parseQty(meta.min)[0] : (num > 0 ? Math.max(0, num * 0.25) : num - 20);
        const hi = meta.max !== undefined ? parseQty(meta.max)[0] : (num > 0 ? num * 2.5 : num + 20);
        const step = meta.step !== undefined ? parseQty(meta.step)[0] : Math.max(Number(((hi - lo) / 100).toPrecision(2)), 0.1);
        const rng = document.createElement('input');
        rng.type = 'range'; rng.min = String(lo); rng.max = String(hi); rng.step = String(step); rng.value = String(num);
        rng.oninput = () => {
          const v = rng.value + unit;
          currentDefines[name] = v;
          valSpan.textContent = v;
          sendDefines();
        };
        row.appendChild(rng);
      } else {
        const inp = document.createElement('input');
        inp.type = 'text'; inp.value = curVal;
        inp.onchange = () => { currentDefines[name] = inp.value; valSpan.textContent = inp.value; sendDefines(); };
        row.appendChild(inp);
      }
    }
    list.appendChild(row);
  }
}

document.getElementById('btnParams').onclick = (e) => {
  const panel = document.getElementById('paramsPanel');
  panel.hidden = !panel.hidden;
  e.target.classList.toggle('on', !panel.hidden);
  redraw();
};
document.getElementById('btnParamsReset').onclick = () => {
  currentDefines = {};
  lastParamSig = '';
  vscode.postMessage({ type: 'params', defines: {} });
};

// ---- .animate() Timeline (backpressure-controlled: never queues frames behind slow builds) ----
let animPlaying = false, animProgress = 0, animDuration = 3, animInFlight = false, animLastTs = 0, animNextTimer = null, pendingScrubU = null;

function syncAnimUi(paramMeta) {
  const animated = Object.values(paramMeta || {}).filter((m) => m && m.animate);
  const bar = document.getElementById('animBar');
  if (!animated.length) {
    bar.hidden = true;
    stopAnim();
    return;
  }
  bar.hidden = false;
  animDuration = Math.max(0.5, Number(animated[0].animate.duration || 3));
}

function requestAnimFrame(u) {
  animInFlight = true;
  document.getElementById('animRange').value = String(u);
  document.getElementById('animReadout').textContent = Math.round(u * 100) + '%';
  vscode.postMessage({ type: 'animate', u });
}

function stepAnimLoop() {
  if (!animPlaying || animInFlight) return;
  const now = performance.now();
  const dt = Math.min(0.5, Math.max(0.016, (now - animLastTs) / 1000));
  animLastTs = now;
  animProgress = (animProgress + dt / animDuration) % 1;
  requestAnimFrame(animProgress);
}

function onFrameFinished() {
  animInFlight = false;
  if (pendingScrubU !== null) {
    const u = pendingScrubU;
    pendingScrubU = null;
    requestAnimFrame(u);
    return;
  }
  if (animPlaying) {
    if (animNextTimer) clearTimeout(animNextTimer);
    animNextTimer = setTimeout(stepAnimLoop, 16);
  }
}

function stopAnim(notifyHost = false) {
  animPlaying = false;
  pendingScrubU = null;
  if (animNextTimer) { clearTimeout(animNextTimer); animNextTimer = null; }
  document.getElementById('btnAnimPlay').textContent = '▶ Play';
  if (notifyHost) vscode.postMessage({ type: 'animateStop' });
}

document.getElementById('btnAnimPlay').onclick = () => {
  if (animPlaying) { stopAnim(true); return; }
  animPlaying = true;
  animLastTs = performance.now();
  document.getElementById('btnAnimPlay').textContent = '⏸ Pause';
  stepAnimLoop();
};
document.getElementById('animRange').oninput = (e) => {
  stopAnim(false);
  animProgress = parseFloat(e.target.value);
  if (animInFlight) {
    pendingScrubU = animProgress;
    document.getElementById('animReadout').textContent = Math.round(animProgress * 100) + '%';
  } else {
    requestAnimFrame(animProgress);
  }
};
document.getElementById('btnAnimReset').onclick = () => {
  stopAnim(true);
  animProgress = 0;
  document.getElementById('animRange').value = '0';
  document.getElementById('animReadout').textContent = '0%';
  vscode.postMessage({ type: 'params', defines: currentDefines });
};

// ---- print() Log console ----
document.getElementById('btnLog').onclick = (e) => {
  const box = document.getElementById('logBox');
  box.hidden = !box.hidden;
  e.target.classList.toggle('on', !box.hidden);
  redraw();
};

function renderLogs(logs) {
  const btn = document.getElementById('btnLog');
  const box = document.getElementById('logBox');
  if (!logs || !logs.length) {
    btn.hidden = true;
    box.hidden = true;
    return;
  }
  btn.hidden = false;
  btn.textContent = \`Log (\${logs.length})\`;
  box.innerHTML = logs.map((e) => \`<div class="log-line"><span class="log-ln">L\${e.line ?? '?'}</span>\${String(e.text).replace(/</g, '&lt;')}</div>\`).join('');
}

// ---- Message handler ----
window.addEventListener('message', (ev) => {
  const msg = ev.data;
  const errEl = document.getElementById('err');
  if (msg.type === 'error') {
    errEl.hidden = false;
    errEl.textContent = msg.message;
    onFrameFinished();
    return;
  }
  if (msg.type === 'model') {
    errEl.hidden = true;
    if (msg.quality) document.getElementById('selQuality').value = msg.quality;
    bbox = [msg.report.bbox_mm.min, msg.report.bbox_mm.max];
    uploadLayers(msg.layers);
    if (firstFit) { fitView(); firstFit = false; }
    updateClipReadout();
    redraw();
    renderParams(msg.report.params, msg.report.param_meta);
    syncAnimUi(msg.report.param_meta);
    renderLogs(msg.report.log);
    const [sx, sy, sz] = msg.report.size_mm;
    document.getElementById('stats').innerHTML =
      \`<span>\${sx.toFixed(1)} × \${sy.toFixed(1)} × \${sz.toFixed(1)} mm</span>\`
      + \`<span>\${(msg.report.volume_mm3 / 1000).toFixed(1)} cm³</span>\`
      + \`<span>\${msg.report.triangles.toLocaleString('en')} tris</span>\`
      + \`<span class="\${msg.report.watertight ? 'ok' : 'warn'}" title="\${msg.report.watertight ? 'Closed watertight mesh (0 open edges)' : 'Mesh has open edges'}">\${msg.report.watertight ? '✓ watertight' : '⚠ ' + msg.report.open_edges + ' open edges'}</span>\`
      + \`<span>\${msg.report.seconds.toFixed(2)}s</span>\`;
    onFrameFinished();
  }
});

vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
}
