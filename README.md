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

- **TypeScript** (`packages/`) — the main one, 2–2.5× faster; used by the CLI and, later, the website and the VSCode extension.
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

Full language reference: [docs/language.md](docs/language.md).

## Layout

```
packages/core/       the TypeScript engine (no dependencies): language, geometry, import
packages/cli/        command line for Node (same options and JSON as the Python engine)
python/forma.py      the reference engine (plain Python, no dependencies)
examples/            examples; lib/ is a fastener library, assets/ holds files to import
tests/run_tests.py   tests that every Forma implementation must pass
tests/golden.json    expected sizes and volumes of the examples
tests/errors/        expected error messages
tests/js/            core API tests (files in memory, as in a browser)
docs/                language reference and images
```

## Tests

```bash
npm test                             # TypeScript engine: shared tests + API tests
npm run test:python                  # Python engine: the same shared tests
python3 tests/run_tests.py --update  # re-record golden.json after intentional changes
```

The shared tests do not depend on the implementation language: both engines must produce the same sizes,
volumes, error messages and error positions.
