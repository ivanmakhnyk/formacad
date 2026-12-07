// Forma CAD VSCode Extension — live diagnostics, autocompletion, WebGL 3D preview, and STL/3MF/SVG/DXF export.

import * as vscode from 'vscode';
import { getPreviewHtml } from './previewHtml';
import { HOVER_DOCS } from './hoverDocs';

declare function require(id: string): any;
const proc: any = (globalThis as any).process;
const fs: any = typeof proc?.getBuiltinModule === 'function' ? proc.getBuiltinModule('fs') : require('fs');
const path: any = typeof proc?.getBuiltinModule === 'function' ? proc.getBuiltinModule('path') : require('path');
const url: any = typeof proc?.getBuiltinModule === 'function' ? proc.getBuiltinModule('url') : require('url');
const dynamicImport = new Function('p', 'return import(p)') as (p: string) => Promise<any>;

let corePromise: Promise<any> | null = null;

/** Dynamically import the ESM Forma core (bundled in VSIX, monorepo build/, workspace build/, or 'formacad'). */
function loadCore(extensionPath: string): Promise<any> {
  if (!corePromise) {
    corePromise = (async () => {
      const candidates = [
        path.resolve(extensionPath, 'core/src/index.js'),
        path.resolve(extensionPath, '../../build/core/src/index.js'),
        ...(((vscode.workspace as any).workspaceFolders ?? []) as any[]).map((f: any) => path.resolve(f.uri.fsPath, 'build/core/src/index.js')),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return await dynamicImport(url.pathToFileURL(candidate).href);
        }
      }
      return await dynamicImport('formacad');
    })().catch((err) => {
      corePromise = null;
      throw err;
    });
  }
  return corePromise;
}

const toSlash = (p: string) => p.replace(/\\/g, '/');

function hexToRgb(hex: string | null): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex ?? '');
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0.72, 0.77, 0.84];
}

function polysToBuffers(polys: any[], fallbackHex: string | null) {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const p of polys) {
    const [r, g, b] = hexToRgb(p.c ?? fallbackHex);
    const [nx, ny, nz] = p.n;
    const v = p.v;
    for (let i = 1; i + 1 < v.length; i++) {
      for (const pt of [v[0], v[i], v[i + 1]]) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(nx, ny, nz);
        colors.push(r, g, b);
      }
    }
  }
  return { positions, normals, colors };
}

