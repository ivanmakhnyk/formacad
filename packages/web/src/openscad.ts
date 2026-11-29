// The "Open an OpenSCAD model" page: a link or dropped files → convert to Forma → a short popup → Playground.
// Everything runs in the browser. OpenSCAD code is never run: it is converted to Forma, then built by the
// normal Forma engine (in a worker) before the Playground opens, so problems are shown here, not there.

import { convertScad } from '../../core/src/scad/convert.js';
import type { ScadConvertResult, ScadIssue, ScadUnits } from '../../core/src/scad/convert.js';
import {
  fetchFailureReason, includeCandidates, libraryOf, looksLikeHtml, normalizeModelLink, scanIncludes,
} from '../../core/src/scad/sources.js';
import { ZipReader } from '../../core/src/inflate.js';
import type { BuildRequest, WorkerResponse } from './protocol.js';
import { encodeProject } from './share.js';
import { escapeHtml } from './highlight.js';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 64;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const linkInput = $<HTMLInputElement>('scad-link');
const linkForm = $<HTMLFormElement>('scad-link-form');
const drop = $<HTMLElement>('scad-drop');
const picker = $<HTMLInputElement>('scad-files');
const statusBox = $<HTMLElement>('scad-status');
const dialog = $<HTMLDialogElement>('scad-dialog');
const mainRow = $<HTMLElement>('scad-main-row');
const mainSelect = $<HTMLSelectElement>('scad-main');
const unitsSelect = $<HTMLSelectElement>('scad-units');
const segmentsSelect = $<HTMLSelectElement>('scad-segments');
const dialogInfo = $<HTMLElement>('scad-dialog-info');
const openBtn = $<HTMLButtonElement>('scad-open');

/** The OpenSCAD files of the current model, by key (a URL or a relative path). */
let files: Record<string, string> = {};
let sourceLabel = '';
let busy = false;

function shortName(key: string): string {
  const parts = key.replace(/[?#].*$/, '').split('/').filter(Boolean);
  return parts[parts.length - 1] || key;
}

function showStatus(kind: 'info' | 'error', html: string): void {
  statusBox.hidden = false;
  statusBox.className = `scad-status ${kind}`;
  statusBox.innerHTML = html;
}

function issueList(issues: ScadIssue[]): string {
  return `<ul class="scad-issues">${issues.map((i) => `<li><span class="where">${escapeHtml(shortName(i.file))}${i.line ? `:${i.line}` : ''}</span> ${escapeHtml(i.message)}</li>`).join('')}</ul>`;
}

function showFailure(r: ScadConvertResult): void {
  const errors = r.issues.filter((i) => i.severity === 'error');
  let html = '<h3>This model can\'t be converted to Forma</h3>';
  html += errors.length
    ? `<p>${errors.length === 1 ? 'The reason:' : `The ${errors.length} reasons:`}</p>${issueList(errors.slice(0, 30))}`
    : '<p>The converter found no shapes it could convert.</p>';
  if (errors.length > 30) html += `<p class="muted">…and ${errors.length - 30} more.</p>`;
  if (r.missing.length) {
    html += `<p>Files that were not found: ${r.missing.map((m) => `<code>${escapeHtml(m)}</code>`).join(', ')}. `
      + 'Drop them here together with the model (or the whole .zip).</p>';
  }
  showStatus('error', html);
}

// ---- getting the files ---------------------------------------------------------------------------

async function download(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit', redirect: 'follow' });
  } catch {
    throw new Error(fetchFailureReason(url, null));
  }
  if (!res.ok) throw new Error(fetchFailureReason(url, res.status));
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_FILE_BYTES) throw new Error(`${shortName(url)} is larger than 1 MB, which is too big for a model file.`);
  const text = await res.text();
  if (text.length > MAX_FILE_BYTES) throw new Error(`${shortName(url)} is larger than 1 MB, which is too big for a model file.`);
  if (looksLikeHtml(text)) {
    throw new Error(`The link opens a web page, not a .scad file. Open the file itself and copy the link of its raw text (on GitHub: the "Raw" button).`);
  }
  return text;
}

