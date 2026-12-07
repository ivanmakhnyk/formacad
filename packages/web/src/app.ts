// The Forma playground: editor + live 3D preview + parameters + export, all in the browser.

import { CodeEditor, EditorAdapter } from './editor.js';
import { loadMonaco, MonacoCodeEditor } from './monaco.js';
import { ClipAxis, LayerMode, MeasureResult, Viewer, ViewerLayer, ViewName } from './viewer.js';
import type { BuildRequest, BuildResponse, LayerTransfer, WorkerResponse } from './protocol.js';
import type { ParamMeta } from '../../core/src/index.js';
import { download, glbFromMesh, stlFromMesh, threeMfFromMesh } from './exporters.js';
import { decodeProject, encodeProject } from './share.js';
import { escapeHtml } from './highlight.js';
import { BuildRevisionTracker, deriveViewportState } from './revision.js';
import { snippetForAsset, uniqueFilename, validateDroppedAsset, validateDroppedFileMeta } from './assets.js';

interface ExampleInfo { id: string; title: string; description: string; main: string; image?: string }
interface Manifest { examples: ExampleInfo[]; library: string[] }

const DEFAULT_COLOR = '#b8c4d6';
const STORAGE_KEY = 'forma.playground.v1';
const TEXT_EXT = /\.(forma)$/i;
const BUILD_TIMEOUT_MS = 30_000;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

function storageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode or full: ignore */ }
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0.72, 0.77, 0.84];
}

class Playground {
  private editor: EditorAdapter;
  private viewer: Viewer | null = null;
  private worker: Worker | null = null;
  private busy = false;
  private requestId = 0;
  private buildTimer = 0;
  private buildTimeoutTimer = 0;
  private saveTimer = 0;

  /** The user's files (editable .forma files and dropped assets), by relative path. */
  private files = new Map<string, string | Uint8Array>();
  /** Built-in library and asset files from the examples, available to every project. */
  private library = new Map<string, string | Uint8Array>();
  private main = 'main.forma';
  private active = 'main.forma';
  private defines: Record<string, string> = {};
  private paramValues: Record<string, string> = {};
  private paramMeta: Record<string, ParamMeta> = {};
  private paramMetaKey = '';
  private animPlaying = false;
  private animProgress = 0;
  private animLastTs = 0;
  private animRaf = 0;
  private animScrubTimer = 0;
  private manifest: Manifest = { examples: [], library: [] };
  private lastMesh: BuildResponse['mesh'] | null = null;
  private lastLayers: LayerTransfer[] = [];
  private layerModes = new Map<string, LayerMode>();
  private soloLayer: string | null = null;
  private lastOk = false;
  private lastFailed = false;
  private hasRenderedMesh = false;
  private revisions = new BuildRevisionTracker();
  private fitNext = true;
  private embed = new URLSearchParams(location.search).has('embed');

  constructor() {
    if (this.embed) document.body.classList.add('embed');
    const editorHost = $('#editor');
    editorHost.dataset.editor = 'basic';
    this.editor = new CodeEditor(editorHost, {
      onChange: (v) => this.onEdit(v),
      onRun: () => this.build(true),
    });
    if (!this.embed) void this.upgradeToMonaco();
    try {
      this.viewer = new Viewer($('#viewer'));
    } catch (e: any) {
      $('#viewer').insertAdjacentHTML('beforeend', `<div class="viewer-error">3D preview is unavailable: ${escapeHtml(String(e.message ?? e))}</div>`);
    }
    this.bindUi();
  }

  private async upgradeToMonaco(): Promise<void> {
    try {
      const monaco = await loadMonaco();
      const host = $('#editor');
      const hadFocus = host.contains(document.activeElement);
      const currentValue = this.editor.value;
      const upgraded = new MonacoCodeEditor(host, monaco, currentValue, {
        onChange: (v) => this.onEdit(v),
        onRun: () => this.build(true),
      });
      this.editor.dispose?.();
      this.editor = upgraded;
      host.dataset.editor = 'monaco';
      if (this.lastError) this.showError(this.lastError);
      if (hadFocus) this.editor.focus();
    } catch {
      // Offline or CDN blocked — silently keep the zero-dependency CodeEditor
    }
  }

  // ---- startup ------------------------------------------------------------------------------

  async start(): Promise<void> {
    try {
      this.manifest = await (await fetch('examples/manifest.json')).json();
    } catch {
      this.toast('Could not load the examples');
    }
    this.fillExamples();
    const libLoad = this.loadLibrary();
    const params = new URLSearchParams(location.search);
    const hash = location.hash;
    let loaded = false;
    if (hash.startsWith('#p=')) {
      try {
        const p = await decodeProject(hash.slice(3));
        this.setProject(p.files, p.main);
        loaded = true;
      } catch {
        this.toast('This share link is broken — showing an example instead');
      }
    }
    if (!loaded && params.get('std')) loaded = await this.loadStdDemo(params.get('std')!);
    if (!loaded && params.get('robotics')) loaded = await this.loadRoboticsDemo(params.get('robotics')!);
    if (!loaded && params.get('example')) loaded = await this.loadExample(params.get('example')!);
    if (!loaded && !this.embed) {
      const saved = storageGet(STORAGE_KEY);
      if (saved) {
        try {
          const p = JSON.parse(saved);
          this.setProject(p.files, p.main);
          loaded = true;
        } catch { /* ignore a broken autosave */ }
      }
    }
    if (!loaded) await this.loadExample('snowman');
    await libLoad;
    this.build(true);
  }

  private async fetchFile(path: string): Promise<string | Uint8Array> {
    const r = await fetch('examples/' + path);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return TEXT_EXT.test(path) ? r.text() : new Uint8Array(await r.arrayBuffer());
  }

  private async loadLibrary(): Promise<void> {
    await Promise.all(this.manifest.library.map(async (p) => {
      try { this.library.set(p, await this.fetchFile(p)); } catch { /* a missing asset only breaks the model using it */ }
    }));
  }

