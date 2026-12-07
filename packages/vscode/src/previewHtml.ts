// Self-contained interactive WebGL 3D preview HTML for the VSCode Webview panel.

export function getPreviewHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    font: 13px/1.4 var(--vscode-font-family, system-ui, sans-serif);
    color: var(--vscode-foreground, #e0e0e0);
    background: var(--vscode-editor-background, #1e1e1e);
    display: flex; flex-direction: column;
  }
  .bar {
    display: flex; align-items: center; gap: 6px; padding: 6px 10px; flex-wrap: wrap;
    border-bottom: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
  }
  .bar button {
    font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 4px; cursor: pointer;
    border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground, #3a3d41);
    color: var(--vscode-button-secondaryForeground, #fff);
  }
  .bar button:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
  .bar button.primary {
    background: var(--vscode-button-background, #e8661c);
    color: var(--vscode-button-foreground, #fff);
  }
  .bar button.on { outline: 1px solid var(--vscode-focusBorder, #e8661c); }
  .spacer { flex: 1; }
  .stage { position: relative; flex: 1; min-height: 0; }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; }
  canvas:active { cursor: grabbing; }
  .stats {
    display: flex; gap: 12px; flex-wrap: wrap; padding: 6px 10px; font-size: 12px;
    border-top: 1px solid var(--vscode-panel-border, #333);
    background: var(--vscode-sideBar-background, #252526);
  }
  .ok { color: #5cc98a; }
  .warn { color: #e3b341; }
  .err {
    padding: 8px 12px; font-size: 12px; white-space: pre-wrap;
    background: rgba(210, 63, 49, 0.18); color: #ff8a80;
    border-bottom: 1px solid rgba(210, 63, 49, 0.45);
  }
  .err[hidden] { display: none; }
  .layers {
    display: flex; gap: 6px; flex-wrap: wrap; padding: 5px 10px; font-size: 12px;
    border-top: 1px solid var(--vscode-panel-border, #333);
  }
  .layers[hidden] { display: none; }
  .layer-pill {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px;
    border: 1px solid var(--vscode-panel-border, #444); cursor: pointer; opacity: 1;
  }
  .layer-pill.off { opacity: 0.4; text-decoration: line-through; }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
</style>
</head>
<body>
<div class="bar">
  <button data-v="iso">Iso</button>
  <button data-v="front">Front</button>
  <button data-v="right">Right</button>
  <button data-v="top">Top</button>
  <button data-v="fit">Fit</button>
  <span class="spacer"></span>
  <button class="primary" data-exp="stl">Export STL</button>
  <button data-exp="3mf">Export 3MF</button>
  <button data-exp="glb">Export GLB</button>
  <button data-exp="pdf">Export PDF</button>
</div>
<div id="err" class="err" hidden></div>
<div class="stage"><canvas id="c"></canvas></div>
<div id="layers" class="layers" hidden></div>
<div id="stats" class="stats">Waiting for a .forma file...</div>

<script>
const vscode = acquireVsCodeApi();
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });

let layers = [];
let hiddenLayers = new Set();
let target = [0, 0, 0], dist = 120, yaw = -0.65, pitch = 0.55;
let bbox = null, firstFit = true;

const VS = \`
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
uniform mat4 uMvp;
varying vec3 vNorm;
varying vec3 vCol;
void main() {
  vNorm = aNorm;
  vCol = aCol;
  gl_Position = uMvp * vec4(aPos, 1.0);
}\`;
const FS = \`
precision mediump float;
varying vec3 vNorm;
varying vec3 vCol;
uniform float uAlpha;
void main() {
  vec3 n = normalize(vNorm);
  float d1 = max(dot(n, normalize(vec3(0.55, 0.45, 0.85))), 0.0);
  float d2 = max(dot(n, normalize(vec3(-0.6, -0.4, 0.3))), 0.0);
  float lit = 0.32 + 0.58 * d1 + 0.18 * d2;
  gl_FragColor = vec4(vCol * lit, uAlpha);
}\`;

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog);
gl.useProgram(prog);

const aPos = gl.getAttribLocation(prog, 'aPos');
const aNorm = gl.getAttribLocation(prog, 'aNorm');
const aCol = gl.getAttribLocation(prog, 'aCol');
const uMvp = gl.getUniformLocation(prog, 'uMvp');
const uAlpha = gl.getUniformLocation(prog, 'uAlpha');

function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      o[j * 4 + i] = a[i]*b[j*4] + a[4+i]*b[j*4+1] + a[8+i]*b[j*4+2] + a[12+i]*b[j*4+3];
  return o;
}
function perspective(fov, asp, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return new Float32Array([f/asp,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
}
function lookAt(eye, ctr, up) {
  const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const norm = (v) => { const l = Math.hypot(...v) || 1; return [v[0]/l, v[1]/l, v[2]/l]; };
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const z = norm(sub(eye, ctr)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([
    x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
    -dot(x,eye), -dot(y,eye), -dot(z,eye), 1
  ]);
}

function fitView() {
  if (!bbox) return;
  const [mn, mx] = bbox;
  target = [(mn[0]+mx[0])/2, (mn[1]+mx[1])/2, (mn[2]+mx[2])/2];
  const r = Math.max(5, Math.hypot(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]) / 2);
  dist = r * 2.6;
}

function draw() {
  if (!gl) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0.11, 0.12, 0.14, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const eye = [target[0] + dist * cp * Math.cos(yaw), target[1] + dist * cp * Math.sin(yaw), target[2] + dist * sp];
  const up = Math.abs(pitch) > 1.5 ? [0, 1, 0] : [0, 0, 1];
  const mvp = mat4Mul(perspective(0.7, w / h, Math.max(0.1, dist * 0.01), dist * 20), lookAt(eye, target, up));
  gl.uniformMatrix4fv(uMvp, false, mvp);

  const drawLayer = (l) => {
    gl.uniform1f(uAlpha, l.opacity);
    gl.bindBuffer(gl.ARRAY_BUFFER, l.posBuf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, l.normBuf);
    gl.enableVertexAttribArray(aNorm);
    gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, l.colBuf);
    gl.enableVertexAttribArray(aCol);
    gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, l.count);
  };

  gl.depthMask(true);
  for (const l of layers) if (!hiddenLayers.has(l.name) && l.opacity >= 0.99) drawLayer(l);
  gl.depthMask(false);
  for (const l of layers) if (!hiddenLayers.has(l.name) && l.opacity < 0.99) drawLayer(l);
  gl.depthMask(true);
}

function uploadLayers(incoming) {
  for (const l of layers) { gl.deleteBuffer(l.posBuf); gl.deleteBuffer(l.normBuf); gl.deleteBuffer(l.colBuf); }
  layers = incoming.map((l) => {
    const mk = (arr) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); return b; };
    return { name: l.name, color: l.color, opacity: l.opacity, export: l.export, count: l.positions.length / 3,
      posBuf: mk(l.positions), normBuf: mk(l.normals), colBuf: mk(l.colors) };
  });
  const el = document.getElementById('layers');
  if (layers.length > 1 || (layers.length === 1 && layers[0].name !== 'default')) {
    el.hidden = false;
    el.innerHTML = layers.map((l) =>
      \`<span class="layer-pill\${hiddenLayers.has(l.name) ? ' off' : ''}" data-layer="\${l.name}"><span class="dot" style="background:\${l.color}"></span>\${l.name}</span>\`
    ).join('');
    el.querySelectorAll('.layer-pill').forEach((p) => {
      p.onclick = () => {
        const n = p.dataset.layer;
        if (hiddenLayers.has(n)) hiddenLayers.delete(n); else hiddenLayers.add(n);
        p.classList.toggle('off', hiddenLayers.has(n));
        draw();
      };
    });
  } else {
    el.hidden = true;
  }
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.pan) {
    const s = dist * 0.0015;
    target[0] += (-Math.sin(yaw) * dx) * s;
    target[1] += (Math.cos(yaw) * dx) * s;
    target[2] += dy * s;
  } else {
    yaw -= dx * 0.008;
    pitch = Math.max(-1.54, Math.min(1.54, pitch + dy * 0.008));
  }
  draw();
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); dist *= Math.exp(e.deltaY * 0.0012); draw(); }, { passive: false });
window.addEventListener('resize', draw);

document.querySelectorAll('[data-v]').forEach((b) => {
  b.onclick = () => {
    const v = b.dataset.v;
    if (v === 'iso') { yaw = -0.65; pitch = 0.55; }
    else if (v === 'front') { yaw = -Math.PI / 2; pitch = 0.01; }
    else if (v === 'right') { yaw = 0; pitch = 0.01; }
    else if (v === 'top') { yaw = -Math.PI / 2; pitch = 1.53; }
    fitView();
    draw();
  };
});
document.querySelectorAll('[data-exp]').forEach((b) => {
  b.onclick = () => vscode.postMessage({ type: 'export', kind: b.dataset.exp });
});

window.addEventListener('message', (ev) => {
  const msg = ev.data;
  const errEl = document.getElementById('err');
  if (msg.type === 'error') {
    errEl.hidden = false;
    errEl.textContent = msg.message;
    return;
  }
  if (msg.type === 'model') {
    errEl.hidden = true;
    bbox = [msg.report.bbox_mm.min, msg.report.bbox_mm.max];
    uploadLayers(msg.layers);
    if (firstFit) { fitView(); firstFit = false; }
    draw();
    const [sx, sy, sz] = msg.report.size_mm;
    document.getElementById('stats').innerHTML =
      \`<span>\${sx.toFixed(1)} × \${sy.toFixed(1)} × \${sz.toFixed(1)} mm</span>\`
      + \`<span>\${(msg.report.volume_mm3 / 1000).toFixed(1)} cm³</span>\`
      + \`<span>\${msg.report.triangles.toLocaleString('en')} tris</span>\`
      + \`<span class="\${msg.report.watertight ? 'ok' : 'warn'}" title="\${msg.report.watertight ? 'Closed watertight mesh (0 open edges) — check overhangs, wall thickness, and bed contact in your slicer' : 'Mesh has open edges'}">\${msg.report.watertight ? '✓ watertight' : '⚠ ' + msg.report.open_edges + ' open edges'}</span>\`
      + \`<span>\${msg.report.seconds.toFixed(2)}s</span>\`;
  }
});
vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
}
