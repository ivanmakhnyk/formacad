#!/usr/bin/env node
// Builds the static website into site-dist/ (run `npm run build` first to compile the TypeScript).
//   node scripts/build-site.mjs
// No dependencies: pages are plain HTML, the playground is the compiled TypeScript loaded as ES modules.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'site-dist');
const REPO = 'https://github.com/ivanmakhnyk/formacad';

const { renderMarkdown, inline } = await import(pathToFileURL(path.join(ROOT, 'build/web/src/markdown.js')).href);
const { highlight, escapeHtml } = await import(pathToFileURL(path.join(ROOT, 'build/web/src/highlight.js')).href);
const core = await import(pathToFileURL(path.join(ROOT, 'build/core/src/index.js')).href);
const { renderPreviewPng } = await import(pathToFileURL(path.join(ROOT, 'build/cli/src/preview.js')).href);
const { STD_DOCS } = await import(pathToFileURL(path.join(ROOT, 'scripts/std-docs.mjs')).href);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, data) => {
  const full = path.join(OUT, p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
};
const copyDir = (from, to, filter = () => true) => {
  const src = path.join(ROOT, from);
  if (!fs.existsSync(src)) return;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const rel = path.join(from, entry.name);
    if (entry.isDirectory()) copyDir(rel, path.join(to, entry.name), filter);
    else if (filter(entry.name)) write(path.join(to, entry.name), fs.readFileSync(path.join(ROOT, rel)));
  }
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ---- shared layout ----------------------------------------------------------------------------

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" fill="var(--accent)"/><path d="M16 2 29 9.5 16 17 3 9.5z" fill="#fff" opacity=".35"/><path d="M16 17v13L3 22.5v-13z" fill="#000" opacity=".12"/></svg>`;
const GH = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>`;
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" fill="#e8661c"/><path d="M16 2 29 9.5 16 17 3 9.5z" fill="#fff" opacity=".35"/><path d="M16 17v13L3 22.5v-13z" fill="#000" opacity=".12"/></svg>`;

const NAV = [['play.html', 'Playground'], ['openscad.html', 'OpenSCAD'], ['docs.html', 'Docs'], ['libraries.html', 'Library'], ['gallery.html', 'Gallery'], ['cli.html', 'CLI'], ['vscode.html', 'VSCode'], ['ai.html', 'For AI']];

function header(active) {
  const isLib = active === 'libraries.html' || active === 'robotics.html';
  const links = NAV.map(([href, label]) => {
    if (href === 'libraries.html') {
      return `<div class="nav-drop"><a href="libraries.html"${isLib ? ' class="active"' : ''}>${label}<span class="nav-caret" aria-hidden="true">▾</span></a><div class="nav-sub"><a href="libraries.html"${active === 'libraries.html' ? ' class="active"' : ''}>General<small>${STD_DOCS.length} built-in std/* libraries</small></a><a href="robotics.html"${active === 'robotics.html' ? ' class="active"' : ''}>Robotics<small>39 DIY modules, wheels &amp; robots</small></a></div></div>`;
    }
    return `<a href="${href}"${href === active ? ' class="active"' : ''}>${label}</a>`;
  }).join('');
  return `<header class="site-header">
  <a class="brand" href="./">${LOGO}<span>Forma</span></a>
  <button class="nav-toggle" aria-label="Menu" onclick="document.querySelector('.site-nav').classList.toggle('open')">☰</button>
  <nav class="site-nav">${links}</nav>
  <a class="gh-link" href="${REPO}">${GH}<span>GitHub</span></a>
</header>`;
}

const FOOTER = `<footer class="site-footer"><span>Forma ${pkg.version}</span><a href="play.html">Playground</a><a href="openscad.html">OpenSCAD</a><a href="docs.html">Docs</a><a href="libraries.html">Library</a><a href="robotics.html">Robotics</a><a href="gallery.html">Gallery</a><a href="cli.html">CLI</a><a href="vscode.html">VSCode</a><a href="ai.html">For AI</a><a href="llms.txt">llms.txt</a><a href="${REPO}">GitHub</a></footer>`;

function page({ file, title, description, body, bodyClass = '', active = file, footer = true, scripts = '' }) {
  write(file, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="style.css">
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${header(active)}
${body}
${footer ? FOOTER : ''}
${scripts}
</body>
</html>
`);
}

/** JSON.stringify with short arrays and small objects kept on one line. */
const prettyJson = (v) => JSON.stringify(v, null, 2)
  .replace(/\[\s*([^\[\]{}]*?)\s*\]/g, (m, inner) => '[' + inner.replace(/\s*\n\s*/g, ' ') + ']')
  .replace(/\{\s*("[^"]+": (?:"[^"]*"|-?[\d.]+)(,\s*"[^"]+": (?:"[^"]*"|-?[\d.]+))*)\s*\}/g, (m, inner) => '{ ' + inner.replace(/\s*\n\s*/g, ' ') + ' }');
const code = (src) => `<pre class="code forma"><code>${highlight(src)}</code></pre>`;
const shell = (src) => `<pre class="code"><code>${escapeHtml(src)}</code></pre>`;

// Real engine output for the samples on the pages, so they never drift from what Forma prints.
function runEngine(source, file = '/project/model.forma', extra = {}) {
  return core.build({ host: new core.MemoryHost({ [file]: source, ...extra }, '/project/'), file, source }).report;
}
function errorText(name, source) {
  const r = runEngine(source);
  if (r.ok) throw new Error('expected an error in the sample ' + name);
  const e = r.error;
  const line = source.split('\n')[e.line - 1];
  return `${name}:${e.line}:${e.column}: error: ${e.message}\n    ${line}\n    ${' '.repeat(e.column - 1)}^`;
}

// ---- static assets, engine and examples ----------------------------------------------------------

write('style.css', read('packages/web/site/style.css'));
copyDir('packages/web/site/media', 'media');
write('favicon.svg', FAVICON);
write('.nojekyll', '');
copyDir('build/core/src', 'js/core/src', (n) => n.endsWith('.js'));
copyDir('packages/core/fonts', 'js/core/fonts', (n) => n.endsWith('.ttf'));
copyDir('packages/core/std', 'js/core/std', (n) => n.endsWith('.forma'));
copyDir('build/web/src', 'js/web/src', (n) => n.endsWith('.js') && n !== 'markdown.js');
write('js/vendor/manifold-3d/manifold.js', fs.readFileSync(path.join(ROOT, 'node_modules/manifold-3d/manifold.js')));
write('js/vendor/manifold-3d/manifold.wasm', fs.readFileSync(path.join(ROOT, 'node_modules/manifold-3d/manifold.wasm')));
copyDir('docs/images', 'images', (n) => /\.(png|jpg|svg|webp)$/.test(n));
copyDir('examples', 'examples');

const diskHost = {
  readBytes: (p) => new Uint8Array(fs.readFileSync(p)),
  isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
  cwd: () => ROOT.replace(/\\/g, '/'),
};

const titleCase = (id) => id.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const GALLERY_ORDER = [
  'remote_control',
  'carafe',
  'gear_train',
  'duct_adapter',
  'twisted_vase',
  'gridfinity_bin',
  'raspberry_pi_case',
  'keycap',
  'snowman',
  'gem_ring',
  'bracket',
  'nameplate',
  'pencil_cup',
  'coin_bank',
  'keychain',
  'goblet',
  'goblet_section',
];
const orderOf = (f) => {
  const idx = GALLERY_ORDER.indexOf(f.replace(/\.forma$/, ''));
  return idx === -1 ? GALLERY_ORDER.length : idx;
};
const examples = fs.readdirSync(path.join(ROOT, 'examples'))
  .filter((f) => f.endsWith('.forma'))
  .sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b))
  .map((f) => {
  const id = f.replace(/\.forma$/, '');
  const src = read('examples/' + f);
  const comment = [];
  for (const line of src.split('\n')) {
    if (!line.startsWith('//')) break;
    comment.push(line.replace(/^\/\/\s?/, ''));
  }
  let description = comment.join(' ').replace(/\s+/g, ' ').trim();
  let title = titleCase(id);
  const m = /^([^:—]+?)\s*[:—]\s*(.*)$/.exec(description);
  if (m && m[1].split(' ').length <= 5) { title = m[1].trim(); description = m[2].trim(); }
  description = description.charAt(0).toUpperCase() + description.slice(1);
  let thumb = fs.existsSync(path.join(ROOT, 'docs/images/gallery', id + '.png')) ? `images/gallery/${id}.png`
    : fs.existsSync(path.join(ROOT, 'docs/images', id + '.png')) ? `images/${id}.png` : null;
  if (!thumb) {
    const abs = path.join(ROOT, 'examples', f).replace(/\\/g, '/');
    const built = core.build({ host: diskHost, file: abs });
    if (!built.report.ok || !built.polys) {
      throw new Error(`example ${f} failed during preview render: ${JSON.stringify(built.report.error)}`);
    }
    thumb = `images/gallery/${id}.png`;
    write(thumb, renderPreviewPng(built.polys, 800, 600));
  }
  return { id, title, description, main: f, image: thumb, lines: src.split('\n').length };
});
const library = [];
for (const dir of ['lib', 'assets']) {
  const full = path.join(ROOT, 'examples', dir);
  if (fs.existsSync(full)) for (const f of fs.readdirSync(full).sort()) library.push(`${dir}/${f}`);
}
write('examples/manifest.json', JSON.stringify({ examples: examples.map(({ lines, ...e }) => e), library }, null, 2));

// ---- playground ----------------------------------------------------------------------------------

page({
  file: 'play.html', title: 'Forma Playground', bodyClass: 'play', footer: false,
  description: 'Write Forma code and see the 3D model instantly. Export STL and 3MF for 3D printing.',
  body: `<main class="playground">
  <section class="pane editor-pane">
    <div class="pane-bar">
      <div class="tabs" id="tabs"></div>
      <select id="example" aria-label="Open an example" class="hide-embed"></select>
      <a class="btn open-full" id="open-full" href="play.html" target="_blank" rel="noopener">Open in Playground ↗</a>
    </div>
    <div id="editor" class="editor-host"></div>
    <div id="status-error" class="error-bar" hidden></div>
  </section>
  <section class="pane view-pane">
    <div class="pane-bar">
      <button class="btn primary" id="run" title="Build the model (Ctrl+Enter)">▶ Run</button>
      <button class="btn" id="cancel-build" hidden title="Cancel the running build">✕ Cancel</button>
      <label class="auto-label" title="Rebuild while you type"><input type="checkbox" id="auto" checked> Auto</label>
      <select id="quality" aria-label="Quality" class="hide-embed" title="Smoothness of round shapes">
        <option value="draft">Draft</option><option value="normal" selected>Normal</option><option value="fine">Fine</option>
      </select>
      <span class="spacer"></span>
      <button class="btn hide-embed" id="share" title="Copy a link to this project">Share</button>
      <details class="menu">
        <summary class="btn">Export ▾</summary>
        <div class="menu-items">
          <button data-export="stl">STL<small>For any slicer</small></button>
          <button data-export="3mf">3MF<small>Keeps colours, for multi-colour printing</small></button>
          <button data-export="glb">GLB<small>glTF 2.0 binary 3D mesh for Blender &amp; web</small></button>
          <button data-export="svg">SVG<small>2D outline in mm, for laser cutters</small></button>
          <button data-export="dxf">DXF<small>2D CAD outline in mm (AutoCAD R12)</small></button>
          <button data-export="pdf">PDF<small>1:1 printable 2D template in mm</small></button>
          <button data-export="png">PNG<small>Screenshot of current viewport</small></button>
          <button data-export="forma">.forma<small>The code of the open file</small></button>
        </div>
      </details>
    </div>
    <div id="viewer" class="viewer-host">
      <div class="view-buttons">
        <button data-view="fit" title="Fit the model (double-click)">Fit</button>
        <button data-view="iso">3D</button><button data-view="front">Front</button>
        <button data-view="top">Top</button><button data-view="right">Right</button>
        <button data-view="grid" title="Show or hide the grid">Grid</button>
        <button id="toggle-section" type="button" title="Toggle interactive cutaway section plane">Section</button>
        <button id="toggle-measure" type="button" title="Click two points to measure distance (snaps to vertices)">Measure</button>
      </div>
      <div class="view-hint hide-embed">drag: rotate · right-drag / shift: pan · wheel: zoom</div>
      <div id="view-status" class="view-status" data-state="building" aria-live="polite">Building…</div>
    </div>
    <div id="stats" class="stats"></div>
    <div id="anim-bar" class="anim-bar" hidden>
      <button id="anim-play" class="btn-sm" type="button" title="Play or pause animation">▶ Play</button>
      <input id="anim-scrub" type="range" min="0" max="1" step="0.001" value="0" aria-label="Animation timeline">
      <span id="anim-readout" class="anim-readout">0%</span>
      <button id="anim-reset" class="btn-sm" type="button" title="Reset animated parameters to defaults">↺</button>
    </div>
    <div id="section-bar" class="tool-bar" hidden>
      <span class="tool-label">Section</span>
      <button class="btn-sm" data-clip-axis="x" type="button">X</button>
      <button class="btn-sm" data-clip-axis="y" type="button">Y</button>
      <button class="btn-sm on" data-clip-axis="z" type="button">Z</button>
      <input id="clip-slider" type="range" min="0" max="1" step="0.005" value="0.5" aria-label="Section plane position">
      <span id="clip-readout" class="anim-readout">0.0 mm</span>
      <button id="clip-flip" class="btn-sm" type="button" title="Flip cutaway side">Flip</button>
    </div>
    <div id="measure-bar" class="tool-bar" hidden>
      <span class="tool-label">Measure</span>
      <span id="measure-readout" class="measure-readout">Click two points on the model to measure</span>
      <button id="measure-clear" class="btn-sm" type="button">Clear</button>
    </div>
    <div id="console" class="console" hidden></div>
    <div class="side">
      <details id="layers-panel" open hidden><summary>Layers</summary><div id="layers"></div></details>
      <details id="params-panel" open hidden><summary>Parameters</summary><div id="params"></div></details>
      <details id="files-panel" class="hide-embed"><summary>Files</summary><div id="files"></div></details>
    </div>
  </section>
</main>
<div id="toast" class="toast" hidden></div>
<dialog id="conflict-dialog" class="dialog">
  <form method="dialog">
    <p id="conflict-message"></p>
    <div class="dialog-actions">
      <button class="btn primary" value="replace">Replace</button>
      <button class="btn" value="keep">Keep both</button>
      <button class="btn" value="cancel">Cancel</button>
    </div>
  </form>
</dialog>`,
  scripts: `<script>
  (function () {
    var q = location.search.replace(/[?&]embed=1/, '').replace(/^&/, '?');
    var a = document.getElementById('open-full');
    if (a) a.href = 'play.html' + q + location.hash;
  })();
</script>
<script type="module" src="js/web/src/app.js"></script>`,
});

// ---- OpenSCAD import -----------------------------------------------------------------------------

page({
  file: 'openscad.html', title: 'Open an OpenSCAD model in Forma',
  description: 'Paste a link to an OpenSCAD .scad file or drop the files: Forma converts the code and opens it in the playground.',
  body: `<main class="page scad-page">
  <h1>Open an OpenSCAD model</h1>
  <p class="lead">Paste a link to a <code>.scad</code> file, or drop the files. Forma converts the OpenSCAD code to Forma code
  and opens it in the playground, where you can change it and export STL or 3MF.</p>
  <form id="scad-link-form" class="scad-link">
    <input id="scad-link" type="url" placeholder="https://github.com/user/repo/blob/main/model.scad" aria-label="Link to a .scad file" autocomplete="off" spellcheck="false">
    <button class="btn primary" type="submit">Convert</button>
  </form>
  <div id="scad-drop" class="scad-drop" tabindex="0" role="button" aria-label="Choose .scad or .zip files">
    <strong>Drop .scad files or a .zip here</strong>
    <span class="muted">or click to choose them. Include the files the model includes or uses.</span>
  </div>
  <input id="scad-files" type="file" accept=".scad,.zip" multiple hidden>
  <div id="scad-status" class="scad-status" hidden aria-live="polite"></div>

  <h2>What works</h2>
  <ul>
    <li>Plain OpenSCAD: shapes, transforms (including <code>multmatrix</code>), booleans, extrusions, modules, functions, function literals, <code>chr</code>/<code>ord</code>, <code>is_*</code> type checks, loops, and list comprehensions.</li>
    <li>Customizer parameters become sliders and menus in the playground, and <code>$t</code> becomes an animated <code>.animate()</code> parameter.</li>
    <li><code>include</code> and <code>use</code> of files next to the model, and the MCAD library.</li>
    <li>Links to GitHub, GitHub Gist, GitLab and any site that allows downloads from other websites.</li>
  </ul>
  <h2>What doesn't</h2>
  <ul>
    <li>BOSL2, BOSL, NopSCADlib and dotSCAD: they rely on OpenSCAD features Forma does not have.
      Forma's own <a href="libraries.html">libraries</a> cover threads, fasteners, joints and enclosures.</li>
    <li>Links to Thingiverse, Printables, MakerWorld and similar sites: they don't let other websites download files.
      Download the <code>.scad</code> file (or the .zip) there and drop it here.</li>
    <li>Imported STL/SVG/DXF files and <code>surface()</code> are not downloaded: add them in the playground.</li>
  </ul>
  <p class="muted">The code is converted in your browser, nothing is uploaded. Check the license of a model before you share or sell prints of it.</p>
</main>
<dialog id="scad-dialog" class="dialog scad-dialog">
  <form method="dialog">
    <h3>Open in the playground</h3>
    <label class="scad-row" id="scad-main-row" hidden><span>Main file</span><select id="scad-main"></select></label>
    <label class="scad-row"><span>The model is in</span>
      <select id="scad-units"><option value="mm" selected>millimetres (mm)</option><option value="cm">centimetres (cm)</option><option value="inch">inches</option></select>
    </label>
    <label class="scad-row"><span>Round shapes</span>
      <select id="scad-segments"><option value="keep" selected>as in the file ($fn)</option><option value="quality">smoothness set by Forma's quality (small $fn like hexagons are kept)</option></select>
    </label>
    <div id="scad-dialog-info"></div>
    <div class="dialog-actions">
      <button class="btn" type="button" id="scad-cancel">Cancel</button>
      <button class="btn primary" type="button" id="scad-open">Open in Playground</button>
    </div>
  </form>
</dialog>`,
  scripts: '<script type="module" src="js/web/src/openscad.js"></script>',
});

// ---- home ------------------------------------------------------------------------------------------

const featured = examples.filter((e) => e.image).slice(0, 6);
const galleryCards = (list) => `<div class="gallery">${list.map((e) => `<a class="item" href="play.html?example=${e.id}">
  <div class="thumb">${e.image ? `<img src="${e.image}" alt="${escapeHtml(e.title)}" loading="lazy">` : ''}</div>
  <div class="meta"><h3>${escapeHtml(e.title)}</h3><p>${escapeHtml(e.description)}</p><div class="open">Open in the playground →</div></div>
</a>`).join('')}</div>`;

page({
  file: 'index.html', active: '', title: 'Forma — 3D models as code',
  description: 'Forma is a Swift-style language for 3D-printable models: readable for people, easy for AI to write. Try it in your browser.',
  body: `<main>
<section class="hero">
  <div class="hero-intro">
    <div>
      <h1>3D models as code <em>anyone can read</em></h1>
      <p class="lead">Write a part in Forma and export STL or 3MF for your slicer.</p>
    </div>
    <div class="hero-actions">
      <a class="btn primary big" href="play.html">Open the playground</a>
      <a class="btn big" href="docs.html">Read the docs</a>
      <a class="btn big" href="gallery.html">Examples</a>
    </div>
  </div>
  <div class="hero-video">
    <video id="forma-demo" width="1280" height="448" autoplay muted loop playsinline
      poster="media/forma-demo.jpg"
      aria-label="Forma code creates a cylinder, subtracts a smaller cylinder, and resizes the resulting tube">
      <source src="media/forma-demo.mp4" type="video/mp4">
    </video>
    <button class="hero-video-toggle" type="button" aria-controls="forma-demo" aria-label="Play demo" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path class="hero-video-play" d="M8 5v14l11-7z"/>
        <path class="hero-video-pause" d="M7 5h4v14H7zM13 5h4v14h-4z"/>
      </svg>
    </button>
  </div>
  <script>
    {
      const video = document.getElementById('forma-demo');
      const toggle = document.querySelector('.hero-video-toggle');
      const syncButton = () => {
        toggle.setAttribute('aria-label', video.paused ? 'Play demo' : 'Pause demo');
        toggle.classList.toggle('is-playing', !video.paused);
      };
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        video.autoplay = false;
        video.pause();
      }
      video.addEventListener('play', syncButton);
      video.addEventListener('pause', syncButton);
      toggle.addEventListener('click', () => {
        if (video.paused) video.play().catch(syncButton);
        else video.pause();
      });
      syncButton();
      toggle.hidden = false;
    }
  </script>
</section>

<section class="section live-editor" aria-labelledby="live-editor-title">
  <h2 id="live-editor-title">Try the live editor</h2>
  <p class="muted">Edit the snowman example directly on this page.</p>
  <div class="hero-demo"><iframe src="play.html?embed=1&amp;example=snowman" title="Live Forma editor" loading="lazy"></iframe></div>
</section>

<section class="section">
  <h2>Why Forma</h2>
  <p class="muted">Everything runs in your browser — nothing to install, nothing uploaded.</p>
  <div class="features">
    <div class="card"><span class="icon">📏</span><h3>Real units</h3><p><code>25mm</code>, <code>45deg</code>, <code>mm²</code>. Adding a length to an angle is an error, not a silent bug.</p></div>
    <div class="card"><span class="icon">🧩</span><h3>Readable by design</h3><p>Named arguments, components and familiar Swift-like syntax. <code>.at()</code> and <code>.rotate()</code> work in any order.</p></div>
    <div class="card"><span class="icon">🤖</span><h3>Made for AI too</h3><p>Errors with line, column and a fix hint, a JSON report and a compact reference that fits in a prompt.</p></div>
    <div class="card"><span class="icon">🎛️</span><h3>Parameters → sliders</h3><p>Every <code>param</code> becomes a slider or dropdown (with optional <code>in min...max, step:</code>, <code>in [...]</code>, and <code>.animate()</code>).</p></div>
    <div class="card"><span class="icon">📦</span><h3>Import anything</h3><p>STL, OBJ, 3MF from your slicer, SVG &amp; DXF outlines, PNG heightmaps (<code>Surface</code>), and OpenSCAD <code>.scad</code> files.</p></div>
    <div class="card"><span class="icon">🖨️</span><h3>Watertight meshes</h3><p>Manifold-guaranteed closed meshes. Export STL, 3MF with colours, GLB/glTF, or 2D SVG/DXF/1:1 PDF — in browser, CLI, or VSCode.</p></div>
  </div>
</section>

<section class="section">
  <h2>Examples</h2>
  <p class="muted">Open any of them in the playground and start changing numbers.</p>
  ${galleryCards(featured)}
  <p><a href="gallery.html">All examples →</a> · <a href="libraries.html">Standard libraries →</a></p>
</section>

<section class="section">
  <h2>From code to print</h2>
  <div class="steps">
    <div class="card"><h3>1. Write</h3><p>Shapes, units and parameters.</p>
${code(`param height = 90mm

Difference {
    Cylinder(d: 70mm, h: height)
    Cylinder(d: 64mm, h: height).at(z: 3mm)
}`)}</div>
    <div class="card"><h3>2. Check</h3><p>Clear errors, pointed at the exact spot.</p>
${shell(errorText('cup.forma', `param height = 90mm

Difference {
    Cylinder(d: 70mm, h: height)
    Cylindr(d: 64mm, h: height).at(z: 3mm)
}`))}</div>
    <div class="card"><h3>3. Print</h3><p>Export from the playground, or use the CLI.</p>
${shell((() => {
  const r = runEngine(`param height = 90mm\n\nDifference {\n    Cylinder(d: 70mm, h: height)\n    Cylinder(d: 64mm, h: height).at(z: 3mm)\n}`);
  const [x, y, z] = r.size_mm;
  return `$ forma cup.forma\n✓ cup.forma\n  size:      ${x.toFixed(1)} × ${y.toFixed(1)} × ${z.toFixed(1)} mm\n  volume:    ${(r.volume_mm3 / 1000).toFixed(1)} cm³\n  closed:    ${r.watertight ? 'yes (watertight)' : 'NO'}`;
})())}</div>
  </div>
</section>
</main>`,
});

// ---- docs ---------------------------------------------------------------------------------------

const rewrite = (href) => {
  if (href === '../README.md' || href === 'README.md') return './';
  if (/language\.md$/.test(href)) return 'docs.html';
  if (/^(roadmap|design)\.md$/.test(href)) return `${REPO}/blob/main/docs/${href}`;
  return href;
};
const docs = renderMarkdown(read('docs/language.md'), rewrite);
const toc = docs.headings.filter((h) => h.level === 2).map((h) => `<a href="#${h.id}">${h.text}</a>`).join('');
page({
  file: 'docs.html', title: 'Forma language reference',
  description: 'The complete reference of the Forma language: units, shapes, 2D and extrusion, imports, logic, functions and math.',
  body: `<main class="docs">
  <nav class="toc"><div class="toc-title">On this page</div>${toc}</nav>
  <article><a class="btn try" href="play.html">Try it in the playground →</a>${docs.html}</article>
</main>`,
});

// ---- gallery ---------------------------------------------------------------------------------------

page({
  file: 'gallery.html', title: 'Forma examples',
  description: 'Example models written in Forma: open any of them in the playground and change it.',
  body: `<main class="page">
  <h1>Examples</h1>
  <p class="lead">Every example opens in the playground, where you can edit the code, move the sliders and export the model.</p>
  ${galleryCards(examples)}
</main>`,
});

// ---- standard libraries ----------------------------------------------------------------------------

for (const lib of STD_DOCS) {
  const built = core.build({
    host: new core.MemoryHost({}, '/project/'),
    file: '/project/demo.forma',
    source: lib.demo,
  });
  if (!built.report.ok || !built.report.watertight) {
    throw new Error(`std/${lib.id} demo failed: ${JSON.stringify(built.report.error ?? built.report)}`);
  }
  write(`images/std/${lib.id}.png`, renderPreviewPng(built.polys, 960, 720));
  write(`std/demos/${lib.id}.forma`, lib.demo + '\n');
}

const libCards = `<div class="gallery">${STD_DOCS.map((lib) => `<div class="item">
  <a class="thumb" href="lib-${lib.id}.html"><img src="images/std/${lib.id}.png" alt="${escapeHtml(lib.title)} preview" loading="lazy"></a>
  <div class="meta">
    <h3><a href="lib-${lib.id}.html">${escapeHtml(lib.title)}</a><span class="badge">${lib.items.length} items</span></h3>
    <p>${escapeHtml(lib.tagline)}</p>
    <div class="card-actions">
      <a href="lib-${lib.id}.html">Docs &amp; API →</a>
      <a href="play.html?std=${lib.id}">Playground →</a>
    </div>
  </div>
</div>`).join('')}</div>`;

page({
  file: 'libraries.html',
  title: 'Forma standard libraries',
  description: `${STD_DOCS.length} built-in parametric libraries for Forma: fasteners, joints, enclosures, electronics, mechanics, threads, Gridfinity, patterns, DFM, extrusions, profiles, robotics, optics, fluidics, springs, jigs, rigging, cable management, HSW, and audio.`,
  body: `<main class="page">
  <h1>Standard libraries</h1>
  <p class="lead">${STD_DOCS.length} built-in parametric libraries ready to import in both the CLI and the browser playground — nothing to install or download.</p>

  <h2>How to import</h2>
  <p>Import any built-in library from <code>std/</code> with a namespace (recommended) or directly into your file:</p>
${code(`import "std/fasteners.forma" as fasteners
import "std/enclosures.forma" as enc

Difference {
    enc.RoundedBox(width: 60mm, depth: 40mm, height: 15mm, r: 4mm, wall: 2mm)
    fasteners.ScrewHole(size: 3, depth: 10mm)
}`)}
  <p class="muted">You can also omit <code>as alias</code> to bring all symbols into the current scope. Standard libraries work identically in the <code>forma</code> CLI and in the web playground.</p>

  <h2>Available libraries</h2>
  <p class="muted">Looking for motors, servos, motor drivers, wheels, or robot chassis? Browse the <a href="robotics.html">Robotics library (39 modules) →</a></p>
  ${libCards}
</main>`,
});

STD_DOCS.forEach((lib, idx) => {
  const prev = idx > 0 ? STD_DOCS[idx - 1] : null;
  const next = idx < STD_DOCS.length - 1 ? STD_DOCS[idx + 1] : null;
  const rows = lib.items.map(([sig, kind, desc]) => `<tr>
      <td><code>${escapeHtml(sig)}</code></td>
      <td>${escapeHtml(kind)}</td>
      <td>${inline(desc)}</td>
    </tr>`).join('');
  page({
    file: `lib-${lib.id}.html`,
    active: 'libraries.html',
    title: `${lib.title} — Forma standard library`,
    description: `${lib.tagline} Import via "${lib.file}".`,
    body: `<main class="page">
  <p class="breadcrumb"><a href="libraries.html">← All libraries</a></p>
  <h1>${escapeHtml(lib.title)} <span class="badge">${escapeHtml(lib.file)}</span></h1>
  <p class="lead">${escapeHtml(lib.tagline)}</p>

  <div class="lib-hero">
    <div class="lib-preview">
      <img src="images/std/${lib.id}.png" alt="${escapeHtml(lib.title)} 4-view preview">
    </div>
    <div class="lib-import">
      <h2>Import</h2>
${code(`import "${lib.file}" as ${lib.alias}`)}
      <p class="muted small">Or without a namespace: <code>import "${lib.file}"</code></p>
      <p><a class="btn primary big" href="play.html?std=${lib.id}">Open example in Playground →</a></p>
    </div>
  </div>

  <h2>API reference</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Signature</th><th>Kind</th><th>Description</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>

  <h2>Example</h2>
  <p>This example builds the preview above using <code>${escapeHtml(lib.file)}</code>:</p>
${code(lib.demo)}
  <p><a class="btn" href="play.html?std=${lib.id}">Open example in Playground →</a></p>

  <nav class="lib-nav">
    <span>${prev ? `<a href="lib-${prev.id}.html">← ${escapeHtml(prev.title)}</a>` : ''}</span>
    <a href="libraries.html">All libraries</a>
    <span>${next ? `<a href="lib-${next.id}.html">${escapeHtml(next.title)} →</a>` : ''}</span>
  </nav>
</main>`,
  });
});

// ---- robotics library page (robotics.html) ---------------------------------------------------------

{
  const ROBO_DIR = path.join(ROOT, 'libraries', 'robotics');
  const catalog = JSON.parse(read('libraries/robotics/catalog.json'));

  // Copy robotics .forma library files into site-dist/ so Playground (?robotics=...) can import them live
  const roboFiles = [];
  (function walkRobo(dir, relBase) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'examples') continue;
      const abs = path.join(dir, ent.name);
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walkRobo(abs, rel);
      else if (ent.name.endsWith('.forma')) {
        const siteRel = `libraries/robotics/${rel}`;
        write(siteRel, fs.readFileSync(abs));
        roboFiles.push(siteRel);
      }
    }
  })(ROBO_DIR, '');
  write('libraries/robotics/files.json', JSON.stringify(roboFiles));

  const renderRoboticsPng = (source, absFile, outRel) => {
    const built = core.build({ host: diskHost, file: absFile.replace(/\\/g, '/'), source, quality: 'draft' });
    if (!built.report.ok || !built.polys) {
      throw new Error(`robotics preview failed for ${outRel}: ${built.report.error?.message ?? 'unknown error'}`);
    }
    write(outRel, renderPreviewPng(built.polys, 960, 720));
  };

  const FEATURED_ROBOTS = [
    {
      id: 'ghex_v1',
      title: 'GHex v1 (RHex 6-Legged Robot-Dog)',
      badge: '.animate()',
      file: 'examples/ghex_v1.forma',
      desc: '6 rotating compliant C-legs (tripod / sync / wave gaits), wider middle stance with side motor pods, 6× JGA25 gearmotors, ESP32, 3× TA6586 drivers, 3S 18650 battery bay, and dual 20 mm headlights.',
    },
    {
      id: 'rover_4wd',
      title: '4WD Terrain Rover',
      badge: 'SIM_JOINT',
      file: 'examples/rover_4wd.forma',
      desc: 'Dual-deck 4WD chassis, 4× TT 1:90 motors, switchable 65 mm TT / 85 mm off-road tires, ESP32, 2× MX1508 drivers, 2S 18650 pack, MPU6050 IMU, and SG90 ultrasonic turret.',
    },
  ];

  for (const r of FEATURED_ROBOTS) {
    const abs = path.join(ROBO_DIR, r.file);
    const raw = fs.readFileSync(abs, 'utf8');
    renderRoboticsPng(raw, abs, `images/robotics/${r.id}.png`);
    // Rewrite relative "../" imports to "libraries/robotics/" for the root-level Playground project
    const playSrc = raw.replace(/import "\.\.\//g, 'import "libraries/robotics/');
    write(`libraries/robotics/demos/${r.id}.forma`, playSrc);
  }

  const ROBO_CATEGORIES = [
    {
      id: 'actuators',
      title: 'Actuators',
      prefix: 'actuators/',
      desc: 'DC gearmotors, micro & metal-gear servos, and stepper motors with torque/RPM specs and shaft anchors.',
      demo: `import "./actuators/dc_gearmotors/tt_motor.forma" as tt
import "./actuators/dc_gearmotors/jga25_370.forma" as jga
import "./actuators/servos/sg90.forma" as sg
import "./actuators/servos/mg996r.forma" as mg
import "./actuators/steppers/nema17.forma" as n17
tt.TTMotor().at(x: -55mm, y: 0mm, z: 0mm)
jga.JGA25Motor().at(x: 0mm, y: 38mm, z: 12.5mm)
sg.SG90().at(x: 0mm, y: -26mm, z: 15.9mm)
mg.MG996R().at(x: 38mm, y: -22mm, z: 26.8mm)
n17.Nema17().at(x: 55mm, y: 34mm, z: 40mm)`,
    },
    {
      id: 'controllers',
      title: 'Controllers',
      prefix: 'controllers',
      desc: 'Popular DIY microcontrollers with exact mounting holes, USB port cutouts, and PCB mass.',
      demo: `import "./controllers/esp32_devkit.forma" as esp
import "./controllers/arduino_nano.forma" as nano
import "./controllers/arduino_uno.forma" as uno
import "./controllers/wemos_d1_mini.forma" as d1
uno.ArduinoUno().at(x: -42mm, y: 0mm, z: 0mm)
esp.ESP32DevKit().at(x: 30mm, y: 18mm, z: 4mm)
nano.ArduinoNano().at(x: 30mm, y: -12mm, z: 4mm)
d1.WemosD1Mini().at(x: 30mm, y: -40mm, z: 4mm)`,
    },
    {
      id: 'drivers',
      title: 'Motor Drivers',
      prefix: 'drivers',
      desc: 'Compact MOSFET H-bridges (MX1508, TA6586, TB6612FNG) plus classic L298N, L9110S, PCA9685, and ULN2003.',
      demo: `import "./drivers/l298n.forma" as l298
import "./drivers/ta6586.forma" as ta
import "./drivers/mx1508.forma" as mx
import "./drivers/tb6612fng.forma" as tb
import "./drivers/pca9685.forma" as pca
l298.L298N().at(x: -36mm, y: 0mm, z: 0mm)
pca.PCA9685().at(x: 30mm, y: 20mm, z: 0mm)
ta.TA6586().at(x: 10mm, y: -16mm, z: 0mm)
mx.MX1508().at(x: 42mm, y: -16mm, z: 0mm)
tb.TB6612FNG().at(x: 42mm, y: -42mm, z: 3.5mm)`,
    },
    {
      id: 'locomotion',
      title: 'Locomotion',
      prefix: 'locomotion/',
      desc: 'Wheels, mecanum rollers, knobby terrain tires, crawler tracks, and steel ball casters with smooth physics colliders.',
      demo: `import "./locomotion/wheels/tt_wheel_65mm.forma" as ttw
import "./locomotion/wheels/mecanum_wheel.forma" as mec
import "./locomotion/wheels/offroad_tire.forma" as off
import "./locomotion/tracks/rubber_track.forma" as trk
import "./locomotion/casters/ball_caster.forma" as cst
off.OffroadTire().rotate(x: 90deg).at(x: -66mm, y: 40mm, z: 42.5mm)
mec.MecanumWheel().rotate(x: 90deg).at(x: 15mm, y: 40mm, z: 30mm)
ttw.TTWheel65mm().rotate(x: 90deg).at(x: 85mm, y: 40mm, z: 32.5mm)
trk.RubberTrack().at(x: -10mm, y: -35mm, z: 0mm)
cst.BallCaster().at(x: 108mm, y: -35mm, z: 21mm)`,
    },
    {
      id: 'platforms',
      title: 'Platforms',
      prefix: 'platforms',
      desc: 'Printable & reference 2WD, dual-deck 4WD, and tracked tank hulls with universal M3 mounting grids.',
      demo: `import "./platforms/chassis_2wd.forma" as c2
import "./platforms/chassis_4wd.forma" as c4
import "./platforms/tank_chassis.forma" as tk
c4.Chassis4WD(mode: .printable).at(x: -115mm, y: 0mm, z: 0mm)
tk.TankChassis(mode: .printable).at(x: 115mm, y: 0mm, z: 0mm)
c2.Chassis2WD(mode: .printable).at(x: 0mm, y: 145mm, z: 0mm)`,
    },
    {
      id: 'sensors',
      title: 'Sensors',
      prefix: 'sensors',
      desc: 'Ultrasonic distance, IR line-following, 6-DOF IMU, and slotted wheel-odometry optocoupler modules.',
      demo: `import "./sensors/hcsr04.forma" as us
import "./sensors/tcrt5000.forma" as ir
import "./sensors/mpu6050.forma" as imu
import "./sensors/optical_encoder.forma" as enc
us.HCSR04().at(x: -30mm, y: 12mm, z: 6mm)
imu.MPU6050().at(x: 24mm, y: 18mm, z: 0mm)
ir.TCRT5000().at(x: -24mm, y: -22mm, z: 0mm)
enc.OpticalEncoder().at(x: 24mm, y: -22mm, z: 0mm)
enc.EncoderDisc20().at(x: 56mm, y: -22mm, z: 0.9mm)`,
    },
    {
      id: 'power',
      title: 'Power',
      prefix: 'power',
      desc: 'Realistic-mass 18650 battery trays (1S/2S/3S), USB-C Li-ion charger, and step-down DC-DC converters.',
      demo: `import "./power/battery_18650_box.forma" as bat
import "./power/lm2596.forma" as lm
import "./power/tp4056.forma" as tp
import "./power/mini360.forma" as m360
bat.Battery18650Box(spec: bat.box18650_3s).at(x: -24mm, y: 0mm, z: 0mm)
lm.LM2596().at(x: 44mm, y: 18mm, z: 0mm)
tp.TP4056().at(x: 44mm, y: -8mm, z: 0mm)
m360.Mini360().at(x: 44mm, y: -28mm, z: 0mm)`,
    },
    {
      id: 'comms_ui',
      title: 'Comms & UI',
      prefix: 'comms_ui',
      desc: 'Wireless PS2 gamepad receiver, Bluetooth SPP transceiver, and 0.96" SSD1306 OLED display.',
      demo: `import "./comms_ui/ps2_receiver.forma" as ps2
import "./comms_ui/jdy31_bt.forma" as bt
import "./comms_ui/oled_096.forma" as oled
ps2.PS2Receiver().at(x: -30mm, y: 0mm, z: 0mm)
bt.JDY31().at(x: 22mm, y: 16mm, z: 0mm)
oled.OLED096().at(x: 22mm, y: -18mm, z: 0mm)`,
    },
    {
      id: 'manipulators',
      title: 'Manipulators',
      prefix: 'manipulators',
      desc: '2-axis camera/sensor pan-tilt turret and parametric 4-DOF hobby servo robotic arm.',
      demo: `import "./manipulators/arm_4dof.forma" as arm
import "./manipulators/pan_tilt_sg90.forma" as pt
arm.Arm4DOF(mode: .printable).at(x: -45mm, y: 0mm, z: 0mm)
pt.PanTiltSG90(mode: .printable).at(x: 80mm, y: 0mm, z: 0mm)`,
    },
  ];

  for (const cat of ROBO_CATEGORIES) {
    renderRoboticsPng(cat.demo, path.join(ROBO_DIR, `__cat_${cat.id}.forma`), `images/robotics/cat_${cat.id}.png`);
    const playDemo = cat.demo.replace(/import "\.\//g, 'import "libraries/robotics/');
    write(`libraries/robotics/demos/${cat.id}.forma`, playDemo + '\n');
  }

  const featuredCards = `<div class="robotics-featured">${FEATURED_ROBOTS.map((r) => `<div class="item">
  <a class="thumb" href="play.html?robotics=${r.id}"><img src="images/robotics/${r.id}.png" alt="${escapeHtml(r.title)} preview" loading="lazy"></a>
  <div class="meta">
    <h3><a href="play.html?robotics=${r.id}">${escapeHtml(r.title)}</a><span class="badge">${escapeHtml(r.badge)}</span></h3>
    <p>${escapeHtml(r.desc)}</p>
    <div class="card-actions">
      <a href="play.html?robotics=${r.id}">Playground →</a>
    </div>
  </div>
</div>`).join('')}</div>`;

  const catCards = `<div class="gallery" id="robotics-grid">${ROBO_CATEGORIES.map((cat) => {
    const parts = catalog.parts.filter((p) => p.category === cat.prefix || p.category.startsWith(cat.prefix));
    const searchBlob = [cat.title, cat.desc, ...parts.flatMap((p) => [p.id, p.component, ...(p.tags ?? [])])].join(' ').toLowerCase();
    return `<div class="item" data-search="${escapeHtml(searchBlob)}">
  <a class="thumb" href="play.html?robotics=${cat.id}"><img src="images/robotics/cat_${cat.id}.png" alt="${escapeHtml(cat.title)} preview" loading="lazy"></a>
  <div class="meta">
    <h3><a href="#cat-${cat.id}">${escapeHtml(cat.title)}</a><span class="badge">${parts.length} modules</span></h3>
    <p>${escapeHtml(cat.desc)}</p>
    <div class="part-tags">${parts.map((p) => `<span class="part-tag">${escapeHtml(p.component)}</span>`).join('')}</div>
    <div class="card-actions">
      <a href="#cat-${cat.id}">Module table →</a>
      <a href="play.html?robotics=${cat.id}">Playground →</a>
    </div>
  </div>
</div>`;
  }).join('')}</div>`;

  const catTables = ROBO_CATEGORIES.map((cat) => {
    const parts = catalog.parts.filter((p) => p.category === cat.prefix || p.category.startsWith(cat.prefix));
    const rows = parts.map((p) => `<tr>
      <td><code>${escapeHtml(p.component)}</code></td>
      <td><a href="${REPO}/blob/main/libraries/robotics/${escapeHtml(p.file)}"><code>${escapeHtml(p.file)}</code></a></td>
      <td><code>${escapeHtml((p.specs ?? []).join(', '))}</code></td>
      <td>${escapeHtml(String(p.mass_g))} g</td>
    </tr>`).join('');
    return `<h3 id="cat-${cat.id}">${escapeHtml(cat.title)} <span class="badge">${parts.length} modules</span></h3>
  <div class="table-wrap"><table>
    <thead><tr><th>Component</th><th>File</th><th>Default Specs</th><th>Mass</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
  }).join('\n');

  page({
    file: 'robotics.html',
    active: 'robotics.html',
    title: 'Forma robotics library',
    description: '39 parametric DIY & Chinese robotics modules for Forma: motors, servos, motor drivers, ESP32/Arduino controllers, wheels, tracks, platforms, sensors, and power modules.',
    body: `<main class="page">
  <p class="breadcrumb"><a href="libraries.html">← General libraries</a></p>
  <h1>Robotics library <span class="badge">${catalog.parts.length} modules</span></h1>
  <p class="lead">Parametric DIY &amp; Chinese robotics modules across 9 categories — each exposing a unified <code>mode: .visual | .cutout | .collision</code> contract plus real mass, mounting holes, and actuator specs for 3D printing and terrain simulation.</p>

  <h2>How to import</h2>
  <p>Import any module from <code>libraries/robotics/</code> with a namespace, position it with <code>.rotate()</code> / <code>.at()</code>, and assign hardware to a non-exported layer:</p>
${code(`import "libraries/robotics/actuators/dc_gearmotors/jga25_370.forma" as motor
import "libraries/robotics/controllers/esp32_devkit.forma" as esp
import "libraries/robotics/power/battery_18650_box.forma" as bat

let hw = Layer("Hardware", export: false)
motor.JGA25Motor().rotate(z: 90deg).at(y: 74mm, z: 32mm).layer(hw)
bat.Battery18650Box(spec: bat.box18650_3s).at(z: 5mm).layer(hw)
esp.ESP32DevKit().at(z: 30mm).layer(hw)`)}
  <p class="muted">AI assistants can search all ${catalog.parts.length} modules in one read via <a href="${REPO}/blob/main/libraries/robotics/catalog.json"><code>libraries/robotics/catalog.json</code></a>.</p>

  <h2>Featured robot assemblies</h2>
  ${featuredCards}

  <div class="robotics-bar">
    <h2>Module categories</h2>
    <input id="robotics-filter" class="robotics-search" type="search" placeholder="Filter parts (e.g. esp32, servo, wheel)..." aria-label="Filter robotics modules">
  </div>
  ${catCards}

  <h2>Full catalog reference</h2>
  ${catTables}
</main>`,
    scripts: `<script>
const f = document.getElementById('robotics-filter');
if (f) f.addEventListener('input', () => {
  const q = f.value.trim().toLowerCase();
  document.querySelectorAll('#robotics-grid .item').forEach((el) => {
    el.hidden = Boolean(q && !(el.dataset.search || '').includes(q));
  });
});
</script>`,
  });
}