  private fillExamples(): void {
    const sel = $<HTMLSelectElement>('#example');
    sel.innerHTML = '<option value="">Examples…</option>'
      + this.manifest.examples.map((e) => `<option value="${e.id}">${escapeHtml(e.title)}</option>`).join('');
  }

  async loadExample(id: string): Promise<boolean> {
    const ex = this.manifest.examples.find((e) => e.id === id);
    if (!ex) return false;
    try {
      const text = await this.fetchFile(ex.main);
      this.setProject({ [ex.main]: text as string }, ex.main);
      this.fitNext = true;
      $<HTMLSelectElement>('#example').value = '';
      return true;
    } catch {
      this.toast(`Could not load the example "${ex.title}"`);
      return false;
    }
  }

  async loadStdDemo(id: string): Promise<boolean> {
    try {
      const r = await fetch(`std/demos/${encodeURIComponent(id)}.forma`);
      if (!r.ok) throw new Error(`${id}: ${r.status}`);
      const text = await r.text();
      const name = `${id}_demo.forma`;
      this.setProject({ [name]: text }, name);
      this.fitNext = true;
      $<HTMLSelectElement>('#example').value = '';
      return true;
    } catch {
      this.toast(`Could not load the library demo "${id}"`);
      return false;
    }
  }

  async loadRoboticsDemo(id: string): Promise<boolean> {
    try {
      const idxRes = await fetch('libraries/robotics/files.json');
      if (idxRes.ok) {
        const paths: string[] = await idxRes.json();
        await Promise.all(paths.map(async (p) => {
          if (this.library.has(p)) return;
          const r = await fetch(p);
          if (r.ok) this.library.set(p, await r.text());
        }));
      }
      const r = await fetch(`libraries/robotics/demos/${encodeURIComponent(id)}.forma`);
      if (!r.ok) throw new Error(`${id}: ${r.status}`);
      const text = await r.text();
      const name = `${id}.forma`;
      this.setProject({ [name]: text }, name);
      this.fitNext = true;
      $<HTMLSelectElement>('#example').value = '';
      return true;
    } catch {
      this.toast(`Could not load the robotics demo "${id}"`);
      return false;
    }
  }

  private setProject(files: Record<string, string | Uint8Array>, main: string): void {
    this.stopAnimation();
    this.animProgress = 0;
    this.files = new Map(Object.entries(files));
    if (!this.files.has(main)) this.files.set(main, '');
    this.main = main;
    this.active = main;
    this.defines = {};
    this.paramValues = {};
    this.revisions.bumpSource();
    this.revisions.bumpParams();
    this.markStale();
    this.editor.value = this.files.get(main) as string;
    this.renderTabs();
    this.renderFiles();
    this.fitNext = true;
  }

  private markStale(failed = false): void {
    this.lastFailed = failed;
    $('#stats').classList.add('stale');
    this.updateExportState();
  }

  private isExportReady(): boolean {
    return this.lastOk && this.lastMesh !== null && this.revisions.isCurrent();
  }

  private updateExportState(): void {
    const ready = this.isExportReady();
    const state = deriveViewportState({ busy: this.busy, isCurrent: ready, lastFailed: this.lastFailed });
    const viewerEl = $('#viewer');
    if (viewerEl) viewerEl.dataset.state = state;
    const badge = $('#view-status');
    if (badge) {
      badge.dataset.state = state;
      if (state === 'ready') {
        badge.textContent = 'Up to date';
        badge.title = 'Model compiled successfully — export enabled';
      } else if (state === 'building') {
        badge.textContent = 'Building…';
        badge.title = 'Compiling current revision — geometry export disabled';
      } else if (state === 'failed') {
        badge.textContent = this.hasRenderedMesh ? 'Build failed · last model' : 'Build failed';
        badge.title = this.hasRenderedMesh
          ? 'Build failed — showing last successful model; geometry export disabled'
          : 'Build failed — geometry export disabled';
      } else {
        badge.textContent = 'Out of date';
        badge.title = 'Source changed — press Run to rebuild; geometry export disabled';
      }
    }
    const cancelBtn = $('#cancel-build');
    if (cancelBtn) cancelBtn.hidden = !this.busy;
    const hint = ready ? '' : this.busy
      ? 'Wait for the current build to finish'
      : this.lastFailed
        ? 'Fix the error first'
        : 'Press Run to rebuild before exporting';
    document.querySelectorAll<HTMLButtonElement>('[data-export="stl"], [data-export="3mf"], [data-export="svg"], [data-export="dxf"]').forEach((btn) => {
      btn.classList.toggle('stale', !ready);
      btn.setAttribute('aria-disabled', String(!ready));
      btn.title = hint;
    });
  }

  private clearNavParams(): void {
    if (this.embed) return;
    const params = new URLSearchParams(location.search);
    const hadNav = params.has('example') || params.has('std') || params.has('robotics') || Boolean(location.hash);
    if (!hadNav) return;
    params.delete('example');
    params.delete('std');
    params.delete('robotics');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
  }

  private projectAssetBytes(excludeName?: string): number {
    let total = 0;
    for (const [k, v] of this.files) {
      if (k === excludeName) continue;
      total += typeof v === 'string' ? new TextEncoder().encode(v).byteLength : v.byteLength;
    }
    return total;
  }

  private resolveFileConflict(name: string): Promise<string | null> {
    if (!this.files.has(name)) return Promise.resolve(name);
    const dlg = $<HTMLDialogElement>('#conflict-dialog');
    if (!dlg || typeof dlg.showModal !== 'function') {
      return Promise.resolve(confirm(`"${name}" already exists. Replace it?`) ? name : null);
    }
    const alt = uniqueFilename(name, this.files.keys());
    $('#conflict-message').textContent = `"${name}" already exists in this project. Replace it, or keep both as "${alt}"?`;
    return new Promise((resolve) => {
      const onClose = () => {
        dlg.removeEventListener('close', onClose);
        if (dlg.returnValue === 'replace') resolve(name);
        else if (dlg.returnValue === 'keep') resolve(alt);
        else resolve(null);
      };
      dlg.addEventListener('close', onClose);
      dlg.showModal();
    });
  }

