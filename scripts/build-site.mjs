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

const NAV = [['play.html', 'Playground'], ['docs.html', 'Docs'], ['libraries.html', 'Libraries'], ['gallery.html', 'Gallery'], ['tools.html', 'Tools'], ['ai.html', 'For AI']];

function header(active) {
  return `<header class="site-header">
  <a class="brand" href="./">${LOGO}<span>Forma</span></a>
  <button class="nav-toggle" aria-label="Menu" onclick="document.querySelector('.site-nav').classList.toggle('open')">☰</button>
  <nav class="site-nav">${NAV.map(([href, label]) => `<a href="${href}"${href === active ? ' class="active"' : ''}>${label}</a>`).join('')}</nav>
  <a class="gh-link" href="${REPO}">${GH}<span>GitHub</span></a>
</header>`;
}

const FOOTER = `<footer class="site-footer"><span>Forma ${pkg.version}</span><a href="play.html">Playground</a><a href="docs.html">Docs</a><a href="libraries.html">Libraries</a><a href="gallery.html">Gallery</a><a href="tools.html">Tools</a><a href="ai.html">For AI</a><a href="llms.txt">llms.txt</a><a href="${REPO}">GitHub</a></footer>`;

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
const examples = fs.readdirSync(path.join(ROOT, 'examples')).filter((f) => f.endsWith('.forma')).sort().map((f) => {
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
          <button data-export="svg">SVG<small>2D outline in mm, for laser cutters</small></button>
          <button data-export="dxf">DXF<small>2D CAD outline in mm (AutoCAD R12)</small></button>
          <button data-export="png">PNG<small>Picture of the current view</small></button>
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
      </div>
      <div class="view-hint hide-embed">drag: rotate · right-drag / shift: pan · wheel: zoom</div>
      <div id="busy" class="busy" hidden>Building…</div>
    </div>
    <div id="stats" class="stats"></div>
    <div id="console" class="console" hidden></div>
    <div class="side">
      <details id="layers-panel" open hidden><summary>Layers</summary><div id="layers"></div></details>
      <details id="params-panel" open hidden><summary>Parameters</summary><div id="params"></div></details>
      <details id="files-panel" class="hide-embed"><summary>Files</summary><div id="files"></div></details>
    </div>
  </section>
</main>
<div id="toast" class="toast" hidden></div>`,
  scripts: `<script>
  (function () {
    var q = location.search.replace(/[?&]embed=1/, '').replace(/^&/, '?');
    var a = document.getElementById('open-full');
    if (a) a.href = 'play.html' + q + location.hash;
  })();
</script>
<script type="module" src="js/web/src/app.js"></script>`,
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
  <div>
    <h1>3D models as code <em>anyone can read</em></h1>
    <p class="lead">Forma is a small, Swift-style language for 3D printing. Describe a part in a few lines —
    with real units, named parameters and clear errors — and get an STL or 3MF ready for your slicer.</p>
    <div class="hero-actions">
      <a class="btn primary big" href="play.html">Open the playground</a>
      <a class="btn big" href="docs.html">Read the docs</a>
    </div>
  </div>
  <div class="hero-demo"><iframe src="play.html?embed=1&amp;example=snowman" title="Live Forma editor" loading="lazy"></iframe></div>
</section>

<section class="section">
  <h2>Why Forma</h2>
  <p class="muted">Everything runs in your browser — nothing to install, nothing uploaded.</p>
  <div class="features">
    <div class="card"><span class="icon">📏</span><h3>Real units</h3><p><code>25mm</code>, <code>45deg</code>, <code>mm²</code>. Adding a length to an angle is an error, not a silent bug.</p></div>
    <div class="card"><span class="icon">🧩</span><h3>Readable by design</h3><p>Named arguments, components and familiar Swift-like syntax. <code>.at()</code> and <code>.rotate()</code> work in any order.</p></div>
    <div class="card"><span class="icon">🤖</span><h3>Made for AI too</h3><p>Errors with line, column and a fix hint, a JSON report and a compact reference that fits in a prompt.</p></div>
    <div class="card"><span class="icon">🎛️</span><h3>Parameters → sliders</h3><p>Every <code>param</code> becomes a slider or dropdown (with optional <code>in min...max, step:</code> or <code>in [...]</code>).</p></div>
    <div class="card"><span class="icon">📦</span><h3>Import anything</h3><p>STL, OBJ, 3MF from your slicer, SVG outlines, and PNG heightmaps (<code>Surface</code>) — ready for booleans.</p></div>
    <div class="card"><span class="icon">🖨️</span><h3>Ready to print</h3><p>Manifold-guaranteed closed meshes. Export STL, 3MF with colours, or 2D SVG/DXF — in browser, CLI, or VSCode.</p></div>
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
  return `$ forma cup.forma\n✓ cup.forma\n  size:      ${x.toFixed(1)} × ${y.toFixed(1)} × ${z.toFixed(1)} mm\n  volume:    ${(r.volume_mm3 / 1000).toFixed(1)} cm³\n  closed:    ${r.watertight ? 'yes, ready to print' : 'NO'}`;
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
  description: 'Eight built-in parametric libraries for Forma: fasteners, joints, enclosures, electronics, mechanics, threads, Gridfinity and patterns.',
  body: `<main class="page">
  <h1>Standard libraries</h1>
  <p class="lead">Eight built-in parametric libraries ready to import in both the CLI and the browser playground — nothing to install or download.</p>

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

// ---- tools -------------------------------------------------------------------------------------------

page({
  file: 'tools.html', title: 'Forma tools — CLI and VSCode',
  description: 'Use Forma from the command line, in CI, and in Visual Studio Code.',
  body: `<main class="page narrow">
  <h1>Tools</h1>
  <p class="lead">The playground is the quickest way to start. For your own projects, use the command line and your editor.</p>

  <h2 id="cli">Command line</h2>
  <p>Needs <a href="https://nodejs.org">Node.js</a> 22.3 or newer. Install globally from <a href="https://www.npmjs.com/package/formacad">npm</a>, or run directly with <code>npx</code>:</p>
${shell(`npm install -g formacad        # installs the 'forma' command globally
# or run without installing:
npx formacad model.forma

forma model.forma                                    # → model.stl
forma model.forma -o out/model.3mf                   # → 3MF with colours
forma plate.forma -o out/plate.svg                   # → 2D SVG (or .dxf) in mm
forma case.forma --export-layers out/ -o .3mf        # → one file per layer
forma model.forma --preview out.png --preview-size 1200x900
forma cup.forma -D height=120mm --watch              # rebuild on file save
forma --list-std                                     # list built-in std/*.forma libraries`)}
  <p>All options:</p>
  <div class="table-wrap"><table>
    <thead><tr><th>Option</th><th>What it does</th></tr></thead>
    <tbody>
      <tr><td><code>-o, --output PATH</code></td><td>Output path: <code>.stl</code>, <code>.3mf</code> (with colours), <code>.svg</code>, or <code>.dxf</code> (default: <code>.stl</code> next to source; creates parent folders)</td></tr>
      <tr><td><code>-D name=value</code></td><td>Override a <code>param</code> (e.g. <code>-D height=120mm</code>); repeat for several</td></tr>
      <tr><td><code>--quality draft|normal|fine</code></td><td>Smoothness of curved shapes (default: <code>normal</code>)</td></tr>
      <tr><td><code>--layer NAME</code></td><td>Export only the named layer (e.g. <code>--layer Lid</code>)</td></tr>
      <tr><td><code>--export-layers DIR</code></td><td>Export every exportable layer to <code>DIR/&lt;stem&gt;_&lt;layer&gt;.&lt;ext&gt;</code> (combine with <code>-o .3mf</code> for 3MF)</td></tr>
      <tr><td><code>--preview PNG</code></td><td>Write a 4-view preview image (3D, Front, Right, Top)</td></tr>
      <tr><td><code>--preview-size WxH</code></td><td>Preview PNG size in pixels (default: <code>800x600</code>)</td></tr>
      <tr><td><code>-w, --watch</code></td><td>Rebuild automatically whenever a <code>.forma</code> file in the folder changes</td></tr>
      <tr><td><code>--list-std</code></td><td>List all 8 built-in <code>std/*.forma</code> standard libraries (supports <code>--json</code>)</td></tr>
      <tr><td><code>--check</code></td><td>Validate the model without writing output files</td></tr>
      <tr><td><code>--json</code></td><td>Machine-readable JSON report: size, bbox, volume, closed mesh, layers, params, errors</td></tr>
      <tr><td><code>-v, --version</code></td><td>Print the Forma version and exit</td></tr>
    </tbody>
  </table></div>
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

  <h2 id="vscode">Visual Studio Code</h2>
  <p>The dedicated Forma VSCode extension lives in <code>packages/vscode/</code> and provides <code>.forma</code> syntax highlighting,
  live inline errors as you type, autocompletion (including <code>std/*.forma</code> libraries), an interactive 3D WebGL preview side panel,
  and one-click STL/3MF/SVG/DXF export.</p>
${shell(`git clone ${REPO}.git && cd formacad
npm install && npm run build && npm run build:vscode
cd packages/vscode && npx @vscode/vsce package   # creates forma-vscode-0.1.0.vsix`)}
  <p>Install the generated <code>.vsix</code> via <strong>Extensions → … → Install from VSIX</strong>, or open <code>packages/vscode</code> in VSCode and press <kbd>F5</kbd>.</p>
  <h3>Lightweight task setup (without the extension)</h3>
  <p>Alternatively, associate <code>*.forma</code> with Swift in <code>settings.json</code> and add a build task to <code>.vscode/tasks.json</code>:</p>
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

// ---- AI page and llms.txt --------------------------------------------------------------------------

const languageMd = read('docs/language.md');
write('llms.txt', `# Forma

> Forma is a Swift-style language for 3D-printable models powered by TypeScript + Manifold WASM.
> A .forma file describes a part with 3D/2D shapes (Sphere, Box, Cylinder, Cone, Torus, Polyhedron,
> Surface, Circle, Rect, Polygon, Text + Font), checked units (mm, deg), booleans (Union, Difference,
> Intersection, Hull, Minkowski), fillets/chamfers, layers, bounded params, deterministic Random(seed:),
> functions, and 8 built-in standard libraries (std/*.forma). Outputs: STL, 3MF (with colours), 2D SVG/DXF, and 4-view PNG previews.

Engine and examples: ${REPO}
Playground (runs in the browser): play.html
Standard libraries reference: libraries.html

How to check a model (install with \`npm install -g formacad\` or run via \`npx formacad\`):
- \`forma model.forma --check --json\` prints a JSON report.
  \`"ok": true\` with \`"watertight": true\` means the model is valid and printable; otherwise \`"error"\`
  holds \`message\`, \`line\` and \`column\`. Fix the code and run the check again.
- \`forma model.forma --preview out.png\` renders a 4-view PNG (3D, Front, Right, Top)
  for visual inspection.
- \`forma --list-std\` lists all built-in \`std/*.forma\` libraries.

Rules that are easy to get wrong:
- Use named arguments: \`Cylinder(d: 10mm, h: 20mm)\`, not positional values.
- Always write units: \`10mm\`, \`45deg\`. Trigonometry needs angles: \`sin(30deg)\`.
- \`Box\` is centred in X/Y with its bottom at Z = 0; \`Sphere\` and \`Torus\` are centred; \`Cylinder\`/\`Cone\` stand on Z = 0.
- \`.at(x:, y:, z:)\` moves a shape; \`.rotate()\` and \`.scale()\` act around the shape's own origin, in any order.
- 2D shapes (\`Circle\`, \`Rect\`, \`Polygon\`, \`Text\`) must become 3D with \`.extrude(height:)\` or \`.revolve()\` before printing (or export directly to \`.svg\` / \`.dxf\`).
- \`let\` values cannot be reassigned. \`if\` is a statement (not an expression) — use \`cond ? a : b\` for conditional values.
- \`...\` is an inclusive range (\`1...3\`), NOT a spread operator. Use \`concat(a, b)\` to join lists.
- Single-expression functions return implicitly; multi-statement functions (e.g. with \`assert\` or \`let\`) need explicit \`return\`.
- Bounded parameters: \`param wall = 2mm in 1.2mm...6mm, step: 0.2mm\` and dropdowns \`param style = .round in [.round, .square]\`.
- Strings support Swift interpolation \`"M\\(size)"\`, \`+\` concatenation, \`.count\`, indexing \`s[0]\`, and \`.replace(regex: "\\\\d+", with: "#")\`.
- Deterministic randomness: \`let rng = Random(seed: 42)\` with unit-aware \`rng.next(in: 2mm...10mm)\`, \`rng.int(in: 1...6)\`, \`rng.bool()\`, \`rng.pick([...])\`, \`rng.list(count: 10, in: 2mm...8mm)\`.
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