// ---- CLI & VSCode screenshots (rendered from real engine output) ------------------------------------

const piBuilt = core.build({ host: diskHost, file: path.join(ROOT, 'examples/raspberry_pi_case.forma').replace(/\\/g, '/') });
const piPngB64 = Buffer.from(renderPreviewPng(piBuilt.polys, 640, 480)).toString('base64');
const piRep = piBuilt.report;
const [piX, piY, piZ] = piRep.size_mm;

write('images/cli-usage.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1040 460" width="1040" height="460">
  <defs>
    <clipPath id="previewClip"><rect x="652" y="64" width="364" height="273" rx="8"/></clipPath>
  </defs>
  <rect width="1040" height="460" rx="12" fill="#14171c"/>
  <rect width="1040" height="36" rx="12" fill="#1d222a"/>
  <rect y="24" width="1040" height="12" fill="#1d222a"/>
  <circle cx="20" cy="18" r="5.5" fill="#ff5f56"/>
  <circle cx="38" cy="18" r="5.5" fill="#ffbd2e"/>
  <circle cx="56" cy="18" r="5.5" fill="#27c93f"/>
  <text x="520" y="22" text-anchor="middle" fill="#8b949e" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="12">Terminal — forma CLI</text>

  <g font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="13.5">
    <text x="24" y="68" fill="#5cc98a">$</text>
    <text x="40" y="68" fill="#e6edf3">forma examples/raspberry_pi_case.forma --export-layers out/ -o .3mf --preview pi.png</text>

    <text x="24" y="102" fill="#5cc98a" font-weight="700">✓ examples/raspberry_pi_case.forma</text>
    <text x="38" y="126" fill="#8b949e">size:      <tspan fill="#e6edf3">${piX.toFixed(1)} × ${piY.toFixed(1)} × ${piZ.toFixed(1)} mm</tspan></text>
    <text x="38" y="148" fill="#8b949e">volume:    <tspan fill="#e6edf3">${(piRep.volume_mm3 / 1000).toFixed(1)} cm³</tspan></text>
    <text x="38" y="170" fill="#8b949e">triangles: <tspan fill="#e6edf3">${piRep.triangles}</tspan>   <tspan fill="#6e7681">(${piRep.seconds.toFixed(2)}s)</tspan></text>
    <text x="38" y="192" fill="#8b949e">closed:    <tspan fill="#5cc98a">yes (watertight)</tspan></text>
    <text x="38" y="214" fill="#8b949e">layers:    <tspan fill="#79b8ff">Base</tspan>, <tspan fill="#79b8ff">Lid</tspan>, <tspan fill="#e3b341">Board [no-export]</tspan></text>
    <text x="38" y="236" fill="#8b949e">wrote:     <tspan fill="#ff8a3d">out/raspberry_pi_case_Base.3mf</tspan></text>
    <text x="38" y="258" fill="#8b949e">wrote:     <tspan fill="#ff8a3d">out/raspberry_pi_case_Lid.3mf</tspan></text>
    <text x="38" y="280" fill="#8b949e">preview:   <tspan fill="#79b8ff">pi.png</tspan></text>

    <text x="24" y="324" fill="#5cc98a">$</text>
    <text x="40" y="324" fill="#e6edf3">forma --list-std</text>
    <text x="24" y="348" fill="#9ad07a">import "std/fasteners.forma"</text>
    <text x="24" y="368" fill="#9ad07a">import "std/joints.forma"</text>
    <text x="24" y="388" fill="#9ad07a">import "std/enclosures.forma"</text>
    <text x="24" y="408" fill="#9ad07a">import "std/electronics.forma"   <tspan fill="#6e7681">... +4 more (mechanics, threads, gridfinity, patterns)</tspan></text>
  </g>

  <rect x="652" y="64" width="364" height="273" rx="8" fill="#eef0ed" stroke="#30363d"/>
  <image x="652" y="64" width="364" height="273" href="data:image/png;base64,${piPngB64}" clip-path="url(#previewClip)"/>
  <text x="834" y="358" text-anchor="middle" fill="#8b949e" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">Generated 4-view PNG preview (pi.png)</text>
</svg>`);

write('images/vscode-preview.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 560" width="1100" height="560">
  <defs>
    <clipPath id="vsPreviewClip"><rect x="642" y="102" width="438" height="332" rx="6"/></clipPath>
  </defs>
  <!-- Window frame -->
  <rect width="1100" height="560" rx="12" fill="#1e1e1e"/>
  <!-- Title bar -->
  <rect width="1100" height="34" rx="12" fill="#2d2d2d"/>
  <rect y="22" width="1100" height="12" fill="#2d2d2d"/>
  <circle cx="18" cy="17" r="5.5" fill="#ff5f56"/>
  <circle cx="36" cy="17" r="5.5" fill="#ffbd2e"/>
  <circle cx="54" cy="17" r="5.5" fill="#27c93f"/>
  <text x="550" y="21" text-anchor="middle" fill="#cccccc" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">raspberry_pi_case.forma — formacad — Visual Studio Code</text>

  <!-- Activity bar -->
  <rect x="0" y="34" width="44" height="502" fill="#252526"/>
  <rect x="0" y="44" width="2" height="30" fill="#e8661c"/>
  <rect x="13" y="50" width="18" height="18" rx="3" fill="none" stroke="#cccccc" stroke-width="1.6"/>
  <circle cx="22" cy="100" r="7" fill="none" stroke="#858585" stroke-width="1.6"/>
  <rect x="14" y="132" width="16" height="16" rx="2" fill="none" stroke="#858585" stroke-width="1.6"/>

  <!-- Explorer sidebar -->
  <rect x="44" y="34" width="164" height="502" fill="#252526"/>
  <line x1="208" y1="34" x2="208" y2="536" stroke="#333333"/>
  <text x="58" y="56" fill="#bbbbbb" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" font-weight="600" letter-spacing="0.6">EXPLORER</text>
  <g font-family="ui-sans-serif,system-ui,sans-serif" font-size="12.5">
    <text x="58" y="80" fill="#cccccc">▾ examples</text>
    <text x="72" y="102" fill="#9cdcfe">gridfinity_bin.forma</text>
    <text x="72" y="122" fill="#9cdcfe">keycap.forma</text>
    <rect x="44" y="130" width="164" height="22" fill="#37373d"/>
    <text x="72" y="145" fill="#ffffff" font-weight="600">raspberry_pi_case.forma</text>
    <text x="72" y="168" fill="#9cdcfe">pencil_cup.forma</text>
    <text x="58" y="196" fill="#cccccc">▾ std</text>
    <text x="72" y="218" fill="#858585">fasteners.forma</text>
    <text x="72" y="238" fill="#858585">mechanics.forma</text>
    <text x="72" y="258" fill="#858585">threads.forma</text>
  </g>

  <!-- Editor tab bar -->
  <rect x="208" y="34" width="420" height="32" fill="#252526"/>
  <rect x="208" y="34" width="190" height="32" fill="#1e1e1e"/>
  <rect x="208" y="34" width="190" height="2" fill="#e8661c"/>
  <text x="224" y="54" fill="#ffffff" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">raspberry_pi_case.forma</text>

  <!-- Code editor content -->
  <g font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="12.5">
    <text x="220" y="92" fill="#5a5a5a"> 1</text><text x="246" y="92" fill="#6a9955">// Raspberry Pi 4/5 ventilated enclosure</text>
    <text x="220" y="112" fill="#5a5a5a"> 2</text><text x="246" y="112"><tspan fill="#c586c0">import</tspan> <tspan fill="#ce9178">"std/electronics.forma"</tspan> <tspan fill="#c586c0">as</tspan> <tspan fill="#d4d4d4">elec</tspan></text>
    <text x="220" y="132" fill="#5a5a5a"> 3</text><text x="246" y="132"><tspan fill="#569cd6">param</tspan> <tspan fill="#d4d4d4">wall = </tspan><tspan fill="#b5cea8">2.4mm</tspan> <tspan fill="#c586c0">in</tspan> <tspan fill="#b5cea8">1.6mm...4mm</tspan></text>
    <text x="220" y="152" fill="#5a5a5a"> 4</text><text x="246" y="152"><tspan fill="#569cd6">param</tspan> <tspan fill="#d4d4d4">ventSlots = </tspan><tspan fill="#b5cea8">8</tspan> <tspan fill="#c586c0">in</tspan> <tspan fill="#b5cea8">0...14</tspan></text>
    <text x="220" y="172" fill="#5a5a5a"> 5</text>
    <text x="220" y="192" fill="#5a5a5a"> 6</text><text x="246" y="192"><tspan fill="#569cd6">let</tspan> <tspan fill="#d4d4d4">baseLayer = </tspan><tspan fill="#4ec9b0">Layer</tspan><tspan fill="#d4d4d4">(</tspan><tspan fill="#ce9178">"Base"</tspan><tspan fill="#d4d4d4">, </tspan><tspan fill="#9cdcfe">color:</tspan> <tspan fill="#dcdcaa">.blue</tspan><tspan fill="#d4d4d4">)</tspan></text>
    <text x="220" y="212" fill="#5a5a5a"> 7</text><text x="246" y="212"><tspan fill="#569cd6">let</tspan> <tspan fill="#d4d4d4">lidLayer  = </tspan><tspan fill="#4ec9b0">Layer</tspan><tspan fill="#d4d4d4">(</tspan><tspan fill="#ce9178">"Lid"</tspan><tspan fill="#d4d4d4">,  </tspan><tspan fill="#9cdcfe">color:</tspan> <tspan fill="#dcdcaa">.orange</tspan><tspan fill="#d4d4d4">)</tspan></text>
    <text x="220" y="232" fill="#5a5a5a"> 8</text><text x="246" y="232"><tspan fill="#569cd6">let</tspan> <tspan fill="#d4d4d4">board = </tspan><tspan fill="#d4d4d4">elec.</tspan><tspan fill="#4ec9b0">RaspberryPiBoard</tspan><tspan fill="#d4d4d4">()</tspan></text>
    <text x="220" y="252" fill="#5a5a5a"> 9</text><text x="246" y="252"><tspan fill="#d4d4d4">    .</tspan><tspan fill="#dcdcaa">layer</tspan><tspan fill="#d4d4d4">(.</tspan><tspan fill="#dcdcaa">reference</tspan><tspan fill="#d4d4d4">)</tspan></text>
    <text x="220" y="272" fill="#5a5a5a">10</text>
    <text x="220" y="292" fill="#5a5a5a">11</text><text x="246" y="292"><tspan fill="#4ec9b0">Union</tspan> <tspan fill="#d4d4d4">{</tspan></text>
    <text x="220" y="312" fill="#5a5a5a">12</text><text x="246" y="312"><tspan fill="#d4d4d4">    base.</tspan><tspan fill="#dcdcaa">layer</tspan><tspan fill="#d4d4d4">(baseLayer)</tspan></text>
    <text x="220" y="332" fill="#5a5a5a">13</text><text x="246" y="332"><tspan fill="#d4d4d4">    lid.</tspan><tspan fill="#dcdcaa">layer</tspan><tspan fill="#d4d4d4">(lidLayer)</tspan></text>
    <text x="220" y="352" fill="#5a5a5a">14</text><text x="246" y="352"><tspan fill="#d4d4d4">    board</tspan></text>
    <text x="220" y="372" fill="#5a5a5a">15</text><text x="246" y="372"><tspan fill="#d4d4d4">}</tspan></text>
  </g>

  <!-- Autocomplete popup hint -->
  <rect x="294" y="336" width="236" height="84" rx="5" fill="#252526" stroke="#454545"/>
  <rect x="295" y="337" width="234" height="22" rx="4" fill="#094771"/>
  <g font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="11.5">
    <text x="306" y="352" fill="#ffffff">layer(.default | .reference)</text>
    <text x="306" y="373" fill="#cccccc">fillet(r:, edges:)</text>
    <text x="306" y="393" fill="#cccccc">chamfer(size:, edges:)</text>
    <text x="306" y="413" fill="#cccccc">resize(x:, y:, z:, auto:)</text>
  </g>

  <!-- Problems panel -->
  <line x1="208" y1="454" x2="628" y2="454" stroke="#333333"/>
  <text x="222" y="474" fill="#cccccc" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" font-weight="600">PROBLEMS  <tspan fill="#5cc98a">0</tspan>     OUTPUT     TERMINAL</text>
  <text x="222" y="500" fill="#858585" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">No problems have been detected in raspberry_pi_case.forma.</text>

  <!-- Vertical split -->
  <line x1="628" y1="34" x2="628" y2="536" stroke="#333333"/>

  <!-- Right pane: Forma 3D Preview Webview -->
  <rect x="629" y="34" width="471" height="32" fill="#252526"/>
  <rect x="629" y="34" width="162" height="32" fill="#1e1e1e"/>
  <rect x="629" y="34" width="162" height="2" fill="#e8661c"/>
  <text x="644" y="54" fill="#ffffff" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">Forma 3D Preview</text>

  <!-- Preview toolbar -->
  <rect x="629" y="66" width="471" height="30" fill="#252526"/>
  <g font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5">
    <rect x="640" y="71" width="34" height="20" rx="4" fill="#3a3d41"/><text x="657" y="85" text-anchor="middle" fill="#fff">Iso</text>
    <rect x="679" y="71" width="44" height="20" rx="4" fill="#3a3d41"/><text x="701" y="85" text-anchor="middle" fill="#fff">Front</text>
    <rect x="728" y="71" width="44" height="20" rx="4" fill="#3a3d41"/><text x="750" y="85" text-anchor="middle" fill="#fff">Right</text>
    <rect x="777" y="71" width="36" height="20" rx="4" fill="#3a3d41"/><text x="795" y="85" text-anchor="middle" fill="#fff">Top</text>
    <rect x="818" y="71" width="32" height="20" rx="4" fill="#3a3d41"/><text x="834" y="85" text-anchor="middle" fill="#fff">Fit</text>
    <rect x="928" y="71" width="76" height="20" rx="4" fill="#e8661c"/><text x="966" y="85" text-anchor="middle" fill="#fff">Export STL</text>
    <rect x="1010" y="71" width="78" height="20" rx="4" fill="#3a3d41"/><text x="1049" y="85" text-anchor="middle" fill="#fff">Export 3MF</text>
  </g>

  <!-- Embedded real 3D preview -->
  <rect x="642" y="102" width="438" height="332" rx="6" fill="#eef0ed"/>
  <image x="642" y="102" width="438" height="332" href="data:image/png;base64,${piPngB64}" clip-path="url(#vsPreviewClip)"/>

  <!-- Layer pills -->
  <rect x="629" y="446" width="471" height="34" fill="#1e1e1e"/>
  <line x1="629" y1="446" x2="1100" y2="446" stroke="#333333"/>
  <g font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5">
    <rect x="642" y="453" width="66" height="20" rx="10" fill="#252526" stroke="#444"/><circle cx="654" cy="463" r="4" fill="#3a78c9"/><text x="664" y="467" fill="#e0e0e0">Base</text>
    <rect x="716" y="453" width="58" height="20" rx="10" fill="#252526" stroke="#444"/><circle cx="728" cy="463" r="4" fill="#e8661c"/><text x="738" y="467" fill="#e0e0e0">Lid</text>
    <rect x="782" y="453" width="72" height="20" rx="10" fill="#252526" stroke="#444"/><circle cx="794" cy="463" r="4" fill="#3fa34d"/><text x="804" y="467" fill="#e0e0e0">Board</text>
  </g>

  <!-- Preview stats bar -->
  <rect x="629" y="480" width="471" height="56" fill="#252526"/>
  <line x1="629" y1="480" x2="1100" y2="480" stroke="#333333"/>
  <text x="642" y="504" fill="#cccccc" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="11.5">${piX.toFixed(1)} × ${piY.toFixed(1)} × ${piZ.toFixed(1)} mm   ${(piRep.volume_mm3 / 1000).toFixed(1)} cm³   ${piRep.triangles.toLocaleString('en')} tris   <tspan fill="#5cc98a">✓ watertight</tspan></text>

  <!-- VSCode status bar -->
  <rect y="536" width="1100" height="24" rx="0" fill="#007acc"/>
  <text x="14" y="552" fill="#ffffff" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5">main   Forma CAD ${pkg.version}   Ln 13, Col 24   UTF-8   Forma</text>
</svg>`);

