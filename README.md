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

- **Language:** checked units (`mm`, `deg`, `mm²`), `let`, `param`, `func`, `component` with `children`,
  `for`, `if`, `? :`, lists with `.map`/`.filter`, `stride`, `assert`, `print`, `import` of other files.
- **3D:** `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`; `Union`, `Difference`, `Intersection`, `Hull`.
- **2D:** `Circle`, `Rect`, `Polygon` → `.extrude(height:, twist:, scale:)` and `.revolve(angle:)`.
- **Import:** STL, OBJ (with `.mtl` colours), 3MF (from slicers, with colours), SVG (curves, arcs, holes).
- **For people and AI:** errors with line, column and a hint ("did you mean 'Sphere'?"), a JSON report,
  a closed-mesh check, and a four-view picture to check the result by eye.

## Quick start

There are two engines with identical behaviour:

- **TypeScript** (`packages/`) — the main one, 2–2.5× faster; used by the CLI and the website (and, later, a VSCode extension).
- **Python** (`python/forma.py`) — the reference; for now the only one with `--preview` (a picture with 4 views).

TypeScript engine (needs Node.js 22.3+):

```bash
npm install              # once: installs the TypeScript compiler
npm run build            # builds build/
node build/cli/src/forma.js examples/snowman.forma               # → examples/snowman.stl
node build/cli/src/forma.js examples/pencil_cup.forma -D height=120mm --json
```

Python engine (Python 3.8+; matplotlib is needed only for `--preview`):

```bash
python3 python/forma.py examples/snowman.forma                        # → examples/snowman.stl
python3 python/forma.py examples/snowman.forma --preview snowman.png  # + a picture
python3 python/forma.py examples/pencil_cup.forma -D height=120mm     # override a param
python3 python/forma.py model.forma --check --json                    # report for tools and AI
```

Full language reference: [docs/language.md](docs/language.md). Design decisions: [docs/design.md](docs/design.md).
Roadmap: [docs/roadmap.md](docs/roadmap.md). Working on the code (people or AI): [CLAUDE.md](CLAUDE.md).

## Website

The website (home page, playground, docs, gallery, tools, AI page) is built from this repository and published
to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` — but only if all tests pass.
It has no runtime dependencies: the playground runs the TypeScript engine in a Web Worker, with its own
code editor and WebGL viewer.

```bash
npm run build:site       # builds site-dist/
npm run serve            # preview at http://localhost:8080/
```

To enable publishing once: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Website

The website (home page, playground, docs, gallery, tools, AI page) is built from this repository and published
to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` — but only if all tests pass.
It has no runtime dependencies: the playground runs the TypeScript engine in a Web Worker, with its own
code editor and WebGL viewer.

```bash
npm run build:site       # builds site-dist/
npm run serve            # preview at http://localhost:8080/
```

To enable publishing once: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Layout

```
packages/core/       the TypeScript engine (no dependencies): language, geometry, import
packages/cli/        command line for Node (same options and JSON as the Python engine)
packages/web/        the website: playground app (editor, viewer, worker), styles
scripts/             site build, local preview server, gallery thumbnail renderer
python/forma.py      the reference engine (plain Python, no dependencies)
examples/            examples; lib/ is a fastener library, assets/ holds files to import
tests/run_tests.py   tests that every Forma implementation must pass
tests/golden.json    expected sizes and volumes of the examples
tests/errors/        expected error messages
tests/js/            core API tests (files in memory, as in a browser)
tests/web/           browser smoke test of the website (optional, needs Playwright)
docs/                language reference and images (docs/images/gallery: website thumbnails)
```

## Tests

```bash
npm test                             # TypeScript engine: shared tests + API tests
npm run test:python                  # Python engine: the same shared tests
python3 tests/run_tests.py --update  # re-record golden.json after intentional changes
```

The shared tests do not depend on the implementation language: both engines must produce the same sizes,
volumes, error messages and error positions.
