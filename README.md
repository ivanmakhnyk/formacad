# Forma

A Swift-style language for 3D models: a model is code that is easy for people to read and for AI to write.
The output is an STL file, ready for 3D printing.

```swift
Union {
    Sphere(r: 25mm).at(z: 25mm)
    Sphere(r: 18mm).at(z: 62mm)
    Sphere(r: 12mm).at(z: 88mm)
    Cone(r1: 2mm, h: 10mm).at(y: -11mm, z: 88mm).rotate(x: 90deg).color(.orange)
}
```

**Try it in your browser: [ivanmakhnyk.github.io/formacad](https://ivanmakhnyk.github.io/formacad/)** — an editor with a live
3D preview, parameter sliders, and STL/3MF export.

![Examples](docs/images/twisted_vase.png)

## Features

- **Language:** checked units (`mm`, `deg`, `mm²`), `let`, `param` (with `in min...max, step:` ranges, `in [...]` dropdowns, and `.animate()`), `func`, first-class `{ x in ... }` closures, `struct` (records with fields, defaults, methods, and `.with()`), `component` with `children`,
  `for`, `if`, `? :`, lists with `.map`/`.filter`/`.contains`/`.firstIndex`/`.find`/`.reverse`/`.sort`/`.reduce`/`.join`, Swift-style string interpolation `"\(expr)"`, regex `.replace`, `chr`/`ord`, type checks (`typeOf`/`is*`), deterministic `Random(seed:)`, `stride`, `assert`, `print`, `import` of local & `std/*.forma` libraries.
- **3D:** `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`, `Polyhedron`, `Surface` (PNG lithophanes/heightmaps, `.dat`/`.csv`, and `{ x, y in ... }` math closures), `Loft`; `Union`, `Difference`, `Intersection`, `Hull`, `Minkowski`; `.fillet()`, `.chamfer()`, `.shell(wall:, open:)`, `.resize()`, `.transform(matrix:)`, `.align()`/`.above()`, and `Layer` (`.default`, `.debug`, `.reference`, `.hidden`, custom `Layer(...)`).
- **2D & Curves:** `Circle`, `Rect`, `Polygon`, `Text` + `Font` (bundled multilingual Roboto + custom `.ttf`), `Helix`, `Bezier`, `Spline`, `.offset()`, 3D → 2D `.slice()`/`.project()`, `.extrude(height:, twist:, scale:)`, `.revolve(angle:)`, `.sweep(path:, smooth:)`.
- **Standard libraries:** 8 built-in `std/*.forma` modules (`fasteners`, `joints`, `enclosures`, `electronics`, `mechanics`, `threads`, `gridfinity`, `patterns`) ready in CLI, VSCode, and Playground.
- **Import & Export:** import STL, OBJ (+MTL), 3MF, SVG, DXF, PNG/DAT heightmaps; export STL, 3MF (with colours), glTF/GLB, 2D SVG/DXF/1:1 PDF in mm, 4-view PNG previews, `--animate` PNG frames, and per-layer batch export (`--export-layers`).
- **Editor & AI:** VSCode extension (`packages/vscode`: highlighting, live diagnostics, autocompletion, 3D WebGL preview, export), built-in MCP server (`forma mcp`), errors with line/column/hint, JSON report, and `llms.txt`.

## Quick start

Forma runs on Node.js 22.3+ (TypeScript + Manifold WASM engine). Install from [npm](https://www.npmjs.com/package/formacad) or run directly with `npx`:

```bash
npm install -g formacad                                     # installs the 'forma' CLI
# or without installing: npx formacad model.forma

forma examples/snowman.forma                                # → examples/snowman.stl
forma examples/snowman.forma -o snowman.3mf                 # → 3MF with colours
forma examples/keychain.forma -o keychain.svg               # → 2D SVG (or .dxf) in mm
forma examples/raspberry_pi_case.forma --export-layers out/ # → one file per layer
forma examples/snowman.forma --preview snowman.png          # → 4-view PNG preview
forma examples/pencil_cup.forma -D height=120mm --json      # → JSON report
forma examples/pencil_cup.forma --check --sweep             # → try param combinations, show which break
forma --list-std                                            # → list built-in std/*.forma libraries
forma convert model.scad --units mm                         # → OpenSCAD model converted to model.forma
```

Or use it as a JavaScript / TypeScript library:

```js
import { build, MemoryHost, stlBytes } from 'formacad';

const host = new MemoryHost({ '/main.forma': 'Sphere(r: 10mm)' });
const { report, polys } = build({ host, file: '/main.forma' });
```

Full language reference: [docs/language.md](docs/language.md). Design decisions: [docs/design.md](docs/design.md).
Roadmap: [docs/roadmap.md](docs/roadmap.md). Working on the code (people or AI): [CLAUDE.md](CLAUDE.md).

## Website

The website (home page, playground, docs, gallery, tools, AI page) is built from this repository and published
to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` — but only if all tests pass.
The playground runs the TypeScript + Manifold WASM engine in a Web Worker, with its own code editor and WebGL viewer.

```bash
npm run build:site       # builds site-dist/
npm run serve            # preview at http://localhost:8080/
```

To enable publishing once: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Layout

```
packages/core/       the TypeScript + Manifold WASM engine: language, geometry, fonts, std/*.forma, import/export
packages/cli/        command line for Node (STL, 3MF, SVG, DXF, --export-layers, --preview, --watch, --json)
packages/web/        the website: playground app (editor, viewer, worker), styles
packages/vscode/     VSCode extension: highlighting, live diagnostics, completion, 3D WebGL preview, export
scripts/             site build, local preview server, gallery thumbnail renderer
examples/            examples; lib/ is a fastener library, assets/ holds files to import
tests/run_tests.mjs  golden example and error tests
tests/golden.json    expected sizes and volumes of the examples
tests/errors/        expected error messages
tests/js/            core API tests (files in memory, as in a browser)
tests/web/           browser smoke tests of the website (Playwright, run in CI before Pages deploy)
docs/                language reference and images (docs/images/gallery: website thumbnails)
```

## Tests

```bash
npm test                               # build + core API tests + golden/error tests
node tests/run_tests.mjs --update      # re-record golden.json after intentional changes
```

## License

Licensed under the [Apache License 2.0](LICENSE).
