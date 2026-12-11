# Forma — roadmap

Status as of December 2026. Update this file when a feature lands.

## Done

- Language: units with dimension checking, `let`, `param` (with optional `in min...max, step:` ranges, `in [...]` dropdown choices, and `.animate(duration:, frames:, loop:, ease:)`), `func`, first-class `{ x in ... }` closures, `struct` (records with fields, defaults, methods, and `.with()`), `component` + `children`, `for`, `if`, `? :`,
  lists with `.map` / `.filter` / `.contains` / `.firstIndex` / `.find` / `.reverse` / `.sort` / `.reduce` / `.join`, Swift-style string interpolation `"\(expr)"`, Unicode string indexing & methods (including regex `.replace`, `chr`/`ord`), type checks (`typeOf`, `isNumber`, `isLength`, `isAngle`, `isArea`, `isVolume`, `isString`, `isBool`, `isList`, `isShape`, `isFunction`), deterministic `Random(seed:)` (unit-aware `.next`, `.int`, `.bool`, `.pick`, `.list`), `stride`, `assert`, `print`, `export`, `import ... as`.
- 3D: `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`, `Surface` (PNG lithophanes/heightmaps, `.dat`/`.csv` grids, inline `heights:`, and `{ x, y in ... }` math closures), `Loft` (linear & smooth Catmull-Rom, with hole support); `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`.
- 2D & Curves: `Circle`, `Rect`, `Polygon` (with holes), `Text` + reusable `Font` (bundled multilingual Roboto Regular/Bold + custom `.ttf`), `Helix`, `Bezier`, `Spline`; `.offset(r:/delta:, join:)`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`, `.sweep(path:, closed:, twist:, scale:, smooth:)` (parallel-transport frames with hole support); 3D → 2D `.slice(z:)` and `.project()`.
- Manifold WASM geometry backend in the TypeScript engine (fast guaranteed-manifold booleans, hulls, offsets, slices, projections, Minkowski sums).
- Methods: `.at`, `.rotate` (axes or `by:around:`), `.scale`, `.resize(x:, y:, z:, auto:)`, `.mirror`, `.transform(matrix:)` (3×4 / 4×4 affine matrix, Forma's equivalent of `multmatrix`), `.align(x:, y:, z:, to:, gap:)` & `.above`/`.below`/`.leftOf`/`.rightOf`/`.inFrontOf`/`.behind`, `.color`, `.layer(...)` (built-in `.default`/`.debug`/`.reference`/`.hidden` + reusable `Layer(...)`, Playground Layers panel, CLI `--layer` & `--export-layers`), `.fillet(r:, edges:)`, `.chamfer(size:, edges:)`, `.shell(wall:, open:)`; size, volume, area, bbox.
- Import: STL, OBJ (+MTL colours), SVG, DXF (ASCII 2D with bulge arcs, `$INSUNITS`, and loop stitching), 3MF (with colours), and OpenSCAD `.scad` → Forma conversion (`forma convert` CLI & website OpenSCAD page).
- Output & CLI: STL, 3MF with colours, static glTF 2.0 / binary GLB, 2D SVG/DXF/1:1 PDF in mm (CLI and website), configurable PNG `--preview` (4-view or `iso`/`front`/`back`/`left`/`right`/`top`/`bottom` presets, custom camera/target/perspective, Z-buffered XY grid with `--preview-grid-step`, RGB `--preview-axes`), `--animate DIR` / `--frames N` PNG frame export, `forma convert`, `forma mcp` (zero-dependency MCP stdio server for AI assistants), `--export-layers`, `--watch`, `--list-std`, `--version`, JSON report, watertight check. 100% pure Node.js / TypeScript test suite.
- Standard library: 8 built-in `std/*.forma` modules (`fasteners`, `joints`, `enclosures`, `electronics`, `mechanics`, `threads`, `gridfinity`, `patterns`) available in both CLI and browser Playground, with dedicated documentation and preview pages on the website.
- Website on GitHub Pages: home, playground (editor, live 3D preview, WebGL section-plane cutaway & click-to-measure ruler with vertex snapping, parameter sliders, opt-in `.animate()` Play/Pause/Scrub timeline, local asset uploads for `Import`/`Surface`/`Font`, build-revision stale-export protection, export, share links),
  docs, libraries (overview + 8 library pages), gallery, tools, AI page, OpenSCAD import page, `llms.txt`. CI: core/golden tests on every push plus Playwright browser smoke tests before Pages deploy.
- npm package (`formacad` on npmjs.org, Apache-2.0) and VSCode extension (`packages/vscode`: syntax highlighting, live diagnostics, autocompletion, interactive WebGL 3D preview panel, and STL/3MF/GLB/SVG/DXF/PDF export).
- AI agents: `forma mcp` runs every tool call in a warm worker thread with a time limit and cancellation, limits files (and imports, images, fonts) to `--root`, negotiates the protocol version, and returns `structuredContent`, tool annotations and a design prompt. `inspect` (MCP `forma_check`, CLI `--inspect`) reports bodies, floating parts, collisions between separate shapes or layers, Union edge contacts and hanging parts, Difference cutters that miss, overhang / bridge area and build-plate contact. Previews add Manifold plane sections with a solid cut face, sharp edges, ambient occlusion, problem highlights and a size label. Errors carry `kind`, `hint` and a source `excerpt`.
- Geometry audit of the std library, robotics library and examples: no floating parts, no unintended intersections, robot assemblies keep hardware on non-exported layers, and `Hull` repairs zero-area slivers from Manifold so the result is always closed (before/after images in `docs/images/audit/`).

## Ecosystem

- **VSCode Marketplace / Open VSX publishing**: automate releases for `packages/vscode` so users can install with one click.
- **Packages** *(staged)*: Phase 1 — GitHub/URL or npm-backed packages with a lockfile (`import "gears@1.2" as G`); Phase 2 — dedicated registry if adoption warrants it. Today built-in `std/` and local files work.
- **OpenSCAD converter**: `.scad` → Forma is done (`forma convert`, the website's OpenSCAD page, including function literals, `chr`/`ord`, native type checks, DXF import, and `$t` animation). Next: `surface()` conversion, imported meshes in zips, BOSL2 dynamic `$`-scoping/attachments, and optional Forma → `.scad` export.
- **AI ergonomics**: keep `llms.txt` complete and add more annotated examples. Releases (`v*` tags) publish npm, attach `formacad-<version>.mcpb` to the GitHub release and publish `server.json` to the official MCP Registry. Next for MCP: register the server from the VSCode extension, and a param sweep in `forma_check` that inspects every combination of param ranges.

## Long-term ideas

- **Game characters**: a skeleton (bones), poses and animation, skinning, textures and materials,
  export to glTF. This would need a different kind of output than printable meshes; design it separately.
- **B-rep kernel**: exact CAD fillets/chamfers on arbitrary edges (beyond mesh-based edge selectors) and STEP export — a big project, only if needed.
