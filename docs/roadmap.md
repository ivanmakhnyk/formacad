# Forma — roadmap

Status as of November 2026. Update this file when a feature lands.

## Done

- Language: units with dimension checking, `let`, `param` (with optional `in min...max, step:` ranges, `in [...]` dropdown choices, and `.animate(duration:, frames:, loop:, ease:)`), `func`, `struct` (records with fields, defaults, methods, and `.with()`), `component` + `children`, `for`, `if`, `? :`,
  lists with `.map` / `.filter` / `.contains` / `.firstIndex` / `.find` / `.reverse` / `.sort` / `.reduce` / `.join`, Swift-style string interpolation `"\(expr)"`, Unicode string indexing & methods (including regex `.replace`, `chr`/`ord`), type checks (`typeOf`, `isNumber`, `isLength`, `isAngle`, `isArea`, `isVolume`, `isString`, `isBool`, `isList`, `isShape`), deterministic `Random(seed:)` (unit-aware `.next`, `.int`, `.bool`, `.pick`, `.list`), `stride`, `assert`, `print`, `export`, `import ... as`.
- 3D: `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`, `Surface` (PNG lithophanes/heightmaps, `.dat`/`.csv` grids, inline `heights:`, and `{ x, y in ... }` math closures); `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`.
- 2D: `Circle`, `Rect`, `Polygon` (with holes), `Text` + reusable `Font` (bundled multilingual Roboto Regular/Bold + custom `.ttf`); `.offset(r:/delta:, join:)`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`; 3D → 2D `.slice(z:)` and `.project()`.
- Manifold WASM geometry backend in the TypeScript engine (fast guaranteed-manifold booleans, hulls, offsets, slices, projections, Minkowski sums).
- Methods: `.at`, `.rotate` (axes or `by:around:`), `.scale`, `.resize(x:, y:, z:, auto:)`, `.mirror`, `.transform(matrix:)` (3×4 / 4×4 affine matrix, Forma's equivalent of `multmatrix`), `.color`, `.layer(...)` (built-in `.default`/`.debug`/`.reference`/`.hidden` + reusable `Layer(...)`, Playground Layers panel, CLI `--layer` & `--export-layers`), `.fillet(r:, edges:)`, `.chamfer(size:, edges:)`; size, volume, area, bbox.
- Import: STL, OBJ (+MTL colours), SVG, DXF (ASCII 2D with bulge arcs, `$INSUNITS`, and loop stitching), 3MF (with colours).
- Output & CLI: STL, 3MF with colours, 2D SVG/DXF/1:1 PDF in mm (CLI and website), 4-view PNG `--preview` / `--preview-size`, `--animate DIR` / `--frames N` PNG frame export, `--export-layers`, `--watch`, `--list-std`, `--version`, JSON report, watertight check. 100% pure Node.js / TypeScript test suite.
- Standard library: 8 built-in `std/*.forma` modules (`fasteners`, `joints`, `enclosures`, `electronics`, `mechanics`, `threads`, `gridfinity`, `patterns`) available in both CLI and browser Playground, with dedicated documentation and preview pages on the website.
- Website on GitHub Pages: home, playground (editor, live 3D preview, parameter sliders, opt-in `.animate()` Play/Pause/Scrub timeline, local asset uploads for `Import`/`Surface`/`Font`, build-revision stale-export protection, export, share links),
  docs, libraries (overview + 8 library pages), gallery, tools, AI page, `llms.txt`. CI: core/golden tests on every push plus Playwright browser smoke tests before Pages deploy.
- npm package (`formacad` on npmjs.org, Apache-2.0) and VSCode extension (`packages/vscode`: syntax highlighting, live diagnostics, autocompletion, interactive WebGL 3D preview panel, and STL/3MF/SVG/DXF export).

## Next — going beyond OpenSCAD

High-impact CAD and Playground capabilities that solve everyday modeling pain points:

1. **Loft & Sweep**: `Loft` between 2D cross-sections and `.sweep(path:)` along a 3D curve (ducts, handles, ergonomic enclosures, cables).
2. **Shell / Hollow**: `.shell(wall:)` to hollow out a 3D solid for enclosures, vases, and print-ready housings.
3. **Alignment helpers**: `.above(other)`, `.onTopOf(other)`, `.align(x: .left, to: other)` to replace manual `.bbox` arithmetic.
4. **Static glTF / GLB export**: coloured 3D meshes for web embeds, Blender, and sharing (independent of rigged character animation).
5. **Playground inspection tools**: interactive section-plane cutaway slider and click-to-measure ruler in the 3D viewer.

## Ecosystem

- **VSCode Marketplace / Open VSX publishing**: automate releases for `packages/vscode` so users can install with one click.
- **Forma MCP server**: expose build, `--check --json`, and 4-view `--preview` PNG rendering as tools so AI assistants can iterate on models visually.
- **Packages** *(staged)*: Phase 1 — GitHub/URL or npm-backed packages with a lockfile (`import "gears@1.2" as G`); Phase 2 — dedicated registry if adoption warrants it. Today built-in `std/` and local files work.
- **OpenSCAD converter** (to and from `.scad`) — postponed on purpose; revisit once adoption warrants it.
- **AI ergonomics**: keep `llms.txt` complete and add more annotated examples.

## Long-term ideas

- **Game characters**: a skeleton (bones), poses and animation, skinning, textures and materials,
  export to glTF. This would need a different kind of output than printable meshes; design it separately.
- **B-rep kernel**: exact CAD fillets/chamfers on arbitrary edges (beyond mesh-based edge selectors) and STEP export — a big project, only if needed.
