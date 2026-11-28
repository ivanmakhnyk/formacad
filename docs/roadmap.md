# Forma — roadmap

Status as of November 2026. Update this file when a feature lands.

## Done

- Language: units with dimension checking, `let`, `param`, `func`, `component` + `children`, `for`, `if`, `? :`,
  lists with `.map` / `.filter`, `stride`, `assert`, `print`, `export`, `import ... as`.
- 3D: `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`; `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`.
- 2D: `Circle`, `Rect`, `Polygon` (with holes), `Text` + reusable `Font` (bundled multilingual Roboto Regular/Bold + custom `.ttf`); `.offset(r:/delta:, join:)`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`; 3D → 2D `.slice(z:)` and `.project()`.
- Manifold WASM geometry backend in the TypeScript engine (fast guaranteed-manifold booleans, hulls, offsets, slices, projections, Minkowski sums).
- Methods: `.at`, `.rotate` (axes or `by:around:`), `.scale`, `.mirror`, `.color`, `.fillet(r:, edges:)`, `.chamfer(size:, edges:)`; size, volume, area, bbox.
- Import: STL, OBJ (+MTL colours), SVG, 3MF (with colours).
- Output: STL, 3MF with colours, and 2D SVG/DXF in mm (CLI and website), JSON report, watertight check.
- Website on GitHub Pages: home, playground (editor, live 3D preview, parameter sliders, export, share links),
  docs, gallery, tools, AI page, `llms.txt`. CI: tests on every push; site published only if they pass.

## Next — closing the gap with OpenSCAD

In suggested order:

1. **`resize`** (scale to an exact size).
2. **Debug modifiers** like OpenSCAD's `#` `%` `!` `*` (highlight, see-through, show only, disable) —
   the playground can show these well.
3. Smaller items: random numbers (`rands`), list search, string helpers (`chr`/`ord`), type checks,
   `surface` (height map), `multmatrix`, DXF import, PDF/OFF/AMF export.
4. Animation: a time variable and frame export (like OpenSCAD's `$t`).

## Engine

- `--preview` in the CLI (4-view picture).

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
