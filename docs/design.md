# Forma — design decisions

Why Forma looks and works the way it does. If a change goes against one of these, discuss it first.

## Goals

1. **Readable by non-programmers.** A maker who has never programmed should understand a model by reading it,
   and change a size without breaking anything. Simple, "hardcoded" models (a list of shapes with sizes) must stay
   the easiest thing to write.
2. **Easy for AI to write and fix.** Models are plain text with one obvious way to say things; errors and reports are
   precise and machine-readable (`--json`), so an assistant can generate a model, read the error, and fix it alone.
3. **A real language when you need one** — functions, components, loops, lists, imports, parameters —
   without making simple models harder.
4. **Better than OpenSCAD's language** where it hurts most: units, named arguments, error messages, and order of transforms.

## Why Swift-style syntax

We compared OpenSCAD, Python-like, Kotlin-like and Swift-like syntaxes.
Swift-style won because:
- Named arguments are the norm: `Cylinder(r: 5mm, h: 20mm)` reads like a description.
- Trailing blocks give a natural tree: `Difference { Box(...); Cylinder(...) }`.
- Chained methods read left to right: `.at(z: 10mm).rotate(x: 90deg).color(.orange)`.
- `.orange`, `.x` (enum-like dot values) are short and discoverable.
- Kotlin-style was close; Swift-style needs less ceremony (`let`, no `val/fun`, labels mandatory).

Forma is **Swift-style, not Swift**: it is not compiled by Swift and does not need Swift's toolchain.
Keeping the syntax close to Swift means editors and AI models already know how to read and format it.

## Units are part of the language

- Numbers carry units: `mm`, `cm`, `m`, `deg`, `rad`; areas and volumes become `mm²`, `mm³`.
- The interpreter checks dimensions: `3mm * 4mm = 12mm²`, `sqrt(25mm²) = 5mm`, `10mm + 45deg` is an error.
- A plain number in a size means millimetres (beginners can skip units), but trigonometry needs a real angle:
  `sin(30deg)`, not `sin(30)` — this catches the classic degrees-vs-radians bug.

## Transforms are local and order-independent

`.rotate()` and `.scale()` always act around the shape's own origin; `.at()` moves that origin.
So `.at(x: 10mm).rotate(z: 45deg)` and `.rotate(z: 45deg).at(x: 10mm)` give the same result.
In OpenSCAD the order matters and is read right-to-left, which is the most common beginner mistake.
Group transforms (on a `Union` or component) still exist for advanced use.

## Every top-level shape is exported

No `main()`, no boilerplate: a file with `Sphere(r: 10mm)` is already a model. `export part` narrows it down.

## Components, functions, parameters

- `func` returns values; `component` returns shapes and can take `children` (a trailing block).
- `param` declares a value that can be overridden (`-D height=120mm`, sliders on the website).
  This replaces OpenSCAD's Customizer comments with real syntax.
- `let` values cannot change. No mutable variables — models stay declarative and easy to reason about.
- `import "lib/fasteners.forma" as F` — files are modules with a namespace. Packages (npm-style, versioned)
  are planned; see the roadmap.

## Errors

- Always line and column (pointing at the start of the call or label), plain words, and a hint when possible.
- "Did you mean" suggestions use the same algorithm in both engines (a port of Python's difflib), so the
  wording is identical everywhere.
- `assert(cond, "message")` lets model authors write their own checks (e.g. "won't fit the printer").
- `--check` validates that the result is a closed (watertight) mesh before printing.

## The engine

- **Written from scratch**, no CAD libraries. A mesh kernel like OpenSCAD's, not a B-rep kernel
  (so no fillets on arbitrary edges or STEP export for now).
- **CSG with BSP trees** (csg.js approach), n-way union, T-junction repair, quickhull for `Hull`,
  ear clipping for polygons with holes.
- **2D is done with the 3D kernel**: 2D shapes are thin prisms (z 0..1), cutters stretched to z −1..2.
  One kernel, fewer bugs; `.extrude()` and `.revolve()` take the outline back out.
- **Two implementations.** Python (`python/forma.py`) was written first as a readable reference.
  TypeScript (`packages/core`) is the main engine because it runs everywhere: CLI (Node), the website
  (Web Worker), and later a VSCode extension. Shared, language-agnostic tests keep them identical.
  Speed is a known weak point of BSP CSG on heavy models (see roadmap).
- **Quality levels** (`draft`, `normal`, `fine`) control segment counts instead of OpenSCAD's `$fn/$fa/$fs`.

## The website

- Static, hosted on GitHub Pages, **no runtime dependencies**: own code editor (textarea + highlighting overlay),
  own WebGL viewer, engine in a Web Worker, STL and 3MF writers.
- Sharing puts the model in the URL (deflate-compressed in the hash), so no server is needed.
- `llms.txt` describes the language for AI tools.
- Published only when all tests pass.

## Imports from other tools

STL, OBJ (with MTL colours), SVG (paths, arcs, holes; text must be converted to outlines) and 3MF (with colours)
can be imported, so Forma can build on models made elsewhere.

## Licensing

The code belongs to the author. No open-source license is included on purpose.
Using a Swift-like syntax does not require any license from Apple — Forma does not use Swift itself.

## OpenSCAD conversion

The converter (`packages/core/src/scad/`) writes Forma code instead of running OpenSCAD code, so the result is a normal,
editable Forma model. It refuses a model with a clear reason rather than guessing: a converted model must build to the
same shape OpenSCAD makes (tests/scad/ checks size and volume against OpenSCAD). OpenSCAD transforms act around the
world origin, Forma's around the shape's own origin; the converter carries literal moves through rotations and falls
back to `.transform(matrix:)` when it can't. Helpers it needs (`scadRotate`, `scadIsList`, ...) are written into the file.