// ---- CLI page ----------------------------------------------------------------------------------------

page({
  file: 'cli.html', title: 'Forma CLI — Command line & Node API',
  description: 'Install and use the Forma CLI from npm (STL, 3MF, GLB/glTF, SVG, DXF, PDF, layers, animation frames, 4-view PNG previews, watch mode, and JSON reports).',
  body: `<main class="page narrow">
  <h1>Command line (CLI)</h1>
  <p class="lead">Build, validate, and export <code>.forma</code> models from your terminal, scripts, and CI pipelines.
  Needs <a href="https://nodejs.org">Node.js</a> 22.3 or newer.</p>

  <figure class="shot">
    <img src="images/cli-usage.svg" alt="Forma CLI exporting multi-layer 3MF files and rendering a 4-view PNG preview">
    <figcaption>Exporting every layer to separate <code>.3mf</code> files and rendering a 4-view PNG preview in a single command.</figcaption>
  </figure>

  <h2 id="install">Install</h2>
  <p>Install globally from <a href="https://www.npmjs.com/package/formacad">npm</a>, or run directly with <code>npx</code>:</p>
${shell(`npm install -g formacad        # installs the 'forma' command globally
# or run without installing:
npx formacad model.forma`)}

  <h2 id="usage">Common commands</h2>
${shell(`forma model.forma                                    # → model.stl
forma model.forma -o out/model.3mf                   # → 3MF with colours (or .glb / .gltf)
forma plate.forma -o out/plate.svg                   # → 2D SVG (or .dxf / 1:1 .pdf) in mm
forma case.forma --export-layers out/ -o .3mf        # → one file per layer
forma model.forma --preview out.png --preview-size 1200x900
forma model.forma --preview top.png --preview-view top --preview-grid --preview-axes
forma gear.forma --animate frames/ --frames 36       # → numbered PNG frames for .animate() params
forma cup.forma -D height=120mm --watch              # rebuild on file save
forma --list-std                                     # list built-in std/*.forma libraries
forma convert box.scad --units mm                    # OpenSCAD → box.forma
forma model.forma --check --inspect                  # floating parts, collisions, missed cuts, overhang
forma cup.forma --check --sweep                      # try param combinations, show which break
forma box.forma --preview cut.png --preview-section z=5 --preview-edges
forma mcp --root .                                   # run MCP server over stdio for AI assistants`)}

  <h2 id="convert">Converting OpenSCAD models</h2>
  <p><code>forma convert model.scad</code> writes <code>model.forma</code> next to the file (or <code>-o out.forma</code>).
  Files the model includes or uses are read from its folder; MCAD is downloaded. <code>--units mm|cm|inch</code> says what units
  the model was designed in, <code>--segments keep|quality</code> keeps the file's <code>$fn</code> or lets Forma's quality decide (a small <code>$fn</code> of 3 to 12, like a hexagon, is always kept),
  and <code>--json</code> prints the result with every warning and error. When a model can't be converted, every reason is
  printed with its line. The same converter runs on the <a href="openscad.html">OpenSCAD page</a> of the website.</p>

  <h2 id="options">All options</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Option</th><th>What it does</th></tr></thead>
    <tbody>
      <tr><td><code>-o, --output PATH</code></td><td>Output path: <code>.stl</code>, <code>.3mf</code> (with colours), <code>.glb</code>, <code>.gltf</code>, <code>.svg</code>, <code>.dxf</code>, or <code>.pdf</code> (default: <code>.stl</code> next to source; creates parent folders)</td></tr>
      <tr><td><code>-D name=value</code></td><td>Override a <code>param</code> (e.g. <code>-D height=120mm</code>); repeat for several</td></tr>
      <tr><td><code>--quality draft|normal|fine</code></td><td>Smoothness of curved shapes (default: <code>normal</code>)</td></tr>
      <tr><td><code>--layer NAME</code></td><td>Export only the named layer (e.g. <code>--layer Lid</code>)</td></tr>
      <tr><td><code>--export-layers DIR</code></td><td>Export every exportable layer to <code>DIR/&lt;stem&gt;_&lt;layer&gt;.&lt;ext&gt;</code> (combine with <code>-o .3mf</code> for 3MF)</td></tr>
      <tr><td><code>--preview PNG</code></td><td>Write a PNG preview (default: 4-view 3D, Front, Right, Top)</td></tr>
      <tr><td><code>--preview-size WxH</code></td><td>Preview PNG size in pixels (default: <code>800x600</code>)</td></tr>
      <tr><td><code>--preview-view VIEW</code></td><td>View preset: <code>4view</code>, <code>iso</code>, <code>iso_back</code>, <code>front</code>, <code>back</code>, <code>left</code>, <code>right</code>, <code>top</code>, <code>bottom</code></td></tr>
      <tr><td><code>--preview-camera X,Y,Z</code></td><td>Custom camera eye position in mm (also <code>--preview-target</code>, <code>--preview-projection</code>, <code>--preview-fov</code>, <code>--preview-zoom</code>)</td></tr>
      <tr><td><code>--preview-grid</code> / <code>--preview-axes</code></td><td>Draw Z-buffered XY build-plate grid (optional <code>--preview-grid-step MM</code>), RGB axes, custom <code>--preview-bg #hex</code>, or <code>--preview-no-labels</code></td></tr>
      <tr><td><code>--preview-section A=MM</code></td><td>Cut the preview with a plane, e.g. <code>z=5</code> or <code>x=0:above</code>; the cut face is a solid red-orange cap</td></tr>
      <tr><td><code>--preview-edges</code> / <code>--preview-ao</code> / <code>--preview-dims</code></td><td>Draw sharp edges and silhouettes, shade cavities, print the size in mm</td></tr>
      <tr><td><code>--preview-highlight</code></td><td>Mark <code>--inspect</code> problems: floating bodies red, collision boxes orange, cutters that miss magenta</td></tr>
      <tr><td><code>--inspect</code></td><td>Geometry checks for printing: bodies, floating parts, collisions, Union edge contacts, Difference cutters that miss, overhang, build-plate contact</td></tr>
      <tr><td><code>--sweep</code> / <code>--sweep-max N</code></td><td>Build combinations of the param ranges, choices and booleans (up to 200, or N) with the <code>--inspect</code> checks and show the values that break the model; exit code 1 when a combination does not build</td></tr>
      <tr><td><code>--animate DIR</code></td><td>Render animated <code>.animate()</code> params as numbered PNG frames (<code>DIR/frame_000.png</code>…)</td></tr>
      <tr><td><code>--frames N</code></td><td>Override frame count for <code>--animate</code> (2..600)</td></tr>
      <tr><td><code>forma mcp [--root DIR] [--timeout S]</code></td><td>Start the built-in Model Context Protocol (MCP) stdio server for AI assistants (<a href="ai.html#mcp">setup →</a>)</td></tr>
      <tr><td><code>-w, --watch</code></td><td>Rebuild automatically whenever a <code>.forma</code> file in the folder changes</td></tr>
      <tr><td><code>--list-std</code></td><td>List all 8 built-in <code>std/*.forma</code> standard libraries (supports <code>--json</code>)</td></tr>
      <tr><td><code>--check</code></td><td>Validate the model without writing output files</td></tr>
      <tr><td><code>--json</code></td><td>Machine-readable JSON report: size, bbox, volume, closed mesh, layers, params, errors</td></tr>
      <tr><td><code>-v, --version</code></td><td>Print the Forma version and exit</td></tr>
    </tbody>
  </table></div>

  <h2 id="json">JSON report (CI &amp; AI)</h2>
${shell((() => {
  const r = core.build({ host: new core.MemoryHost({ '/project/pencil_cup.forma': read('examples/pencil_cup.forma') }, '/project/'), file: '/project/pencil_cup.forma' }).report;
  const shown = { ok: r.ok, file: 'examples/pencil_cup.forma', size_mm: r.size_mm, volume_mm3: r.volume_mm3, triangles: r.triangles,
    watertight: r.watertight, open_edges: r.open_edges, params: r.params, log: r.log };
  return '$ forma examples/pencil_cup.forma --check --json\n' + prettyJson(shown);
})())}
  <p>The exit code is <code>0</code> on success and <code>1</code> on an error, so the CLI works in scripts and CI.</p>

  <h2 id="js-api">JavaScript / TypeScript API</h2>
  <p>You can also embed the Forma engine directly in Node.js scripts or tools:</p>
${shell(`npm install formacad`)}
${shell(`import { build, MemoryHost, stlBytes } from 'formacad';

const host = new MemoryHost({ '/main.forma': 'Sphere(r: 10mm)' });
const { report, polys } = build({ host, file: '/main.forma' });
if (report.ok) fs.writeFileSync('sphere.stl', stlBytes(polys));`)}
  <p>Looking for editor integration? See <a href="vscode.html">Forma for VSCode →</a></p>
</main>`,
});

// ---- VSCode page -------------------------------------------------------------------------------------

page({
  file: 'vscode.html', title: 'Forma for Visual Studio Code',
  description: 'Syntax highlighting, live inline diagnostics, autocompletion, 3D WebGL preview panel, and export for Forma (.forma) in VSCode.',
  body: `<main class="page narrow">
  <h1>Forma for Visual Studio Code</h1>
  <p class="lead">Edit <code>.forma</code> files in VSCode with syntax highlighting, live errors as you type,
  autocompletion for shapes and <code>std/*.forma</code> libraries, and a live 3D WebGL preview side panel.</p>

  <figure class="shot">
    <img src="images/vscode-preview.svg" alt="Forma CAD extension in Visual Studio Code with syntax highlighting, autocompletion, and live 3D preview panel">
    <figcaption>Forma CAD in VSCode: syntax highlighting, autocompletion, zero-error Problems panel, and live multi-layer 3D preview side-by-side.</figcaption>
  </figure>

  <h2>Features</h2>
  <div class="features">
    <div class="card"><span class="icon">🎨</span><h3>Syntax highlighting</h3><p>Dedicated TextMate grammar for <code>.forma</code>: units (<code>10mm</code>, <code>45deg</code>), shapes, methods, named labels, and <code>\\(...)</code> interpolation.</p></div>
    <div class="card"><span class="icon">⚡</span><h3>Live diagnostics</h3><p>Errors and <em>"did you mean"</em> hints appear inline and in the Problems panel as you type — powered directly by <code>packages/core</code>.</p></div>
    <div class="card"><span class="icon">🧊</span><h3>3D WebGL preview</h3><p>Run <strong>Forma: Open 3D Preview</strong> to orbit, zoom, toggle layers, inspect dimensions, and export STL, 3MF, GLB, or 1:1 PDF without leaving VSCode.</p></div>
  </div>

  <h2 id="install">Build &amp; install</h2>
  <p>The extension lives in <code>packages/vscode/</code> in the repository:</p>
${shell(`git clone ${REPO}.git && cd formacad
npm install && npm run build && npm run build:vscode
cd packages/vscode && npx @vscode/vsce package   # creates forma-vscode-${pkg.version}.vsix`)}
  <p>Install the generated <code>.vsix</code> via <strong>Extensions → … → Install from VSIX</strong>, or open <code>packages/vscode</code> in VSCode and press <kbd>F5</kbd> to launch a development window.</p>

  <h2>Commands &amp; settings</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Command</th><th>What it does</th></tr></thead>
    <tbody>
      <tr><td><code>Forma: Open 3D Preview</code></td><td>Open the interactive WebGL 3D preview side panel (also available via the editor title-bar icon)</td></tr>
      <tr><td><code>Forma: Export STL</code></td><td>Export the active <code>.forma</code> model to binary STL</td></tr>
      <tr><td><code>Forma: Export 3MF (with colours)</code></td><td>Export multi-colour 3MF for PrusaSlicer / Bambu Studio</td></tr>
      <tr><td><code>Forma: Export GLB (glTF 2.0)</code></td><td>Export binary glTF 2.0 mesh with colours for Blender &amp; web</td></tr>
      <tr><td><code>Forma: Export 2D SVG</code> / <code>DXF</code> / <code>PDF</code></td><td>Export 2D outlines or projected silhouettes in mm (1:1 scale)</td></tr>
    </tbody>
  </table></div>
  <p>Settings: <code>forma.quality</code> (<code>draft</code> | <code>normal</code> | <code>fine</code>) and <code>forma.autoRebuild</code> (<code>true</code> by default).</p>

  <h2 id="tasks">Lightweight task setup (without the extension)</h2>
  <p>If you only want a keyboard shortcut with the <a href="cli.html">Forma CLI</a>, associate <code>*.forma</code> with Swift in <code>settings.json</code> and add this task to <code>.vscode/tasks.json</code> (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>):</p>
${shell(`{
  "version": "2.0.0",
  "tasks": [{
    "label": "Forma: build current file",
    "type": "shell",
    "command": "forma",
    "args": ["\${file}"],
    "group": { "kind": "build", "isDefault": true },
    "problemMatcher": {
      "owner": "forma",
      "fileLocation": ["autoDetect", "\${workspaceFolder}"],
      "pattern": {
        "regexp": "^(.*):(\\\\d+):(\\\\d+): error: (.*)$",
        "file": 1, "line": 2, "column": 3, "message": 4
      }
    }
  }]
}`)}
</main>`,
});

// Keep tools.html as a hub page so existing links never 404
page({
  file: 'tools.html', active: 'cli.html', title: 'Forma tools — CLI and VSCode',
  description: 'Use Forma from the command line (CLI) or in Visual Studio Code.',
  body: `<main class="page narrow">
  <h1>Tools</h1>
  <p class="lead">The Tools section is now split into two dedicated guides:</p>
  <div class="features">
    <a class="card" href="cli.html"><span class="icon">💻</span><h3>Command line (CLI)</h3><p>Install from npm, export STL/3MF/GLB/glTF/SVG/DXF/PDF, batch-export layers, render 4-view PNGs &amp; animation frames, and use the JS/TS API.</p></a>
    <a class="card" href="vscode.html"><span class="icon">🧩</span><h3>Visual Studio Code</h3><p>Syntax highlighting, live diagnostics, autocompletion, and an interactive 3D WebGL preview panel.</p></a>
  </div>
</main>`,
});

// ---- AI page and llms.txt --------------------------------------------------------------------------

const languageMd = read('docs/language.md');
write('llms.txt', `# Forma

> Forma is a Swift-style language for 3D-printable models powered by TypeScript + Manifold WASM.
> A .forma file describes a part with 3D/2D shapes (Sphere, Box, Cylinder, Cone, Torus, Polyhedron,
> Surface, Loft, Circle, Rect, Polygon, Text + Font), checked units (mm, deg), booleans (Union, Difference,
> Intersection, Hull, Minkowski), fillets/chamfers, .shell(), .sweep(path:), alignment helpers (.align/.above),
> layers, bounded & animatable params, deterministic Random(seed:), structs, list/string helpers, type checks,
> and 8 built-in standard libraries (std/*.forma). Imports: STL, OBJ (+MTL), 3MF, SVG, DXF, PNG/DAT.
> Outputs: STL, 3MF (with colours), glTF/GLB, 2D SVG/DXF/1:1 PDF, 4-view PNG previews, and --animate PNG frames.

Engine and examples: ${REPO}
Playground (runs in the browser): play.html
Standard libraries reference: libraries.html

How to check a model (install with \`npm install -g formacad\` or run via \`npx formacad\`):
- \`forma model.forma --check --json\` prints a JSON report.
  \`"ok": true\` with \`"watertight": true\` means the model built a closed watertight mesh (0 open edges; still check overhangs, wall thickness, and bed contact in your slicer); otherwise \`"error"\`
  holds \`message\`, \`line\` and \`column\`. Fix the code and run the check again.
- \`forma model.forma --check --inspect --json\` adds an \`inspect\` block: separate \`bodies\`, \`floating\` parts,
  \`intersections\` (separate shapes or layers that collide; overlap inside a Union is fine and not reported),
  \`union_issues\` (parts that only touch at an edge, or hang in the air), \`noop_differences\` (a cutter that removes
  nothing), \`overhang_pct\`, \`bridge_area_mm2\`, \`plate_contact_mm2\` and plain-language \`warnings\`. Fix every warning.
- \`forma model.forma --check --sweep --json\` (MCP: \`forma_check\` with \`sweep: true\`) builds combinations of the param ranges,
  choices and booleans and adds a \`sweep\` block: each of its \`problems\` has a \`message\`, the values in \`when\` it was seen,
  and \`examples\` to pass as \`-D\`. Fix the model or narrow the ranges until \`sweep.ok\` is true. Use \`-D\` to hold a param.
- \`forma model.forma --preview out.png\` renders a 4-view PNG (3D, Front, Right, Top)
  for visual inspection; add \`--preview-edges --preview-highlight\`, or \`--preview-section z=5\` to see walls and holes inside.
- MCP: \`forma mcp --root .\` serves the tools \`forma_check\` (with \`inspect\` and \`sweep\`), \`forma_preview\` (\`section\`, \`highlight\`,
  \`dims\`), \`forma_export\`, \`forma_share_link\`, \`forma_convert_scad\`, \`forma_reference\`.
- Errors have \`kind\` (syntax, name, unit, type, geometry, io, timeout), \`hint\` and an \`excerpt\` of the line.
- \`forma --list-std\` lists all built-in \`std/*.forma\` libraries.
- \`forma convert model.scad\` converts an OpenSCAD model to Forma (\`--units mm|cm|inch\`, \`--json\`);
  the website's openscad.html page does the same and opens the result in the playground.

Rules that are easy to get wrong:
- Use named arguments: \`Cylinder(d: 10mm, h: 20mm)\`, not positional values.
- Always write units: \`10mm\`, \`45deg\`. Trigonometry needs angles: \`sin(30deg)\`.
- \`Box\` is centred in X/Y with its bottom at Z = 0; \`Sphere\` and \`Torus\` are centred; \`Cylinder\`/\`Cone\` stand on Z = 0.
- \`.at(x:, y:, z:)\` moves a shape; \`.rotate()\` and \`.scale()\` act around the shape's own origin, in any order.
- 2D shapes (\`Circle\`, \`Rect\`, \`Polygon\`, \`Text\`) must become 3D with \`.extrude(height:)\`, \`.revolve()\`, \`.sweep(path:)\`, or \`Loft { ... }\` before printing (or export directly to \`.svg\`, \`.dxf\`, or 1:1 \`.pdf\`).
- Alignment helpers: \`.above(base, gap: 1mm)\`, \`.below()\`, \`.leftOf()\`, \`.rightOf()\`, \`.inFrontOf()\`, \`.behind()\`, and \`.align(x: .center, y: .front, z: .top, to: base)\` avoid manual \`.bbox\` math.
- Hollowing 3D solids: \`.shell(wall: 2mm, open: .top)\` (supports \`.top\`, \`.bottom\`, \`.front\`, \`.back\`, \`.left\`, \`.right\`, or a list).
- Organic transitions & tubes: \`Loft(height: 60mm, smooth: true) { Circle(d: 40mm); Rect(size: 20mm); Circle(d: 15mm) }\`, \`Circle(d: 8mm).sweep(path: ..., smooth: true)\`, and curve builders \`Helix(r:, pitch:, turns:)\`, \`Bezier(points:)\`, \`Spline(points:, closed:)\`.
- First-class closures: \`let ease = { t in t * t * (3 - 2 * t) }\` — callable as \`ease(0.5)\`, passable to functions and \`.map()\`/\`.filter()\`, checked with \`isFunction()\`.
- Affine matrices: \`.transform(matrix:)\` takes a 3×4 or 4×4 matrix (with \`Length\` in column 4) for shear, skew, or reflection.
- List & string helpers: \`.map\`, \`.filter\`, \`.contains\`, \`.firstIndex(of:)\` / \`.firstIndex { ... }\`, \`.find(default:) { ... }\`, \`.reverse()\`, \`.sort()\` / \`.sort { a, b in ... }\`, \`.reduce(init) { acc, x in ... }\`, \`.join()\`, \`chr(65)\`, \`ord("A")\`.
- Type checks: \`typeOf(x)\` and predicates \`isNumber\`, \`isLength\`, \`isAngle\`, \`isArea\`, \`isVolume\`, \`isString\`, \`isBool\`, \`isList\`, \`isShape\`.
- \`let\` values cannot be reassigned. \`if\` is a statement (not an expression) — use \`cond ? a : b\` for conditional values.
- \`...\` is an inclusive range (\`1...3\`), NOT a spread operator. Use \`concat(a, b)\` to join lists.
- Single-expression functions return implicitly; multi-statement functions (e.g. with \`assert\` or \`let\`) need explicit \`return\`.
- Bounded parameters: \`param wall = 2mm in 1.2mm...6mm, step: 0.2mm\`, dropdowns \`param style = .round in [.round, .square]\`, and opt-in animation \`param angle = 0deg in 0deg...360deg.animate(duration: 3, loop: .cycle, ease: .linear)\` (Playground Play/Scrub bar and CLI \`--animate DIR --frames N\`).
- Strings support Swift interpolation \`"M\\(size)"\`, \`+\` concatenation, \`.count\`, indexing \`s[0]\`, and \`.replace(regex: "\\\\d+", with: "#")\`.
- Deterministic randomness: \`let rng = Random(seed: 42)\` with unit-aware \`rng.next(in: 2mm...10mm)\`, \`rng.int(in: 1...6)\`, \`rng.bool()\`, \`rng.pick([...])\`, \`rng.list(count: 10, in: 2mm...8mm)\`.
- Custom records: \`struct Spec { w: Length = 10mm; func half() -> Length { w / 2 } }\`, immutable updates via \`s.with(w: 20mm)\`, structural \`==\`.
- Heightmaps / lithophanes / wave surfaces: \`Surface("photo.png", width: 100mm, height: 3mm, base: 0.8mm, invert: true)\` or \`Surface(width: 60mm, depth: 60mm, base: 2mm) { x, y in ... }\`.
- Prefer built-in \`std/*.forma\` libraries over hand-coding gears, threads, screw holes, enclosures, or Gridfinity from scratch.
- Built-in colours: \`.white\`, \`.black\`, \`.red\`, \`.orange\`, \`.yellow\`, \`.green\`, \`.blue\`, \`.purple\`, \`.pink\`, \`.brown\`, \`.gray\`, \`.silver\`, \`.gold\`, or hex \`"#rrggbb"\`.
- Use \`.layer(.reference)\` for non-exported fit-check guides (PCBs, bolts, bearings) and \`Layer("Lid", color: .blue)\` for multi-part models (\`--export-layers DIR\`).

Built-in standard libraries (import with \`import "std/<name>.forma" as <alias>\`):
${STD_DOCS.map((l) => `- \`${l.file}\` (\`${l.alias}\`): ${l.tagline} — ${l.items.map(([sig]) => sig.split('(')[0]).join(', ')}`).join('\n')}

---

${languageMd}
`);

page({
  file: 'ai.html', title: 'Forma for AI assistants',
  description: 'How to let an AI assistant write and check Forma models: a compact reference, llms.txt, 4-view PNG previews and the JSON report.',
  body: `<main class="page narrow">
  <h1>Forma for AI assistants</h1>
  <p class="lead">Forma was designed so that language models can write it well: familiar syntax, named arguments,
  checked units, built-in standard libraries, and errors that say exactly what is wrong and where.</p>

  <h2>1. Give the assistant the reference</h2>
  <p><a href="llms.txt">llms.txt</a> holds the rules that matter most, all 8 built-in <a href="libraries.html">standard libraries</a>,
  and the complete language reference in one plain-text file. Paste it into the conversation, or point an assistant that can browse to its address.</p>
  <p><button class="btn" id="copy-llms">Copy llms.txt to the clipboard</button> <span id="copy-done" class="muted" hidden>Copied.</span></p>

  <h2>2. Ask for a model</h2>
${shell(`Using the Forma language reference above, write a Forma model of a
wall hook for an M6 screw: 40 mm tall, 3 mm thick, rounded corners.
Import std/fasteners.forma for the screw hole, use param with min...max
ranges for the main sizes, and assert that it fits a 200 mm printer.`)}

  <h2>3. Let it check its own work</h2>
  <p>An assistant that can run commands checks the model with the CLI (<code>npm install -g formacad</code> or <code>npx formacad</code>) and can optionally render a 4-view PNG to inspect the geometry visually:</p>
${shell(`forma hook.forma --check --json
forma hook.forma --preview hook.png`)}
  <p>A failed check returns the error with its position, for example:</p>
${shell((() => {
  const r = runEngine('param size = 40mm\n\nDifference {\n    Box(width: size, depth: 3mm, height: size)\n    Cylinder(diameter: 6mm, h: 10mm)\n}');
  return JSON.stringify({ ok: r.ok, error: { message: r.error.message, line: r.error.line, column: r.error.column } }, null, 2);
})())}
  <p>Without command access, paste the code into the <a href="play.html">playground</a>: errors appear
  under the editor with the same wording, ready to copy back to the assistant.</p>

  <h2 id="mcp">4. Or connect the built-in MCP server</h2>
  <p>Forma ships with a zero-dependency <strong>Model Context Protocol (MCP)</strong> server over stdio (<code>forma mcp</code>).
  Once connected, your assistant can validate models, find floating parts, collisions and holes that miss,
  look at PNG previews from any angle (with plane sections and problem highlights),
  export printable files, convert OpenSCAD, and generate live Playground share links automatically.
  Every call runs in a warm worker thread with a time limit, so a model that never finishes cannot hang the assistant.</p>

  <h3>Quick setup</h3>
  <p><strong>Claude Code / terminal agents:</strong></p>
${shell(`claude mcp add forma -- npx -y formacad mcp --root .`)}
  <p><strong>Claude Desktop, Cursor, Windsurf, Antigravity</strong> (or use <code>"servers"</code> in VS Code's <code>.vscode/mcp.json</code>):</p>
${shell(`{
  "mcpServers": {
    "forma": {
      "command": "npx",
      "args": ["-y", "formacad", "mcp", "--root", "/path/to/models"]
    }
  }
}`)}
  <p class="muted"><code>--root</code> limits every read and write to one folder, including <code>import</code>s, <code>Surface</code> images and fonts
  (leave it out to allow any path). <code>--timeout 60</code> changes the 30-second limit per call.
  On Windows, if <code>npx</code> is not found, use <code>"command": "cmd", "args": ["/c", "npx", "-y", "formacad", "mcp"]</code>.
  Claude Desktop can also install the <code>formacad.mcpb</code> bundle from the GitHub release in one click.</p>

  <h3>A good loop for the assistant</h3>
  <ol>
    <li><code>forma_reference</code> with <code>"overview"</code> (and a std library if one fits).</li>
    <li>Write the model, then <code>forma_check</code> with <code>"inspect": true</code>. Fix errors by their <code>line</code>, <code>column</code> and <code>hint</code>, and every warning.</li>
    <li>Give the params ranges and run <code>forma_check</code> with <code>"sweep": true</code> to find the values that break the part.</li>
    <li><code>forma_preview</code> with <code>"highlight": true</code>; add <code>"section": {"axis": "z", "at": 5}</code> to look inside.</li>
    <li><code>forma_export</code> and <code>forma_share_link</code> when it is clean.</li>
  </ol>
  <p>The server also offers this loop as the prompt <code>forma_design_part</code>.</p>

  <h3>Tools</h3>
  <div class="table-wrap"><table>
    <thead><tr><th>Tool</th><th>What it does</th></tr></thead>
    <tbody>
      <tr><td><code>forma_check</code></td><td>Build and validate <code>.forma</code> code or a file; returns exact mm dimensions, bbox, volume, watertightness, params, and errors with <code>kind</code>, <code>line</code>, <code>column</code>, <code>hint</code> and <code>excerpt</code>. <code>inspect: true</code> adds bodies, floating parts, collisions, Union edge contacts, cutters that miss, overhang and build-plate contact. <code>sweep: true</code> (or a number of builds) tries combinations of the param ranges and lists the values that break the model</td></tr>
      <tr><td><code>forma_preview</code></td><td>Render a PNG preview (<code>4view</code> or <code>iso</code>/<code>iso_back</code>/<code>front</code>/<code>back</code>/<code>left</code>/<code>right</code>/<code>top</code>/<code>bottom</code>, <code>camera: {eye, target, up, projection, fov, zoom}</code>, <code>section</code>, <code>highlight</code>, <code>dims</code>, <code>edges</code>, <code>ao</code>, <code>grid</code>, <code>axes</code>) plus the JSON report</td></tr>
      <tr><td><code>forma_export</code></td><td>Write <code>.stl</code>, <code>.3mf</code>, <code>.glb</code>, <code>.gltf</code>, <code>.svg</code>, <code>.dxf</code>, 1:1 <code>.pdf</code>, a preview PNG (<code>preview_path</code>), per-layer files, or animated PNG frames to disk (<code>forma_preview</code> itself is read-only)</td></tr>
      <tr><td><code>forma_share_link</code></td><td>Encode a single- or multi-file project into a live Playground URL with interactive sliders</td></tr>
      <tr><td><code>forma_convert_scad</code></td><td>Convert OpenSCAD <code>.scad</code> code or a file into editable Forma code</td></tr>
      <tr><td><code>forma_reference</code></td><td>Fetch the language cheat sheet or any of the 8 built-in <code>std/*.forma</code> standard libraries</td></tr>
    </tbody>
  </table></div>
</main>
<script>
document.getElementById('copy-llms').onclick = async function () {
  try {
    var text = await (await fetch('llms.txt')).text();
    await navigator.clipboard.writeText(text);
    document.getElementById('copy-done').hidden = false;
  } catch (e) { location.href = 'llms.txt'; }
};
</script>`,
});

// ---- 404 ----------------------------------------------------------------------------------------------

page({
  file: '404.html', active: '', title: 'Page not found — Forma', description: 'Page not found',
  body: `<main class="page narrow"><h1>Page not found</h1><p class="lead">This page does not exist. Try the <a href="./">home page</a> or the <a href="play.html">playground</a>.</p></main>`,
});

// ---- integrity check (no missing previews or broken local links) -------------------------------------

const brokenLinks = [];
for (const f of fs.readdirSync(OUT).filter((n) => n.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(OUT, f), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const u = m[1];
    if (/^(https?:|mailto:|#|\.\.?\/?$)/.test(u)) continue;
    const clean = u.split(/[?#]/)[0];
    if (clean && !fs.existsSync(path.join(OUT, clean))) brokenLinks.push(`${f} -> ${u}`);
  }
}
const missingThumbs = examples.filter((e) => !e.image || !fs.existsSync(path.join(OUT, e.image))).map((e) => e.id);
if (brokenLinks.length || missingThumbs.length) {
  throw new Error(`Site check failed:\n  broken links: ${JSON.stringify(brokenLinks)}\n  missing previews: ${JSON.stringify(missingThumbs)}`);
}

const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(`site-dist/: ${count(OUT)} files, ${examples.length} examples, ${STD_DOCS.length} libraries`);