const BUILTIN_SNIPPETS: [string, string, string][] = [
  ['Box', 'Box(width: ${1:20mm}, depth: ${2:20mm}, height: ${3:10mm})', '3D box centred in X/Y, base at Z = 0'],
  ['Sphere', 'Sphere(r: ${1:10mm})', '3D sphere centred at origin'],
  ['Cylinder', 'Cylinder(d: ${1:10mm}, h: ${2:20mm})', '3D cylinder standing on Z = 0'],
  ['Cone', 'Cone(r1: ${1:10mm}, r2: ${2:0mm}, h: ${3:20mm})', '3D cone or frustum standing on Z = 0'],
  ['Torus', 'Torus(r: ${1:15mm}, tube: ${2:3mm})', '3D torus centred at origin'],
  ['Polyhedron', 'Polyhedron(points: [${1}], faces: [${2}])', 'Arbitrary closed mesh'],
  ['Surface', 'Surface(width: ${1:60mm}, depth: ${2:60mm}, base: ${3:2mm}) { x, y in\n    ${4:2mm}\n}', 'Heightmap solid from PNG, .dat, heights:, or math closure'],
  ['Circle', 'Circle(d: ${1:20mm})', '2D circle'],
  ['Rect', 'Rect(width: ${1:30mm}, height: ${2:20mm})', '2D rectangle centred at origin'],
  ['Polygon', 'Polygon(points: [${1}])', '2D polygon or regular polygon (sides:, d:)'],
  ['Text', 'Text("${1:Forma}", size: ${2:10mm})', '2D text outline (bundled Roboto or custom Font)'],
  ['Font', 'Font(size: ${1:10mm}, weight: .${2|regular,bold|})', 'Reusable typography style'],
  ['Layer', 'Layer("${1:Lid}", color: .${2:blue})', 'Reusable custom layer (export:, opacity:, visible:)'],
  ['Random', 'Random(seed: ${1:42})', 'Deterministic unit-aware random generator'],
  ['struct', 'struct ${1:Spec} {\n    ${2:width}: Length = ${3:10mm}\n}', 'Custom immutable record type with fields & methods'],
  ['Union', 'Union {\n    ${1}\n}', 'Boolean union'],
  ['Difference', 'Difference {\n    ${1}\n}', 'Boolean subtraction'],
  ['Intersection', 'Intersection {\n    ${1}\n}', 'Boolean intersection'],
  ['Hull', 'Hull {\n    ${1}\n}', 'Convex hull (2D or 3D)'],
  ['Loft', 'Loft(height: ${1:50mm}, smooth: ${2|false,true|}) {\n    ${3}\n}', 'Transition smoothly between 2D cross-section profiles'],
  ['Helix', 'Helix(r: ${1:12mm}, pitch: ${2:5mm}, turns: ${3:4})', '3D helical point path for .sweep(path:)'],
  ['Bezier', 'Bezier(points: [${1:[0mm, 0mm, 0mm], [20mm, 0mm, 10mm], [20mm, 0mm, 30mm]}], segments: ${2:24})', '2D or 3D Bezier curve point list'],
  ['Spline', 'Spline(points: [${1:[0mm, 0mm], [10mm, 15mm], [20mm, 0mm]}], closed: ${2|false,true|})', 'Smooth Catmull-Rom spline point list'],
  ['Minkowski', 'Minkowski {\n    ${1}\n}', 'Minkowski sum (2D or 3D)'],
  ['Import', 'Import("${1:part.stl}")', 'Import STL, OBJ, 3MF, SVG, or DXF'],
  ['typeOf', 'typeOf(${1:value})', 'Return the type name of a value as text'],
];

const METHOD_SNIPPETS: [string, string, string][] = [
  ['at', 'at(x: ${1:0mm}, y: ${2:0mm}, z: ${3:0mm})', 'Move shape'],
  ['rotate', 'rotate(z: ${1:45deg})', 'Rotate shape around its own origin'],
  ['scale', 'scale(${1:2})', 'Scale shape uniformly or per-axis'],
  ['resize', 'resize(x: ${1:50mm}, auto: true)', 'Resize shape to exact dimensions'],
  ['mirror', 'mirror(.${1|x,y,z|})', 'Mirror shape across an axis'],
  ['transform', 'transform(matrix: [[1, 0, 0, ${1:0mm}], [0, 1, 0, 0mm], [0, 0, 1, 0mm]])', 'Apply a 3×4 or 4×4 affine transform matrix (shear, skew, reflection, translation)'],
  ['align', 'align(x: .${1|center,left,right|}, to: ${2:base})', 'Align shape to another shape along X, Y, or Z'],
  ['above', 'above(${1:base}, gap: ${2:0mm})', 'Place shape directly above another shape'],
  ['below', 'below(${1:base}, gap: ${2:0mm})', 'Place shape directly below another shape'],
  ['leftOf', 'leftOf(${1:base}, gap: ${2:0mm})', 'Place shape to the left (-X) of another shape'],
  ['rightOf', 'rightOf(${1:base}, gap: ${2:0mm})', 'Place shape to the right (+X) of another shape'],
  ['inFrontOf', 'inFrontOf(${1:base}, gap: ${2:0mm})', 'Place shape in front (-Y) of another shape'],
  ['behind', 'behind(${1:base}, gap: ${2:0mm})', 'Place shape behind (+Y) of another shape'],
  ['color', 'color(.${1|orange,blue,green,red,gray,white|})', 'Set shape colour'],
  ['layer', 'layer(.${1|default,debug,reference,hidden|})', 'Assign shape to a layer'],
  ['fillet', 'fillet(r: ${1:2mm}, edges: .${2|all,vertical,horizontal,top,bottom|})', 'Round edges (2D or 3D)'],
  ['chamfer', 'chamfer(${1:1mm}, edges: .${2|all,vertical,horizontal,top,bottom|})', 'Bevel edges (2D or 3D)'],
  ['shell', 'shell(wall: ${1:2mm}, open: .${2|top,none,bottom|})', 'Hollow a 3D solid with uniform wall thickness'],
  ['extrude', 'extrude(height: ${1:5mm})', 'Extrude 2D shape into 3D'],
  ['revolve', 'revolve(angle: ${1:360deg})', 'Revolve 2D profile around Z axis'],
  ['sweep', 'sweep(path: [${1:[0mm, 0mm, 0mm], [0mm, 0mm, 25mm]}], smooth: ${2|true,false|})', 'Sweep 2D profile along a 3D path'],
  ['offset', 'offset(r: ${1:2mm})', 'Grow or shrink 2D outline'],
  ['slice', 'slice(z: ${1:5mm})', 'Cross-section 3D shape into 2D at z'],
  ['project', 'project()', 'Project 3D silhouette onto XY plane'],
  ['animate', 'animate(duration: ${1:3}, loop: .${2|cycle,bounce,once|}, ease: .${3|linear,inOut,in,out|})', 'Make a ranged param animatable in Playground & CLI --animate'],
];

