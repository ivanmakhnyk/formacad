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
- "Did you mean" suggestions use a TypeScript port of Python's difflib (`packages/core/src/difflib.ts`), so error
  wording is identical across the CLI, Playground, and VSCode extension.
- `assert(cond, "message")` lets model authors write their own checks (e.g. "won't fit the printer").
- `--check` validates that the result is a closed (watertight) mesh before printing.

## The engine

- **Single TypeScript engine + Manifold WASM.** `packages/core` is the single implementation used by the CLI (Node),
  the website (Web Worker), and the VSCode extension. (An early Python prototype and pure-JS BSP CSG engine were
  replaced once Manifold WASM landed.)
- **Manifold WASM (`manifold-3d`)** powers fast, guaranteed-manifold 3D booleans, hulls, 2D offsets, slices,
  projections, and Minkowski sums. It is a mesh kernel like OpenSCAD's, not a B-rep kernel — mesh-based `.fillet()`
  and `.chamfer()` work on 2D shapes and 3D solids with edge selectors, while exact CAD fillets on arbitrary edges
  and STEP export would require a B-rep kernel.
- **2D is done with the 3D kernel**: 2D shapes are thin prisms (z 0..1), cutters stretched to z −1..2.
  One kernel, fewer bugs; `.extrude()` and `.revolve()` take the outline back out.
- **Quality levels** (`draft`, `normal`, `fine`) control segment counts instead of OpenSCAD's `$fn/$fa/$fs`.

## The website

- Static, hosted on GitHub Pages, **minimal dependencies** (no UI framework, no bundler): lightweight built-in code editor (textarea + highlighting
  overlay) used for instant startup, embeds, and offline fallback, progressively upgraded on the full Playground to Monaco Editor (loaded from jsDelivr CDN with Forma syntax highlighting, autocompletion, hover docs, and inline error markers); own WebGL viewer (with 60 FPS section-plane cutaway and vertex-snapping measurement ruler); the TypeScript + Manifold WASM engine in a Web Worker; and built-in STL/3MF/GLB/SVG/DXF/PDF exporters.
- Sharing puts the model in the URL (deflate-compressed in the hash), so no server is needed.
- `llms.txt` describes the language for AI tools.
- Published only when all core, golden, and Playwright browser smoke tests pass.

## Imports from other tools

STL, OBJ (with MTL colours), SVG (paths, arcs, holes; text must be converted to outlines), DXF (ASCII 2D with bulge arcs, `$INSUNITS`, and loop stitching), 3MF (with colours), and
PNG/DAT/CSV heightmaps (via `Surface`) can be imported, so Forma can build on models and assets made elsewhere.

## Licensing

Forma is open-source under the **Apache License 2.0** (`LICENSE`).
Using a Swift-like syntax does not require any license from Apple — Forma does not use Swift itself.

## OpenSCAD conversion

The converter (`packages/core/src/scad/`) writes Forma code instead of running OpenSCAD code, so the result is a normal,
editable Forma model. It refuses a model with a clear reason rather than guessing: a converted model must build to the
same shape OpenSCAD makes (tests/scad/ checks size and volume against OpenSCAD). OpenSCAD transforms act around the
world origin, Forma's around the shape's own origin; the converter carries literal moves through rotations and falls
back to `.transform(matrix:)` when it can't. Helpers it needs (`scadRotate`, `scadIsList`, ...) are written into the file.