  // ---- editing --------------------------------------------------------------------------------

  private onEdit(v: string): void {
    this.stopAnimation();
    this.files.set(this.active, v);
    this.revisions.bumpSource();
    this.markStale();
    this.clearNavParams();
    if ($<HTMLInputElement>('#auto').checked) {
      clearTimeout(this.buildTimer);
      this.buildTimer = window.setTimeout(() => this.build(), 450);
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.autosave(), 800);
  }

  private autosave(): void {
    if (this.embed) return;
    const text: Record<string, string> = {};
    for (const [k, v] of this.files) if (typeof v === 'string') text[k] = v;
    storageSet(STORAGE_KEY, JSON.stringify({ main: this.main, files: text }));
  }

  private switchTab(path: string): void {
    if (!this.files.has(path) || typeof this.files.get(path) !== 'string') return;
    this.active = path;
    this.editor.value = this.files.get(path) as string;
    this.renderTabs();
    this.showError(this.lastError);
  }

  private renderTabs(): void {
    const tabs = [...this.files.keys()].filter((p) => TEXT_EXT.test(p));
    $('#tabs').innerHTML = tabs.map((p) =>
      `<button class="tab${p === this.active ? ' active' : ''}" data-path="${escapeHtml(p)}" title="${p === this.main ? 'main file' : ''}">`
      + `${escapeHtml(p)}${p === this.main ? '' : ' <span class="tab-x" data-close="' + escapeHtml(p) + '" title="Remove file">×</span>'}</button>`).join('')
      + '<button class="tab tab-add" id="add-file" title="New .forma file">+</button>';
  }

  private renderFiles(): void {
    const own = [...this.files.keys()].filter((p) => !TEXT_EXT.test(p));
    const rows = own.map((p) => {
      const snip = snippetForAsset(p);
      return `<li><code>${escapeHtml(p)}</code>`
        + (snip ? ` <button class="link" data-insert="${escapeHtml(p)}">${escapeHtml(snip.label)}</button>` : '')
        + ` <button class="link danger" data-remove="${escapeHtml(p)}">remove</button></li>`;
    });
    const lib = this.manifest.library.map((p) => {
      const snip = p.endsWith('.forma') ? null : snippetForAsset(p);
      return `<li class="builtin"><code>${escapeHtml(p)}</code>`
        + (p.endsWith('.forma') ? ` <button class="link" data-insert-lib="${escapeHtml(p)}">insert import</button>`
          : snip ? ` <button class="link" data-insert="${escapeHtml(p)}">${escapeHtml(snip.label)}</button>` : '') + '</li>';
    });
    $('#files').innerHTML = `<ul class="file-list">${rows.join('') || '<li class="muted">No files yet. Drop .forma, STL, OBJ, 3MF, SVG, TTF, PNG, DAT or CSV files anywhere on the page.</li>'}</ul>`
      + `<div class="muted small">Built-in files, available to every project:</div><ul class="file-list">${lib.join('')}</ul>`;
  }

  private addFile(name: string, data: string | Uint8Array): void {
    this.files.set(name, data);
    this.revisions.bumpSource();
    this.markStale();
    this.clearNavParams();
    if (typeof data === 'string') {
      this.renderTabs();
      this.switchTab(name);
    }
    this.renderFiles();
    this.autosave();
    this.build();
  }

  // ---- building -------------------------------------------------------------------------------

  private lastError: { line: number | null; column: number | null; file: string | null; message: string } | null = null;