/** Downloads the include/use files the loaded files need (next to them, or from a known library). */
async function fetchIncludes(): Promise<void> {
  const tried = new Set<string>();
  for (let round = 0; round < 8; round++) {
    const wanted: string[] = [];
    for (const [key, src] of Object.entries(files)) {
      for (const inc of scanIncludes(src)) {
        const lib = libraryOf(inc.path);
        if (lib && lib.base === null) continue; // the converter explains why
        const cands = includeCandidates(key, inc.path);
        if (cands.some((c) => c in files)) continue;
        const url = cands.find((c) => /^https:\/\//.test(c) && !tried.has(c));
        if (url) wanted.push(url);
      }
    }
    if (!wanted.length) return;
    for (const url of [...new Set(wanted)]) {
      tried.add(url);
      if (Object.keys(files).length >= MAX_FILES) return;
      try { files[url] = await download(url); } catch { /* try the next candidate; the converter reports what is missing */ }
    }
  }
}

async function loadLink(): Promise<void> {
  const check = normalizeModelLink(linkInput.value);
  if (!check.ok || !check.url) { showStatus('error', `<p>${escapeHtml(check.reason ?? 'This link can\'t be used.')}</p>`); return; }
  showStatus('info', `<p>Downloading ${escapeHtml(shortName(check.url))}…</p>`);
  files = { [check.url]: await download(check.url) };
  sourceLabel = check.url;
  await fetchIncludes();
}

async function loadDropped(list: File[]): Promise<void> {
  files = {};
  for (const f of list) {
    if (f.size > 20 * MAX_FILE_BYTES) throw new Error(`${f.name} is too large.`);
    if (/\.zip$/i.test(f.name)) {
      const zip = new ZipReader(new Uint8Array(await f.arrayBuffer()));
      for (const name of zip.names()) {
        if (!/\.scad$/i.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
        if (Object.keys(files).length >= MAX_FILES) break;
        files[name.replace(/\\/g, '/')] = new TextDecoder().decode(zip.read(name));
      }
    } else if (/\.scad$/i.test(f.name)) {
      if (f.size > MAX_FILE_BYTES) throw new Error(`${f.name} is larger than 1 MB, which is too big for a model file.`);
      files[(f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name] = await f.text();
    }
  }
  if (!Object.keys(files).length) {
    throw new Error('No .scad files found. Drop .scad files or a .zip archive that contains them. '
      + '(STL, OBJ, 3MF and SVG files can be dropped straight into the Playground.)');
  }
  sourceLabel = list.length === 1 ? list[0].name : `${list.length} files`;
  await fetchIncludes();
}

// ---- choosing the main file and converting --------------------------------------------------------

/** Files that no other file includes or uses: the likely models. */
function mainCandidates(): string[] {
  const keys = Object.keys(files);
  const included = new Set<string>();
  for (const k of keys) for (const inc of scanIncludes(files[k])) for (const c of includeCandidates(k, inc.path)) included.add(c);
  const top = keys.filter((k) => !included.has(k));
  return top.length ? top : keys;
}

function convert(main: string): ScadConvertResult {
  return convertScad({
    main, files,
    units: unitsSelect.value as ScadUnits,
    segments: segmentsSelect.value as 'keep' | 'quality',
    source: sourceLabel,
  });
}

function refreshDialog(): void {
  const r = convert(mainSelect.value);
  const warnings = r.issues.filter((i) => i.severity === 'warning');
  let html = '';
  if (!r.ok) {
    const errors = r.issues.filter((i) => i.severity === 'error');
    html += `<p class="scad-bad">This file can't be converted:</p>${issueList(errors.slice(0, 10))}`;
  } else {
    if (r.params.length) html += `<p>${r.params.length} Customizer parameter${r.params.length === 1 ? '' : 's'} become sliders in the Playground.</p>`;
    if (warnings.length) {
      html += `<details class="scad-warnings"><summary>${warnings.length} thing${warnings.length === 1 ? '' : 's'} may look a little different</summary>${issueList(warnings)}</details>`;
    }
  }
  dialogInfo.innerHTML = html;
  openBtn.textContent = 'Open in Playground';
  openBtn.onclick = () => { void openInPlayground(); };
  openBtn.disabled = !r.ok;
}

/** Builds the converted model once with the real engine, so a failing build is reported here. */
function prebuild(r: ScadConvertResult): Promise<string | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      worker.terminate();
      resolve('the model takes more than a minute to build, so the Playground would look stuck. '
        + 'Check minkowski() and very smooth round shapes, or try "smoothness set by Forma\'s quality".');
    }, 60_000);
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      if ('export2d' in e.data) return;
      clearTimeout(timer);
      worker.terminate();
      const { report, crash } = e.data;
      if (crash) resolve(null);
      else if (report.ok) resolve(null);
      else {
        const err = report.error ?? { message: 'the build failed', line: null, file: null };
        resolve(`${err.file ? shortName(err.file) : r.main}${err.line ? `:${err.line}` : ''}: ${err.message}`);
      }
    };
    worker.onerror = () => { clearTimeout(timer); worker.terminate(); resolve(null); };
    const req: BuildRequest = { id: 1, revision: 'scad', files: r.files, main: r.main, defines: {}, quality: 'draft' };
    worker.postMessage(req);
  });
}