const STD_LIBS = [
  'std/fasteners.forma', 'std/joints.forma', 'std/enclosures.forma', 'std/electronics.forma',
  'std/mechanics.forma', 'std/threads.forma', 'std/gridfinity.forma', 'std/patterns.forma',
  'std/dfm.forma', 'std/extrusions.forma', 'std/profiles.forma', 'std/robotics.forma',
  'std/optics.forma', 'std/fluidics.forma', 'std/springs.forma', 'std/jig_fixtures.forma',
  'std/rigging.forma', 'std/cable_management.forma', 'std/honeycomb_wall.forma', 'std/audio.forma',
];

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('forma');
  context.subscriptions.push(diagnostics);

  let panel: vscode.WebviewPanel | null = null;
  let lastDoc: vscode.TextDocument | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let currentDefines: Record<string, string> = {};
  let lastParamMeta: Record<string, any> | undefined = undefined;
  let qualityOverride: string | null = null;

  const makeHost = (doc: vscode.TextDocument) => ({
    readBytes: (p: string) => new Uint8Array(fs.readFileSync(p)),
    isFile: (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
    cwd: () => toSlash(doc.isUntitled ? proc.cwd() : path.dirname(doc.fileName)),
  });

  async function rebuild(doc: vscode.TextDocument, extraDefines?: Record<string, string>): Promise<void> {
    if (doc.languageId !== 'forma') return;
    if (lastDoc && lastDoc.uri.toString() !== doc.uri.toString()) {
      currentDefines = {};
      lastParamMeta = undefined;
    }
    lastDoc = doc;
    let core: any;
    try {
      core = await loadCore(context.extensionPath);
    } catch (e: any) {
      const msg = `Failed to load Forma engine: ${e?.message ?? String(e)}`;
      if (panel) {
        panel.webview.postMessage({ type: 'error', message: msg });
      }
      return;
    }
    const cfg = vscode.workspace.getConfiguration('forma');
    const quality = qualityOverride ?? cfg.get<string>('quality', 'normal');
    const file = doc.isUntitled ? null : toSlash(doc.fileName);
    const defines = extraDefines ? { ...currentDefines, ...extraDefines } : currentDefines;
    let res: any;
    try {
      res = core.build({ host: makeHost(doc), file, source: doc.getText(), quality, defines });
    } catch (e: any) {
      if (panel) {
        panel.webview.postMessage({ type: 'error', message: `Forma build error: ${e?.message ?? String(e)}` });
      }
      return;
    }

    if (res.report.ok) {
      diagnostics.delete(doc.uri);
      lastParamMeta = res.report.param_meta;
      if (panel) {
        const layers = (res.layers ?? []).map((l: any) => ({
          name: l.name,
          color: l.color ?? '#b8c4d6',
          opacity: l.opacity ?? 1,
          export: l.export,
          ...polysToBuffers(l.polys, l.color),
        }));
        panel.webview.postMessage({ type: 'model', report: res.report, layers, quality });
      }
    } else if (res.report.error) {
      const err = res.report.error;
      const line = Math.max(0, (err.line ?? 1) - 1);
      const col = Math.max(0, (err.column ?? 1) - 1);
      const lineLen = line < 100000 ? doc.lineAt(Math.min(line, doc.getText().split('\n').length - 1)).text.length : col + 1;
      const diag = new vscode.Diagnostic(
        new vscode.Range(new vscode.Position(line, col), new vscode.Position(line, Math.max(col + 1, lineLen))),
        err.message,
        vscode.DiagnosticSeverity.Error,
      );
      diag.source = 'forma';
      diagnostics.set(doc.uri, [diag]);
      if (panel) {
        panel.webview.postMessage({ type: 'error', message: `line ${err.line ?? '?'}:${err.column ?? '?'} — ${err.message}` });
      }
    }
  }

  function scheduleRebuild(doc: vscode.TextDocument): void {
    if (doc.languageId !== 'forma') return;
    if (!vscode.workspace.getConfiguration('forma').get<boolean>('autoRebuild', true)) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { void rebuild(doc); }, 350);
  }

  async function exportDoc(kind: 'stl' | '3mf' | 'glb' | 'svg' | 'dxf' | 'pdf'): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document.languageId === 'forma'
      ? vscode.window.activeTextEditor.document
      : lastDoc;
    if (!doc) {
      void vscode.window.showErrorMessage('Open a .forma file first.');
      return;
    }
    const core = await loadCore(context.extensionPath);
    const quality = qualityOverride ?? vscode.workspace.getConfiguration('forma').get<string>('quality', 'normal');
    const file = doc.isUntitled ? null : toSlash(doc.fileName);
    const allow2d = kind === 'svg' || kind === 'dxf' || kind === 'pdf';
    const res = core.build({ host: makeHost(doc), file, source: doc.getText(), quality, allow2d, defines: currentDefines });
    if (!res.report.ok || !res.polys) {
      void vscode.window.showErrorMessage(`Forma build failed: ${res.report.error?.message ?? 'unknown error'}`);
      return;
    }
    const defaultPath = doc.isUntitled ? `model.${kind}` : doc.fileName.replace(/\.forma$/i, `.${kind}`);
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(defaultPath),
      filters: { [kind.toUpperCase()]: [kind] },
    });
    if (!uri) return;
    let bytes: Uint8Array;
    if (kind === '3mf') bytes = core.threeMfBytes(res.polys, path.basename(uri.fsPath, '.3mf'));
    else if (kind === 'glb') bytes = core.glbBytes(res.polys, path.basename(uri.fsPath, '.glb'));
    else if (kind === 'svg') bytes = core.svgBytes(res.polys, Boolean(res.is2d));
    else if (kind === 'dxf') bytes = core.dxfBytes(res.polys, Boolean(res.is2d));
    else if (kind === 'pdf') bytes = core.pdfBytes(res.polys, Boolean(res.is2d));
    else bytes = core.stlBytes(res.polys);
    fs.writeFileSync(uri.fsPath, bytes);
    void vscode.window.showInformationMessage(`Exported ${path.basename(uri.fsPath)}`);
  }

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('forma.openPreview', () => {
      if (panel) {
        panel.reveal(vscode.ViewColumn.Beside, true);
      } else {
        panel = vscode.window.createWebviewPanel('formaPreview', 'Forma 3D Preview', vscode.ViewColumn.Beside, {
          enableScripts: true,
          retainContextWhenHidden: true,
        });
        (panel as any).iconPath = vscode.Uri.file(path.join(context.extensionPath, 'media', 'forma-icon.svg'));
        panel.webview.html = getPreviewHtml();
        panel.webview.onDidReceiveMessage(async (msg) => {
          const active = vscode.window.activeTextEditor?.document.languageId === 'forma'
            ? vscode.window.activeTextEditor.document
            : lastDoc;
          if (msg.type === 'ready') {
            if (active) void rebuild(active);
            return;
          }
          if (msg.type === 'params' && active) {
            currentDefines = msg.defines && typeof msg.defines === 'object' ? msg.defines : {};
            void rebuild(active);
            return;
          }
          if (msg.type === 'quality' && ['draft', 'normal', 'fine'].includes(msg.quality)) {
            qualityOverride = msg.quality;
            if (active) void rebuild(active);
            return;
          }
          if (msg.type === 'animateStop') {
            return;
          }
          if (msg.type === 'animate' && active && typeof msg.u === 'number') {
            try {
              const core = await loadCore(context.extensionPath);
              const sampled = core.sampleAnimatedParams(lastParamMeta, msg.u);
              await rebuild(active, sampled);
            } catch { /* ignore */ }
            return;
          }
          if (msg.type === 'screenshot' && typeof msg.dataUrl === 'string') {
            const base64 = msg.dataUrl.replace(/^data:image\/png;base64,/, '');
            const defaultPath = active && !active.isUntitled
              ? active.fileName.replace(/\.forma$/i, '.png')
              : 'preview.png';
            const uri = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.file(defaultPath),
              filters: { PNG: ['png'] },
            });
            if (uri) {
              const g: any = globalThis as any;
              fs.writeFileSync(uri.fsPath, g.Buffer.from(base64, 'base64'));
              void vscode.window.showInformationMessage(`Saved ${path.basename(uri.fsPath)}`);
            }
            return;
          }
          if (msg.type === 'export' && ['stl', '3mf', 'glb', 'svg', 'dxf', 'pdf'].includes(msg.kind)) {
            void exportDoc(msg.kind);
          }
        });
        panel.onDidDispose(() => { panel = null; });
      }
      const doc = vscode.window.activeTextEditor?.document;
      if (doc && doc.languageId === 'forma') void rebuild(doc);
    }),
    vscode.commands.registerCommand('forma.exportStl', () => exportDoc('stl')),
    vscode.commands.registerCommand('forma.export3mf', () => exportDoc('3mf')),
    vscode.commands.registerCommand('forma.exportGlb', () => exportDoc('glb')),
    vscode.commands.registerCommand('forma.exportSvg', () => exportDoc('svg')),
    vscode.commands.registerCommand('forma.exportDxf', () => exportDoc('dxf')),
    vscode.commands.registerCommand('forma.exportPdf', () => exportDoc('pdf')),
  );

  // Autocompletion
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider('forma', {
      provideCompletionItems(doc, pos) {
        const prefix = doc.lineAt(pos.line).text.slice(0, pos.character);
        if (/import\s+"[^"]*$/.test(prefix)) {
          return STD_LIBS.map((lib) => {
            const item = new vscode.CompletionItem(lib, vscode.CompletionItemKind.Module);
            item.detail = 'Forma standard library';
            return item;
          });
        }
        if (prefix.endsWith('.')) {
          return METHOD_SNIPPETS.map(([name, snip, detail]) => {
            const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Method);
            item.insertText = new vscode.SnippetString(snip);
            item.detail = detail;
            return item;
          });
        }
        return BUILTIN_SNIPPETS.map(([name, snip, detail]) => {
          const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Class);
          item.insertText = new vscode.SnippetString(snip);
          item.detail = detail;
          return item;
        });
      },
    }, '.', '"'),
  );

  // Hover documentation
  context.subscriptions.push(
    vscode.languages.registerHoverProvider('forma', {
      provideHover(doc, pos) {
        const range = doc.getWordRangeAtPosition(pos, /[A-Za-z_][A-Za-z0-9_]*/);
        if (!range) return undefined;
        const word = doc.getText(range);
        const md = HOVER_DOCS[word];
        if (!md) return undefined;
        return new vscode.Hover(new vscode.MarkdownString(md), range);
      },
    }),
  );

  // Live diagnostics & preview sync
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => { void rebuild(doc); }),
    vscode.workspace.onDidChangeTextDocument((e) => scheduleRebuild(e.document)),
    vscode.workspace.onDidSaveTextDocument((doc) => { void rebuild(doc); }),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnostics.delete(doc.uri)),
    vscode.window.onDidChangeActiveTextEditor((ed) => {
      if (ed && ed.document.languageId === 'forma') void rebuild(ed.document);
    }),
  );

  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId === 'forma') void rebuild(doc);
  }
}

export function deactivate(): void {
  // nothing to clean up
}
