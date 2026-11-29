# Forma — roadmap

Status as of November 2026. Update this file when a feature lands.

## Done

- Language: units with dimension checking, `let`, `param` (with optional `in min...max, step:` ranges and `in [...]` dropdown choices), `func`, `struct` (records with fields, defaults, methods, and `.with()`), `component` + `children`, `for`, `if`, `? :`,
  lists with `.map` / `.filter` / `.join`, Swift-style string interpolation `"\(expr)"`, Unicode string indexing & methods (including regex `.replace`), deterministic `Random(seed:)` (unit-aware `.next`, `.int`, `.bool`, `.pick`, `.list`), `stride`, `assert`, `print`, `export`, `import ... as`.
- 3D: `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`, `Surface` (PNG lithophanes/heightmaps, `.dat`/`.csv` grids, inline `heights:`, and `{ x, y in ... }` math closures); `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`.
- 2D: `Circle`, `Rect`, `Polygon` (with holes), `Text` + reusable `Font` (bundled multilingual Roboto Regular/Bold + custom `.ttf`); `.offset(r:/delta:, join:)`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`; 3D → 2D `.slice(z:)` and `.project()`.
- Manifold WASM geometry backend in the TypeScript engine (fast guaranteed-manifold booleans, hulls, offsets, slices, projections, Minkowski sums).
- Methods: `.at`, `.rotate` (axes or `by:around:`), `.scale`, `.resize(x:, y:, z:, auto:)`, `.mirror`, `.color`, `.layer(...)` (built-in `.default`/`.debug`/`.reference`/`.hidden` + reusable `Layer(...)`, Playground Layers panel, CLI `--layer` & `--export-layers`), `.fillet(r:, edges:)`, `.chamfer(size:, edges:)`; size, volume, area, bbox.
- Import: STL, OBJ (+MTL colours), SVG, 3MF (with colours).
- Output & CLI: STL, 3MF with colours, 2D SVG/DXF in mm (CLI and website), 4-view PNG `--preview` / `--preview-size`, `--export-layers`, `--watch`, `--list-std`, `--version`, JSON report, watertight check. 100% pure Node.js / TypeScript test suite.
- Standard library: 8 built-in `std/*.forma` modules (`fasteners`, `joints`, `enclosures`, `electronics`, `mechanics`, `threads`, `gridfinity`, `patterns`) available in both CLI and browser Playground, with dedicated documentation and preview pages on the website.
- Website on GitHub Pages: home, playground (editor, live 3D preview, parameter sliders, export, share links),
  docs, libraries (overview + 8 library pages), gallery, tools, AI page, OpenSCAD import page, `llms.txt`. CI: tests on every push; site published only if they pass.
- npm package (`formacad` on npmjs.org, Apache-2.0) and VSCode extension (`packages/vscode`: syntax highlighting, live diagnostics, autocompletion, interactive WebGL 3D preview panel, and STL/3MF/SVG/DXF export).

## Next — closing the gap with OpenSCAD

In suggested order:

1. Smaller items: list search, string helpers (`chr`/`ord`), type checks,
   `multmatrix`, DXF import, PDF/OFF/AMF export.
2. Animation: a time variable and frame export (like OpenSCAD's `$t`).

## Ecosystem

- **Packages**: npm/CocoaPods-style, versioned, with dependencies (`import "gears@1.2" as G`), a registry,
  a lock file. Today built-in `std/` and local files work.
- **OpenSCAD converter**: `.scad` → Forma is done (`forma convert`, the website's OpenSCAD page). Next: more of
  OpenSCAD's library world (BOSL2 needs function literals), imported meshes in zips, Forma → `.scad` export.
- Make the language even easier for AI: keep `llms.txt` complete, add more examples with explanations.

## Long-term ideas

- **Game characters**: a skeleton (bones), poses and animation, skinning, textures and materials,
  export to glTF. This would need a different kind of output than printable meshes; design it separately.
- Fillets/chamfers on chosen edges and STEP export would need a B-rep kernel — a big project, only if needed.