async function openInPlayground(): Promise<void> {
  const r = convert(mainSelect.value);
  if (!r.ok) { refreshDialog(); return; }
  openBtn.disabled = true;
  openBtn.textContent = 'Building…';
  try {
    const buildError = await prebuild(r);
    if (buildError) {
      dialogInfo.innerHTML = '<p class="scad-bad">The model was converted, but Forma can\'t build it:</p>'
        + `<ul class="scad-issues"><li>${escapeHtml(buildError)}</li></ul>`
        + '<p class="muted">You can still open it in the Playground and fix the code there.</p>';
      openBtn.textContent = 'Open anyway';
      openBtn.disabled = false;
      openBtn.onclick = () => { void go(r); };
      return;
    }
    await go(r);
  } finally {
    if (openBtn.textContent === 'Building…') openBtn.textContent = 'Open in Playground';
  }
}

async function go(r: ScadConvertResult): Promise<void> {
  try {
    const code = await encodeProject({ main: r.main, files: r.files });
    location.href = `play.html#p=${code}`;
  } catch (e) {
    dialogInfo.innerHTML = `<p class="scad-bad">The converted model is too large to open in the Playground (${escapeHtml(String((e as Error).message ?? e))}). `
      + 'Use the command line instead: <code>forma convert model.scad</code>.</p>';
  }
}

async function start(load: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await load();
  } catch (e) {
    showStatus('error', `<p>${escapeHtml(String((e as Error).message ?? e))}</p>`);
    busy = false;
    return;
  }
  busy = false;
  const cands = mainCandidates();
  // pick the first candidate that converts, so a helper file is not chosen by mistake
  unitsSelect.value = 'mm';
  segmentsSelect.value = 'keep';
  const results = cands.map((k) => ({ k, r: convert(k) }));
  const good = results.filter((x) => x.r.ok);
  if (!good.length) { showFailure(results[0].r); return; }
  statusBox.hidden = true;
  mainSelect.innerHTML = cands.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(shortName(k))}</option>`).join('');
  mainSelect.value = good[0].k;
  mainRow.hidden = cands.length < 2;
  refreshDialog();
  dialog.showModal();
}

linkForm.addEventListener('submit', (e) => { e.preventDefault(); void start(loadLink); });
picker.addEventListener('change', () => {
  const list = Array.from(picker.files ?? []);
  picker.value = '';
  if (list.length) void start(() => loadDropped(list));
});
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const list = Array.from(e.dataTransfer?.files ?? []);
  if (list.length) void start(() => loadDropped(list));
});
drop.addEventListener('click', () => picker.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
for (const el of [mainSelect, unitsSelect, segmentsSelect]) el.addEventListener('change', refreshDialog);
$<HTMLButtonElement>('scad-cancel').addEventListener('click', () => dialog.close());

const preset = new URLSearchParams(location.search).get('url');
if (preset) { linkInput.value = preset; void start(loadLink); }
