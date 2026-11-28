# Forma — roadmap

Status as of November 2026. Update this file when a feature lands.

## Done

- Language: units with dimension checking, `let`, `param`, `func`, `component` + `children`, `for`, `if`, `? :`,
  lists with `.map` / `.filter`, `stride`, `assert`, `print`, `export`, `import ... as`.
- 3D: `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`; `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`.
- 2D: `Circle`, `Rect`, `Polygon` (with holes); `.offset(r:/delta:, join:)`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`; 3D → 2D `.slice(z:)` and `.project()`.
- Manifold WASM geometry backend in the TypeScript engine (fast guaranteed-manifold booleans, hulls, offsets, slices, projections, Minkowski sums).
- Methods: `.at`, `.rotate` (axes or `by:around:`), `.scale`, `.mirror`, `.color`, `.fillet(r:, edges:)`, `.chamfer(size:, edges:)`; size, volume, area, bbox.
- Import: STL, OBJ (+MTL colours), SVG, 3MF (with colours).
- Output: STL, 3MF with colours, and 2D SVG/DXF in mm (CLI and website), JSON report, watertight check,
  4-view preview picture (Python engine).
- Two engines with identical behaviour (Python reference, TypeScript main) and shared tests.
- Website on GitHub Pages: home, playground (editor, live 3D preview, parameter sliders, export, share links),
  docs, gallery, tools, AI page, `llms.txt`. CI: tests on every push; site published only if they pass.

## Next — closing the gap with OpenSCAD

In suggested order:

1. **`offset`** (2D grow/shrink, rounded or sharp corners) — rounded plates, wall shells.
2. **`text`** — 2D lettering (needs a font loader; start with one bundled font).
3. **2D export: SVG and DXF** (laser cutters), maybe PDF.
4. **`polyhedron`** (solid from points and faces), **`resize`** (scale to an exact size),
   **`projection`** (3D → 2D outline or cut).
5. **Debug modifiers** like OpenSCAD's `#` `%` `!` `*` (highlight, see-through, show only, disable) —
   the playground can show these well.
6. **`minkowski`** — rounded edges in 3D.
7. Smaller items: random numbers (`rands`), list search, string helpers (`chr`/`ord`), type checks,
   `surface` (height map), `multmatrix`, DXF import, OFF/AMF export, 3MF export from the CLI.
8. Animation: a time variable and frame export (like OpenSCAD's `$t`).

## Engine

- **Speed.** BSP CSG is slow on heavy models (many curved surfaces or many cuts). Options: a faster own kernel
  (robust arithmetic, half-edge mesh), or using Manifold (the fast engine newer OpenSCAD uses; it has a
  WebAssembly build for the browser). Keep shared tests as the safety net.
- `--preview` in the TypeScript CLI (today only Python has it).

## Ecosystem

- **Packages**: npm/CocoaPods-style, versioned, with dependencies (`import "gears@1.2" as G`), a registry,
  a lock file. Today only local files work.
- **Standard library**: threads, gears, rounded boxes, screw holes, nuts and bolts (extend `examples/lib`).
- **VSCode extension**: highlighting, errors as you type, preview panel, export — reusing `packages/core`.
- **OpenSCAD converter** (to and from `.scad`) — postponed on purpose; revisit once the feature gap is smaller.
- Make the language even easier for AI: keep `llms.txt` complete, add more examples with explanations.

## Long-term ideas

- **Game characters**: a skeleton (bones), poses and animation, skinning, textures and materials,
  export to glTF. This would need a different kind of output than printable meshes; design it separately.
- Fillets/chamfers on chosen edges and STEP export would need a B-rep kernel — a big project, only if needed.