  build(fit = false): void {
    if (fit) this.fitNext = true;
    clearTimeout(this.buildTimer);
    if (this.busy && this.worker) { // cancel the running build: a newer version of the code is waiting
      this.worker.terminate();
      this.worker = null;
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if ('export2d' in e.data) {
          const { export2d, revision, bytes, error } = e.data;
          if (error || !bytes) this.toast('2D export failed: ' + (error || 'unknown error'));
          else if (!this.isExportReady() || revision !== this.revisions.current()) {
            this.toast('Model changed during export — press Run to rebuild before exporting');
          } else download(
            this.baseName() + '.' + export2d,
            bytes,
            export2d === 'svg' ? 'image/svg+xml' : export2d === 'pdf' ? 'application/pdf' : 'application/dxf',
          );
          return;
        }
        this.onResult(e.data);
      };
      this.worker.onerror = (e) => {
        clearTimeout(this.buildTimeoutTimer);
        this.busy = false;
        this.lastOk = false;
        this.lastMesh = null;
        this.revisions.invalidateCompiled();
        this.markStale(true);
        this.showConsole([{ kind: 'error', text: 'The engine failed to start: ' + (e.message || 'unknown error') }]);
      };
    }
    const files: Record<string, string | Uint8Array> = {};
    for (const [k, v] of this.library) files[k] = v;
    for (const [k, v] of this.files) files[k] = v;
    const mainSrc = String(this.files.get(this.main) ?? '');
    for (const name of Object.keys(this.defines)) {
      if (!new RegExp(`\\bparam\\s+${name}\\b`).test(mainSrc)) delete this.defines[name];
    }
    const quality = $<HTMLSelectElement>('#quality').value as BuildRequest['quality'];
    this.revisions.setQuality(quality);
    const revision = this.revisions.current();
    this.lastOk = false;
    this.lastMesh = null;
    this.revisions.invalidateCompiled();
    const req: BuildRequest = {
      id: ++this.requestId, revision, files, main: this.main, defines: { ...this.defines },
      quality,
    };
    this.busy = true;
    this.markStale(false);
    clearTimeout(this.buildTimeoutTimer);
    this.buildTimeoutTimer = window.setTimeout(() => this.cancelBuild('timeout'), BUILD_TIMEOUT_MS);
    this.worker.postMessage(req);
  }

  private cancelBuild(reason: 'user' | 'timeout' = 'user'): void {
    if (!this.busy) return;
    clearTimeout(this.buildTimeoutTimer);
    this.requestId++;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null; // recreated cleanly on next build()
    }
    this.busy = false;
    this.lastOk = false;
    this.lastMesh = null;
    this.revisions.invalidateCompiled();
    if (reason === 'timeout') {
      this.markStale(true);
      this.toast(`Build timed out after ${BUILD_TIMEOUT_MS / 1000}s — simplify the model or switch to Draft quality`);
    } else {
      this.markStale(false);
      this.toast('Build cancelled');
    }
  }

  private onResult(res: BuildResponse): void {
    if (res.id !== this.requestId) return;
    clearTimeout(this.buildTimeoutTimer);
    this.busy = false;
    const r = res.report;
    if (res.crash) {
      this.lastOk = false;
      this.lastMesh = null;
      this.revisions.invalidateCompiled();
      this.markStale(true);
      this.showError(null);
      this.showConsole([{ kind: 'error', text: 'Internal engine error — please report it with your code:\n' + res.crash }]);
      return;
    }
    if (!r.ok) {
      this.lastOk = false;
      this.lastMesh = null;
      this.revisions.invalidateCompiled();
      this.lastError = r.error ?? null;
      this.showError(this.lastError);
      this.showConsole([]);
      this.markStale(true);
      return;
    }
    this.lastOk = true;
    this.lastFailed = false;
    this.lastError = null;
    this.showError(null);
    this.lastMesh = res.mesh!;
    this.lastLayers = res.layers ?? [];
    this.revisions.markCompiled(res.revision);
    if (this.viewer && res.mesh) {
      this.hasRenderedMesh = true;
      const m = res.mesh;
      const toColors = (posLen: number, triColors: string[], fallback: string) => {
        const colors = new Float32Array(posLen);
        const cache = new Map<string, [number, number, number]>();
        triColors.forEach((c, t) => {
          let rgb = cache.get(c);
          if (!rgb) { rgb = hexToRgb(c || fallback); cache.set(c, rgb); }
          for (let k = 0; k < 3; k++) colors.set(rgb, t * 9 + k * 3);
        });
        return colors;
      };
      if (this.lastLayers.length) {
        const vLayers: ViewerLayer[] = this.lastLayers.map((l) => {
          const mode: LayerMode = this.layerModes.get(l.name) ?? (l.visible ? 'normal' : 'hidden');
          this.layerModes.set(l.name, mode);
          return {
            name: l.name,
            positions: l.positions,
            normals: l.normals,
            colors: toColors(l.positions.length, l.triangleColors, l.color || DEFAULT_COLOR),
            opacity: l.opacity,
            mode,
            overlay: l.overlay,
          };
        });
        this.viewer.setLayers(vLayers, m.bbox, this.fitNext);
      } else {
        this.viewer.setMesh({
          positions: m.positions, normals: m.normals,
          colors: toColors(m.positions.length, m.triangleColors, DEFAULT_COLOR), bbox: m.bbox,
        }, this.fitNext);
      }
      this.fitNext = false;
    }
    this.renderLayers(this.lastLayers);
    const [sx, sy, sz] = r.size_mm!;
    $('#stats').classList.toggle('stale', !this.isExportReady());
    this.updateExportState();
    $('#stats').innerHTML = `<span title="width × depth × height">${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm</span>`
      + `<span>${(r.volume_mm3! / 1000).toFixed(1)} cm³</span><span>${r.triangles!.toLocaleString('en')} triangles</span>`
      + `<span class="${r.watertight ? 'ok' : 'warn'}" title="${r.watertight ? 'Closed watertight mesh (0 open edges) — check overhangs, wall thickness, and bed contact in your slicer' : 'Mesh has open edges'}">${r.watertight ? '✓ watertight' : `⚠ ${r.open_edges} open edges`}</span>`
      + `<span class="muted">${r.seconds!.toFixed(2)} s</span>`;
    this.renderParams(r.params ?? {}, (r as any).param_meta ?? {});
    this.showConsole((r.log ?? []).map((e) => ({ kind: e.kind ?? 'print', text: `line ${e.line}: ${e.text}`, line: e.line })));
  }

  private showError(err: typeof this.lastError): void {
    const bar = $('#status-error');
    if (!err) {
      bar.hidden = true;
      this.editor.setError(null);
      return;
    }
    const file = err.file ?? this.main;
    const here = file === this.active;
    if (here && err.line) this.editor.setError({ line: err.line, col: err.column ?? 1, message: err.message });
    else this.editor.setError(null);
    const where = err.line ? `${file !== this.active ? file + ' ' : ''}line ${err.line}:${err.column}` : '';
    bar.innerHTML = `<button class="link err-jump">${escapeHtml(where)}</button> ${escapeHtml(err.message)}`;
    bar.hidden = false;
    (bar.querySelector('.err-jump') as HTMLElement).onclick = () => {
      if (!err.line) return;
      if (file !== this.active && this.files.has(file)) this.switchTab(file);
      this.editor.goTo(err.line, err.column ?? 1);
    };
  }

  private showConsole(lines: { kind: string; text: string; line?: number }[]): void {
    const box = $('#console');
    box.hidden = !lines.length;
    box.innerHTML = lines.map((l) => `<div class="log-${l.kind}">${escapeHtml(l.text)}</div>`).join('');
  }

  // ---- parameters --------------------------------------------------------------------------

  private renderLayers(layers: LayerTransfer[]): void {
    const panel = $<HTMLDetailsElement>('#layers-panel');
    const host = $('#layers');
    const show = layers.length > 1 || (layers.length === 1 && layers[0].name !== 'default');
    panel.hidden = !show;
    if (!show) return;
    host.innerHTML = layers.map((l) => {
      const mode = this.layerModes.get(l.name) ?? (l.visible ? 'normal' : 'hidden');
      const dotColor = l.color || DEFAULT_COLOR;
      const tag = l.overlay ? 'debug' : !l.export ? 'ref' : '';
      const soloOn = this.soloLayer === l.name;
      return `<div class="layer-row" data-layer="${escapeHtml(l.name)}">`
        + `<span class="layer-dot" style="background:${escapeHtml(dotColor)}"></span>`
        + `<span class="layer-name">${escapeHtml(l.name)}</span>`
        + (tag ? `<span class="layer-tag">${tag}</span>` : '')
        + `<span class="layer-btns">`
        + `<button data-lmode="normal"${mode === 'normal' && !soloOn ? ' class="on"' : ''} title="Show">Show</button>`
        + `<button data-lmode="ghost"${mode === 'ghost' ? ' class="on"' : ''} title="Translucent">Ghost</button>`
        + `<button data-lmode="hidden"${mode === 'hidden' ? ' class="on"' : ''} title="Hide">Hide</button>`
        + `<button data-lsolo="1"${soloOn ? ' class="on"' : ''} title="Show only this layer">Solo</button>`
        + `</span></div>`;
    }).join('');
    host.querySelectorAll<HTMLButtonElement>('[data-lmode]').forEach((btn) => {
      btn.onclick = () => {
        const name = btn.closest<HTMLElement>('[data-layer]')!.dataset.layer!;
        const mode = btn.dataset.lmode as LayerMode;
        this.soloLayer = null;
        this.layerModes.set(name, mode);
        this.viewer?.setSoloLayer(null);
        this.viewer?.setLayerMode(name, mode);
        this.renderLayers(this.lastLayers);
      };
    });
    host.querySelectorAll<HTMLButtonElement>('[data-lsolo]').forEach((btn) => {
      btn.onclick = () => {
        const name = btn.closest<HTMLElement>('[data-layer]')!.dataset.layer!;
        this.soloLayer = this.soloLayer === name ? null : name;
        this.viewer?.setSoloLayer(this.soloLayer);
        this.renderLayers(this.lastLayers);
      };
    });
  }

  private renderParams(params: Record<string, string>, meta: Record<string, ParamMeta> = {}): void {
    const names = Object.keys(params);
    const panel = $('#params-panel');
    panel.hidden = !names.length;
    const box = $('#params');
    const metaKey = JSON.stringify(meta);
    const sameSet = names.join('|') === Object.keys(this.paramValues).join('|') && metaKey === this.paramMetaKey && box.childElementCount;
    this.paramValues = { ...params };
    this.paramMeta = meta;
    this.paramMetaKey = metaKey;
    this.syncAnimBar();
    if (sameSet) {
      for (const n of names) { // keep the controls (and focus/dragging); refresh labels and unfocused input values
        const out = box.querySelector(`[data-out="${n}"]`);
        if (out) out.textContent = params[n];
        const ctrl = box.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-param="${n}"]`);
        if (ctrl && document.activeElement !== ctrl) {
          if (ctrl instanceof HTMLInputElement && ctrl.dataset.kind === 'bool') {
            ctrl.checked = params[n] === 'true';
          } else if (ctrl instanceof HTMLInputElement && ctrl.type === 'range') {
            const m = /^(-?\d+(?:\.\d+)?)/.exec(params[n]);
            if (m) ctrl.value = m[1];
          } else {
            ctrl.value = params[n];
          }
        }
      }
      return;
    }
    box.innerHTML = names.map((n) => this.paramControl(n, params[n], meta[n])).join('')
      + '<button class="link" id="params-reset">Reset to the values in the code</button>';
  }

  private paramControl(name: string, value: string, meta?: ParamMeta): string {
    const id = `param-${name}`;
    const isStr = meta?.type === 'string';
    if (meta?.options && meta.options.length) {
      const opts = meta.options.map((o) => `<option value="${escapeHtml(o)}"${o === value ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('');
      return `<label class="param" for="${id}"><span>${escapeHtml(name)}</span>`
        + `<select id="${id}" data-param="${name}" data-kind="${isStr ? 'str-select' : 'select'}">${opts}</select>`
        + `<output data-out="${name}">${escapeHtml(value)}</output></label>`;
    }
    if (isStr) {
      return `<label class="param" for="${id}"><span>${escapeHtml(name)}</span>`
        + `<input type="text" id="${id}" data-param="${name}" data-kind="str" value="${escapeHtml(value)}">`
        + `<output data-out="${name}">${escapeHtml(value)}</output></label>`;
    }
    const m = /^(-?\d+(?:\.\d+)?)(mm|deg|mm²|mm³)?$/.exec(value);
    if (value === 'true' || value === 'false') {
      return `<label class="param"><span>${escapeHtml(name)}</span><input type="checkbox" data-param="${name}" data-kind="bool" ${value === 'true' ? 'checked' : ''}><output data-out="${name}">${value}</output></label>`;
    }
    if (!m) {
      return `<label class="param"><span>${escapeHtml(name)}</span><input type="text" data-param="${name}" data-kind="expr" value="${escapeHtml(value)}"><output data-out="${name}">${escapeHtml(value)}</output></label>`;
    }
    const v = parseFloat(m[1]);
    const unit = m[2] === 'mm²' || m[2] === 'mm³' ? '' : (m[2] ?? '');
    const isInt = !m[2] && Number.isInteger(v);
    const parseNum = (s?: string) => (s ? parseFloat(s) : NaN);
    const metaMin = parseNum(meta?.min);
    const metaMax = parseNum(meta?.max);
    const metaStep = parseNum(meta?.step);
    const max = Number.isFinite(metaMax) ? metaMax : (unit === 'deg' ? Math.max(360, v) : Math.max(Math.abs(v) * 3, v + 10, 1));
    const min = Number.isFinite(metaMin) ? metaMin : (v < 0 ? -max : 0);
    const step = Number.isFinite(metaStep) ? metaStep : (isInt ? 1 : Math.abs(v) >= 20 ? 1 : 0.1);
    return `<label class="param" for="${id}"><span>${escapeHtml(name)}</span>`
      + `<input type="range" id="${id}" data-param="${name}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${v}">`
      + `<output data-out="${name}">${escapeHtml(value)}</output></label>`;
  }

  // ---- animation ---------------------------------------------------------------------------

  private animatedEntries(): [string, ParamMeta][] {
    return Object.entries(this.paramMeta).filter(([, m]) => Boolean(m.animate && m.min !== undefined && m.max !== undefined));
  }

  private syncAnimBar(): void {
    const bar = document.querySelector<HTMLElement>('#anim-bar');
    if (!bar) return;
    const hasAnim = this.animatedEntries().length > 0;
    bar.hidden = !hasAnim;
    if (!hasAnim && this.animPlaying) this.stopAnimation();
    const scrub = document.querySelector<HTMLInputElement>('#anim-scrub');
    const readout = document.querySelector<HTMLElement>('#anim-readout');
    const playBtn = document.querySelector<HTMLButtonElement>('#anim-play');
    if (scrub && document.activeElement !== scrub) scrub.value = this.animProgress.toFixed(3);
    if (readout) readout.textContent = `${Math.round(this.animProgress * 100)}%`;
    if (playBtn) playBtn.textContent = this.animPlaying ? '⏸ Pause' : '▶ Play';
  }

  private sampleAnimDefines(u: number): Record<string, string> {
    const out: Record<string, string> = {};
    const clamped = Math.max(0, Math.min(1, u));
    for (const [name, meta] of this.animatedEntries()) {
      const a = meta.animate!;
      const loM = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(meta.min!.trim());
      const hiM = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(meta.max!.trim());
      if (!loM || !hiM) continue;
      const shaped = a.loop === 'bounce'
        ? (clamped <= 0.5 ? clamped * 2 : (1 - clamped) * 2)
        : clamped;
      let eased = shaped;
      if (a.ease === 'in') eased = shaped * shaped;
      else if (a.ease === 'out') eased = 1 - (1 - shaped) * (1 - shaped);
      else if (a.ease === 'inOut') eased = shaped < 0.5 ? 2 * shaped * shaped : 1 - 2 * (1 - shaped) * (1 - shaped);
      const v = parseFloat(loM[1]) + (parseFloat(hiM[1]) - parseFloat(loM[1])) * eased;
      const rounded = Number(v.toFixed(4));
      out[name] = `${Object.is(rounded, -0) ? 0 : rounded}${loM[2]}`;
    }
    return out;
  }

  private applyAnimProgress(u: number, immediate = true): void {
    this.animProgress = Math.max(0, Math.min(1, u));
    const sampled = this.sampleAnimDefines(this.animProgress);
    for (const [k, v] of Object.entries(sampled)) this.defines[k] = v;
    this.revisions.bumpParams();
    this.syncAnimBar();
    if (immediate) {
      this.build();
    } else {
      clearTimeout(this.animScrubTimer);
      this.animScrubTimer = window.setTimeout(() => this.build(), 40);
    }
  }

  private toggleAnimation(): void {
    if (!this.animatedEntries().length) return;
    if (this.animPlaying) {
      this.stopAnimation();
      return;
    }
    if (this.animProgress >= 1) this.animProgress = 0;
    this.animPlaying = true;
    this.animLastTs = performance.now();
    this.syncAnimBar();
    this.animRaf = requestAnimationFrame((ts) => this.animTick(ts));
  }

  private stopAnimation(): void {
    this.animPlaying = false;
    if (this.animRaf) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = 0;
    }
    this.syncAnimBar();
  }

  private animTick(ts: number): void {
    if (!this.animPlaying) return;
    const entries = this.animatedEntries();
    if (!entries.length) { this.stopAnimation(); return; }
    const dt = Math.min(0.25, Math.max(0, (ts - this.animLastTs) / 1000));
    this.animLastTs = ts;
    const duration = Math.max(...entries.map(([, m]) => m.animate!.duration));
    const allOnce = entries.every(([, m]) => m.animate!.loop === 'once');
    let next = this.animProgress + (dt / Math.max(0.1, duration));
    if (allOnce && next >= 1) {
      this.animProgress = 1;
      this.stopAnimation();
      this.applyAnimProgress(1, true);
      return;
    }
    this.animProgress = next % 1;
    this.syncAnimBar();
    if (!this.busy) {
      const sampled = this.sampleAnimDefines(this.animProgress);
      for (const [k, v] of Object.entries(sampled)) this.defines[k] = v;
      this.revisions.bumpParams();
      this.build();
    }
    this.animRaf = requestAnimationFrame((t) => this.animTick(t));
  }

  // ---- export and sharing ------------------------------------------------------------------

  private baseName(): string {
    return this.main.replace(/\.forma$/, '').split('/').pop() || 'model';
  }

  private exportAs(kind: string): void {
    if (kind === 'forma') {
      download(this.active, String(this.files.get(this.active) ?? ''), 'text/plain');
      return;
    }
    if (kind === 'png') {
      if (!this.viewer) return;
      const url = this.viewer.screenshot();
      const a = document.createElement('a');
      a.href = url;
      a.download = this.baseName() + '.png';
      a.click();
      if (!this.isExportReady()) {
        this.toast('Saved viewport screenshot (note: model is not up to date)');
      }
      return;
    }
    if (!this.isExportReady()) {
      if (this.busy) {
        this.toast('Model is still building — wait for it to finish before exporting');
      } else if (this.lastError && !this.lastOk) {
        this.toast('Fix the error first — there is no model to export');
      } else {
        this.toast('Model has unbuilt changes — press Run to rebuild before exporting');
      }
      return;
    }
    const m = this.lastMesh!;
    if (kind === 'stl') download(this.baseName() + '.stl', stlFromMesh(m.positions, m.normals), 'model/stl');
    if (kind === '3mf') download(this.baseName() + '.3mf', threeMfFromMesh(m.positions, m.triangleColors, this.baseName(), DEFAULT_COLOR), 'model/3mf');
    if (kind === 'glb') download(this.baseName() + '.glb', glbFromMesh(m.positions, m.normals, m.triangleColors, this.baseName(), DEFAULT_COLOR), 'model/gltf-binary');
    if (kind === 'svg' || kind === 'dxf' || kind === 'pdf') this.worker?.postMessage({ export2d: kind, revision: this.revisions.compiled()! });
  }

  private async share(): Promise<void> {
    const text: Record<string, string> = {};
    let skipped = 0;
    for (const [k, v] of this.files) {
      if (typeof v === 'string') text[k] = v;
      else skipped++;
    }
    const code = await encodeProject({ main: this.main, files: text });
    const url = `${location.origin}${location.pathname}#p=${code}`;
    history.replaceState(null, '', `${location.pathname}#p=${code}`);
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch { /* clipboard blocked */ }
    this.toast((copied ? 'Link copied to the clipboard.' : 'The link is in the address bar.')
      + (skipped ? ` ${skipped} dropped file(s) are not included in links.` : ''));
  }

  private toast(text: string): void {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout((t as any)._timer);
    (t as any)._timer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  // ---- UI wiring --------------------------------------------------------------------------------

  private bindUi(): void {
    this.revisions.setQuality($<HTMLSelectElement>('#quality').value);
    this.updateExportState();
    $('#run').onclick = () => this.build(false);
    $('#cancel-build').onclick = () => this.cancelBuild('user');
    $('#auto').onchange = () => { if ($<HTMLInputElement>('#auto').checked) this.build(); };
    $('#quality').onchange = () => {
      this.revisions.setQuality($<HTMLSelectElement>('#quality').value);
      this.markStale();
      this.build();
    };
    $('#example').onchange = async () => {
      const id = $<HTMLSelectElement>('#example').value;
      if (id && await this.loadExample(id)) {
        history.replaceState(null, '', `${location.pathname}?example=${id}`);
        this.build(true);
      }
    };
    $('#share').onclick = () => this.share();
    document.querySelectorAll<HTMLElement>('[data-export]').forEach((btn) => {
      btn.onclick = () => {
        btn.closest('details')?.removeAttribute('open');
        this.exportAs(btn.dataset.export!);
      };
    });
    document.addEventListener('click', (e) => { // close open menus when clicking elsewhere
      document.querySelectorAll('details.menu[open]').forEach((d) => { if (!d.contains(e.target as Node)) d.removeAttribute('open'); });
    });
    document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.view!;
        if (!this.viewer) return;
        if (v === 'fit') this.viewer.fit();
        else if (v === 'grid') { this.viewer.showGrid = !this.viewer.showGrid; this.viewer.redraw(); b.classList.toggle('off', !this.viewer.showGrid); }
        else this.viewer.view(v as ViewName);
      };
    });
    $('#tabs').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const close = t.closest<HTMLElement>('[data-close]');
      if (close) {
        e.stopPropagation();
        const p = close.dataset.close!;
        if (confirmRemove(p)) {
          this.files.delete(p);
          this.revisions.bumpSource();
          this.markStale();
          if (this.active === p) this.switchTab(this.main);
          this.renderTabs();
          this.autosave();
          this.build();
        }
        return;
      }
      if (t.closest('#add-file')) {
        const name = prompt('Name of the new file (for example parts.forma):', 'parts.forma');
        if (!name) return;
        const clean = name.trim().replace(/\\/g, '/').replace(/^\/+/, '');
        const path = clean.endsWith('.forma') ? clean : clean + '.forma';
        if (this.files.has(path)) { this.switchTab(path); return; }
        this.addFile(path, `// ${path}\n// Use it from ${this.main} with:  import "${path}" as ${path.replace(/\.forma$/, '').split('/').pop()!.replace(/\W/g, '_')}\n\n`);
        return;
      }
      const tab = t.closest<HTMLElement>('[data-path]');
      if (tab) this.switchTab(tab.dataset.path!);
    });
    $('#params').addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement;
      const name = inp.dataset.param;
      if (!name) return;
      let defineVal: string;
      let displayVal: string;
      if (inp.dataset.kind === 'bool') {
        defineVal = displayVal = inp.checked ? 'true' : 'false';
      } else if (inp.dataset.kind === 'str' || inp.dataset.kind === 'str-select') {
        displayVal = inp.value;
        defineVal = JSON.stringify(inp.value);
      } else if (inp.dataset.kind === 'expr' || inp.dataset.kind === 'select') {
        defineVal = displayVal = inp.value;
      } else {
        defineVal = displayVal = inp.value + (inp.dataset.unit ?? '');
      }
      this.defines[name] = defineVal;
      this.revisions.bumpParams();
      this.markStale();
      const out = $('#params').querySelector(`[data-out="${name}"]`);
      if (out) out.textContent = displayVal;
      clearTimeout(this.buildTimer);
      this.buildTimer = window.setTimeout(() => this.build(), 120);
    });
    $('#params').addEventListener('click', (e) => {
      if ((e.target as HTMLElement).id === 'params-reset') {
        this.stopAnimation();
        this.animProgress = 0;
        this.defines = {};
        this.paramValues = {};
        this.revisions.bumpParams();
        this.markStale();
        this.syncAnimBar();
        this.build();
      }
    });
    const animPlay = document.querySelector<HTMLButtonElement>('#anim-play');
    if (animPlay) animPlay.onclick = () => this.toggleAnimation();
    const animScrub = document.querySelector<HTMLInputElement>('#anim-scrub');
    if (animScrub) {
      animScrub.oninput = () => {
        if (this.animPlaying) this.stopAnimation();
        this.applyAnimProgress(parseFloat(animScrub.value), false);
      };
    }
    const animReset = document.querySelector<HTMLButtonElement>('#anim-reset');
    if (animReset) {
      animReset.onclick = () => {
        this.stopAnimation();
        this.animProgress = 0;
        for (const [name] of this.animatedEntries()) delete this.defines[name];
        this.revisions.bumpParams();
        this.markStale();
        this.syncAnimBar();
        this.build();
      };
    }
    // Section plane (WebGL shader clip) & click-to-measure ruler
    let sectionOn = false;
    let clipAxis: ClipAxis = 'z';
    let clipFrac = 0.5;
    let clipFlip = false;
    const syncClip = () => {
      const bar = document.querySelector<HTMLElement>('#section-bar');
      const btn = document.querySelector<HTMLButtonElement>('#toggle-section');
      const readout = document.querySelector<HTMLElement>('#clip-readout');
      if (bar) bar.hidden = !sectionOn;
      if (btn) btn.classList.toggle('on', sectionOn);
      const coord = this.viewer?.setClipPlane(sectionOn ? clipAxis : 'off', clipFrac, clipFlip) ?? null;
      if (readout) readout.textContent = coord === null ? '—' : `${coord.toFixed(1)} mm`;
      document.querySelectorAll<HTMLButtonElement>('[data-clip-axis]').forEach((b) => {
        b.classList.toggle('on', b.dataset.clipAxis === clipAxis);
      });
      const flipBtn = document.querySelector<HTMLButtonElement>('#clip-flip');
      if (flipBtn) flipBtn.classList.toggle('on', clipFlip);
    };
    const secBtn = document.querySelector<HTMLButtonElement>('#toggle-section');
    if (secBtn) secBtn.onclick = () => { sectionOn = !sectionOn; syncClip(); };
    document.querySelectorAll<HTMLButtonElement>('[data-clip-axis]').forEach((b) => {
      b.onclick = () => { clipAxis = b.dataset.clipAxis as ClipAxis; syncClip(); };
    });
    const clipSlider = document.querySelector<HTMLInputElement>('#clip-slider');
    if (clipSlider) clipSlider.oninput = () => { clipFrac = parseFloat(clipSlider.value); syncClip(); };
    const clipFlipBtn = document.querySelector<HTMLButtonElement>('#clip-flip');
    if (clipFlipBtn) clipFlipBtn.onclick = () => { clipFlip = !clipFlip; syncClip(); };

    let measureOn = false;
    const onMeasure = (res: MeasureResult | null) => {
      const readout = document.querySelector<HTMLElement>('#measure-readout');
      if (!readout) return;
      if (!res) {
        readout.textContent = 'Click two points on the model to measure';
      } else if (res.dist === undefined) {
        const [x, y, z] = res.p1;
        readout.textContent = `Start (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}) mm${res.snapped ? ' [vertex]' : ''} — click second point`;
      } else {
        readout.textContent = `${res.dist.toFixed(2)} mm  (Δx ${res.dx!.toFixed(2)} · Δy ${res.dy!.toFixed(2)} · Δz ${res.dz!.toFixed(2)})${res.snapped ? ' [vertex]' : ''}`;
      }
    };
    const measBtn = document.querySelector<HTMLButtonElement>('#toggle-measure');
    if (measBtn) {
      measBtn.onclick = () => {
        measureOn = !measureOn;
        measBtn.classList.toggle('on', measureOn);
        const bar = document.querySelector<HTMLElement>('#measure-bar');
        if (bar) bar.hidden = !measureOn;
        this.viewer?.setMeasureMode(measureOn, onMeasure);
      };
    }
    const measClear = document.querySelector<HTMLButtonElement>('#measure-clear');
    if (measClear) measClear.onclick = () => this.viewer?.clearMeasure();
    $('#files').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.remove) {
        this.files.delete(t.dataset.remove);
        this.revisions.bumpSource();
        this.markStale();
        this.renderFiles();
        this.build();
      } else if (t.dataset.insert) {
        const snip = snippetForAsset(t.dataset.insert);
        if (snip) this.editor.insertAtCursor(snip.code);
      } else if (t.dataset.insertLib) {
        const lib = t.dataset.insertLib;
        const alias = lib.replace(/\.forma$/, '').split('/').pop()!.replace(/\W/g, '_');
        this.switchTab(this.main);
        this.editor.value = `import "${lib}" as ${alias}\n` + this.editor.value;
        this.onEdit(this.editor.value);
      }
    });
    // drag and drop files anywhere
    let depth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; document.body.classList.add('dropping'); });
    window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('dropping'); } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      depth = 0;
      document.body.classList.remove('dropping');
      const list = Array.from(e.dataTransfer?.files ?? []);
      let addedAsset = false;
      for (const f of list) {
        const quickMeta = validateDroppedFileMeta(f.name, f.size, 0);
        if (!quickMeta.ok) {
          this.toast(quickMeta.error);
          continue;
        }
        const targetName = await this.resolveFileConflict(f.name);
        if (!targetName) continue;
        const currentBytes = this.projectAssetBytes(targetName === f.name ? targetName : undefined);
        const budgetMeta = validateDroppedFileMeta(targetName, f.size, currentBytes);
        if (!budgetMeta.ok) {
          this.toast(budgetMeta.error);
          continue;
        }
        const bytes = new Uint8Array(await f.arrayBuffer());
        const res = validateDroppedAsset(targetName, bytes, currentBytes);
        if (!res.ok) {
          this.toast(res.error);
          continue;
        }
        if (res.kind === 'forma') {
          this.addFile(targetName, new TextDecoder().decode(bytes));
        } else {
          this.addFile(targetName, bytes);
          addedAsset = true;
          if (res.kind === 'surface') {
            this.toast(`Added ${targetName} (${res.info}). Use it with Surface("${targetName}", ...) — see the Files panel.`);
          } else if (res.kind === 'font') {
            this.toast(`Added ${targetName}. Use it with Font("${targetName}") — see the Files panel.`);
          } else if (res.kind === 'import') {
            this.toast(`Added ${targetName}. Use it with Import("${targetName}") — see the Files panel.`);
          }
        }
      }
      if (addedAsset) $<HTMLDetailsElement>('#files-panel').open = true;
    });
    window.addEventListener('hashchange', async () => {
      if (location.hash.startsWith('#p=')) {
        try {
          const p = await decodeProject(location.hash.slice(3));
          this.setProject(p.files, p.main);
          this.build(true);
        } catch { this.toast('This share link is broken'); }
      }
    });
  }
}

function confirmRemove(path: string): boolean {
  return confirm(`Remove ${path} from this project?`);
}

new Playground().start();
