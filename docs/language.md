# The Forma language — reference

The complete description of the language. For a short project overview, see the [README](../README.md).

## Running

Install globally from [npm](https://www.npmjs.com/package/formacad) (requires Node.js 22.3+), or run with `npx formacad`:

```bash
npm install -g formacad                                # installs the 'forma' CLI

forma model.forma                                      # writes model.stl
forma model.forma -o model.3mf                         # writes 3MF with colours (or .glb / .gltf)
forma plate.forma -o plate.svg                         # writes 2D SVG (or .dxf / 1:1 .pdf) in mm
forma case.forma --layer Lid                           # export one named layer
forma case.forma --export-layers out/ -o .3mf          # export all layers as separate files
forma model.forma --preview model.png --preview-size 1200x900
forma model.forma --preview top.png --preview-view top --preview-grid --preview-axes
forma gear.forma --animate frames/ --frames 36         # render numbered PNG frames for .animate() params
forma cup.forma -D height=120mm                        # override a param
forma model.forma --watch                              # rebuild on file save
forma model.forma --check --json                       # check only, JSON report
forma model.forma --check --inspect                    # + floating parts, collisions, missed cuts, overhang
forma model.forma --check --sweep                      # try combinations of the param ranges, show which break
forma model.forma --preview cut.png --preview-section z=5 --preview-edges   # cut view with a solid cut face
forma model.forma --quality fine                       # draft | normal | fine
forma --list-std                                       # list built-in std/*.forma libraries
forma convert model.scad --units mm                    # convert OpenSCAD → Forma
forma mcp --root .                                     # MCP stdio server for AI assistants (files limited to .)
```

## The language in 2 minutes

```swift
// A comment
let wall = 2mm                                           // a value (cannot be changed)
param height = 90mm                                      // a parameter; override with -D height=...
param width  = 60mm in 20mm...150mm, step: 5mm           // optional min...max range & step for sliders
param style  = .round in [.round, .square, .hex]         // optional list of choices → dropdown
param angle  = 0deg in 0deg...360deg.animate(duration: 3) // optional .animate(...) for Playground & CLI frames

Sphere(r: 10mm)                // every shape in the file becomes part of the model
Box(width: 20mm, depth: 10mm, height: 5mm).at(x: 30mm)
```

- When `in min...max` (with optional `, step: ...`) or `in [...]` is omitted on a `param`, the playground infers slider bounds automatically from the default value.
- Out-of-range defaults or `-D` overrides (or unit mismatches like `1mm...5deg`) are reported as build errors.
- Adding `.animate(...)` to a ranged `param` enables animation in the Playground (Play/Pause/Scrub bar) and CLI (`--animate DIR` to export numbered PNG frames). Models without `.animate(...)` stay static with no animation UI.
  - Options (all optional): `duration:` (seconds, default `3`), `frames:` (frame count, default `24`), `loop:` (`.cycle` | `.bounce` | `.once`, default `.cycle`), `ease:` (`.linear` | `.in` | `.out` | `.inOut`, default `.linear`).
  - Normal builds (`forma model.forma`) always use the param's default value, so the static printable pose is preserved.

## Units

`mm`, `cm`, `m`, `deg`, `rad`. A number without units in a size means millimetres.
The language keeps track of units: `3mm * 4mm` = `12mm²`, `sqrt(25mm²)` = `5mm`, and `10mm + 45deg` is an error.
Trigonometry needs an angle with units: `sin(30deg)`, not `sin(30)`.

## 3D shapes
| Shape | Parameters | Placement |
|---|---|---|
| `Sphere` | `r:` or `d:`, `segments:` | centred at (0, 0, 0) |
| `Box` / `Cube` | `size:` (a number or `[x, y, z]`) or `width:`, `depth:`, `height:`; `center:` | centred in X/Y, bottom at Z = 0 |
| `Cylinder` | `r:`/`d:`, `h:`, `segments:`, `center:` | base at Z = 0 |
| `Cone` | `r1:`/`d1:`, `r2:`/`d2:` (default 0), `h:` | base at Z = 0 |
| `Torus` | `r:`/`d:` (ring), `tube:` (thickness) | centred at (0, 0, 0) |
| `Polyhedron` | `points: [[x, y, z], ...]`, `faces: [[i0, i1, i2, ...], ...]` | arbitrary closed mesh |
| `Surface` | `"photo.png"` / `"grid.dat"`, `heights: [[...]]`, or `{ x, y in ... }`; `width:`, `depth:`, `height:`, `base:`, `cols:`, `rows:`, `invert:`, `center:`, `maxRes:` | watertight heightmap solid standing on Z = 0 |

```swift
// Surface from a PNG lithophane, or from a math function { x, y in ... }
Surface("photo.png", width: 100mm, height: 3mm, base: 0.8mm, invert: true)
Surface(width: 60mm, depth: 60mm, cols: 32, rows: 32, base: 2mm) { x, y in
    2mm * sin(x / 8mm * 180deg) * cos(y / 8mm * 180deg) + 2mm
}
```

## 2D shapes and extrusion
| Shape | Parameters |
|---|---|
| `Circle` | `r:`/`d:`, `segments:` |
| `Rect` / `Square` | `size:` (a number or `[w, h]`) or `width:`, `height:` — always centred |
| `Polygon` | `points: [[x, y], ...]` or a regular polygon with `sides:` + `r:`/`d:` |
| `Text` | `text` (positional or `text:`), `size:`, `font:` (a `Font` value), `align:` (`.left`/`.center`/`.right`), `valign:` (`.baseline`/`.bottom`/`.center`/`.top`), `segments:` |

Define reusable typography styles with `Font(...)` (default bundled **Roboto** supports Latin Extended, Cyrillic/Ukrainian, Greek, and symbols; or pass a `.ttf` path):

```swift
Text("Forma").extrude(height: 2mm)                           // default Roboto 10mm, centered
Text("Привіт!", size: 12mm).extrude(height: 1.5mm)

let heading = Font(size: 14mm, weight: .bold)                // reusable Font value
let custom  = Font("myfont.ttf", size: 10mm, spacing: 1.1)   // custom .ttf file
let sub     = Font(heading, size: 8mm)                       // derive a smaller variant

Text("PART A", font: heading).extrude(height: 2mm)
heading.text("PART B").extrude(height: 2mm)                  // shorthand method on Font
```

2D shapes can be combined, subtracted and intersected just like 3D ones. They cannot be printed,
so turn them into 3D first:

```swift
Circle(d: 30mm).extrude(height: 5mm)                          // straight extrusion
star.extrude(height: 40mm, twist: 90deg, scale: 0.5)          // with twist and taper
profile.revolve()                                             // spin around the Z axis (x = radius, y = height)
profile.revolve(angle: 180deg)                                // part of a turn
Rect(size: 20mm).offset(r: 3mm).extrude(height: 4mm)          // grow/shrink 2D outline (rounded corners)
Rect(size: 20mm).offset(delta: -2mm, join: .miter)            // sharp offset (.round, .miter, .square)
part.slice(z: 10mm).extrude(height: 2mm)                      // 3D → 2D cross-section at z
part.project().extrude(height: 2mm)                           // 3D → 2D silhouette on the XY plane
Extrude(height: 10mm) { Circle(r: 5mm); Rect(size: 4mm) }     // block forms: Extrude, Revolve, Offset, Slice, Project
Loft(height: 60mm, smooth: true) { Circle(d: 40mm); Rect(size: 20mm); Circle(d: 15mm) }
Circle(d: 8mm).sweep(path: [[0mm, 0mm, 0mm], [0mm, 0mm, 25mm], [25mm, 0mm, 40mm]], smooth: true)
Circle(d: 2mm).sweep(path: Helix(r: 10mm, pitch: 5mm, turns: 4))
Circle(d: 6mm).sweep(path: Bezier(points: [[0mm, 0mm, 0mm], [25mm, 0mm, 10mm], [25mm, 0mm, 30mm], [0mm, 0mm, 40mm]]))
Polygon(points: Spline(points: [[20mm, 0mm], [0mm, 15mm], [-20mm, 0mm], [0mm, -15mm]], closed: true)).extrude(height: 5mm)
```

## Shape methods

.at(x:, y:, z:) (or .move), .rotate(x:, y:, z:) or .rotate(by: 30deg, around: [1, 1, 0]),
.scale(2) or .scale(x:, y:, z:), .resize(x:, y:, z:, auto:), .mirror(.x),
.transform(matrix:) (3×4 or 4×4 affine matrix — shear, skew, reflection, translation with `Length` in column 4),
.align(x:, y:, z:, to:, gap:), .above(other, gap:), .below(other), .leftOf(other), .rightOf(other), .inFrontOf(other), .behind(other),
.color(.orange), .color("#ff8800", opacity: 0.5),
.layer(.debug | .reference | .hidden | myLayer), .fillet(r:, edges:, segments:), .chamfer(size:, edges:), .shell(wall:, open:).

### Layers

Every shape belongs to `.default` unless assigned another layer. Built-in layers:
- `.default` — normal model (participates in booleans and exports to STL/3MF).
- `.debug` — participates in booleans (e.g. a cutter in `Difference`), plus highlighted translucent red in the playground; not exported on its own.
- `.reference` — translucent reference guide (e.g. a PCB or screw); excluded from booleans and export, still measurable via `.bbox`/`.width`.
- `.hidden` — excluded from booleans and export, hidden by default (can be toggled on in the Playground Layers panel).

Define reusable custom layers with `Layer(name, color:, opacity:, export:, overlay:, visible:)` and export individual layers from the CLI with `--layer Name`:

```swift
let lid         = Layer("Lid", color: .blue)
let electronics = Layer("Electronics", color: .green, opacity: 0.35, export: false)

Union {
    body
    lidShape.layer(lid)
    Import("arduino.stl").layer(electronics)
}
```

- `.fillet(r: 3mm)` and `.chamfer(1.5mm)` work on both 2D shapes (rounding/beveling all corners) and 3D shapes
  (`Box`, `Cylinder`, `Cone`, and general solids).
- `edges:` (3D only, default `.all`) accepts one selector or a list like `[.top, .vertical]`:
  `.all`, `.top`, `.bottom`, `.vertical`, `.horizontal`, `.x`, `.y`, `.z`, `.front` (`minY`), `.back` (`maxY`), `.left` (`minX`), `.right` (`maxX`).
  Selectors act in the shape's local coordinates (order-independent with `.at()` and `.rotate()`).

Rotation and scaling always happen around the shape's own origin, and `.at()` moves that origin.
So the order of `.at()` and `.rotate()` does not matter — this is easier for beginners.

Properties: `part.width`, `part.depth`, `part.height`, `part.volume` (mm³), `flat.area` (mm², for 2D),
`part.bbox.min`, `part.bbox.max`, `part.bbox.center`.

## Combining shapes
```swift
Union { a; b }           // join
Difference { a; b; c }   // cut all the following shapes out of the first one
Intersection { a; b }    // keep only the common part
Hull { a; b }            // convex hull: "shrink-wrap" the shapes (works for 2D too)
Minkowski { a; b }       // Minkowski sum: e.g. round a Box with a Sphere (works for 2D too)
```

A classic trick: a plate with rounded corners is a `Hull` of four cylinders (see `examples/bracket.forma`).

## Other files
```swift
import "std/fasteners.forma" as fasteners    // built-in standard library
fasteners.ScrewHole(size: 3, depth: 5mm)

import "lib/fasteners.forma" as local        // local library with a namespace
import "lib/fasteners.forma"                 // or bring everything into your file
ScrewHole(size: 3)

let part = Import("goblet.stl")              // a ready-made model as a shape
let gem  = Import("gem.obj", up: .y)         // OBJ from Blender: Y-up → Z-up
let lid  = Import("project.3mf", object: "Lid")  // one part of a slicer project
let logo = Import("logo.svg", center: true)  // an SVG becomes a 2D shape
let cut  = Import("part.dxf", center: true)  // an ASCII DXF becomes a 2D shape
logo.extrude(height: 3mm)
```

- `import` goes at the top of the file; relative paths are resolved next to the importing file.
- Paths starting with `std/` resolve to the 8 built-in standard libraries (`std/fasteners.forma`, `std/joints.forma`, `std/enclosures.forma`, `std/electronics.forma`, `std/mechanics.forma`, `std/threads.forma`, `std/gridfinity.forma`, `std/patterns.forma`) in both the CLI and the browser playground.
- A library provides its `let`, `func`, `component` and `param` (as constants). Its shapes and `export` are not added to your model.
- If a name from a library clashes with one of yours, the engine asks you to use `as`. Import cycles are detected too.
- `Import` reads:
  - `.stl` — binary and ASCII;
  - `.obj` — triangles and polygons, every index form (`1`, `1/2`, `1//3`, `-1`), colours from `.mtl` (`Kd`);
  - `.3mf` — files from PrusaSlicer, Bambu Studio, Cura and others: units (microns…metres), material colours
    (`basematerials`, `colorgroup`), transforms, components and models stored in separate files of the archive
    (as in Bambu Studio projects). `object: "Name"` takes a single part; a misspelled name lists the available ones;
  - `.svg` — `path` (every command, including curves and arcs), `rect` (with rounded corners), `circle`, `ellipse`,
    `polygon`, `polyline`, group transforms. Holes in outlines (as in the letters "O" and "A") are respected.
    The size comes from `width`/`height` in mm and `viewBox`; without units 96 dpi is assumed, change it with `dpi: 72`.
    Convert text in an SVG to outlines first (in Inkscape: Path → Object to Path).
  - `.dxf` — ASCII DXF 2D outlines: `LWPOLYLINE` / `POLYLINE` (including bulge arcs), `CIRCLE`, `ELLIPSE`, `SPLINE`, and connected `LINE`/`ARC` loops. Respects `$INSUNITS` (inches, mm, cm, m) and nested holes.
- `center: true` centres the imported model in X/Y.
- If an imported mesh is not closed, the engine warns that booleans with it may give wrong results.

## Watertight meshes

After boolean operations the engine checks that the resulting mesh is closed (0 open edges).
The result is shown in the report (`closed: yes (watertight)`) and in `--json` (`watertight`).
Note that watertightness verifies manifold mesh closure — still check overhangs, wall thickness,
and bed adhesion in your slicer before printing.

## Logic
```swift
for i in 0..<8 { ... }                         // 0..<8 = 0…7,  1...3 = 1, 2, 3
for x in stride(from: 0mm, to: 50mm, by: 10mm) { ... }   // with a step, as in Swift
ForEach([1mm, 2mm]) { r in Sphere(r: r) }
if height > 100mm { ... } else { ... }
let wall = thin ? 1.2mm : 2mm                  // ternary operator

let sizes = [10mm, 20mm, 30mm]
sizes[0]  sizes.count  sizes.first  sizes.last  point.x  point.y  point.z
sizes.map { s in s * 2 }    sizes.filter { s in s > 15mm }    concat(a, b)
sizes.contains(20mm)        sizes.firstIndex(of: 20mm)        sizes.firstIndex { s in s > 15mm }
sizes.find(default: 0mm) { s in s > 15mm }                    sizes.reverse()
sizes.sort()                sizes.sort { a, b in a > b }      sizes.reduce(0mm) { acc, s in acc + s }
```

Note: `+` and `-` on lists work element by element, like vectors (`[1mm, 2mm] + [3mm, 4mm]` = `[4mm, 6mm]`).
To join lists, use `concat`.

### Type checks
```swift
typeOf(10mm)      // "Length" (also "Number", "Angle", "Area", "Volume", "String", "Bool", "List", "Shape", "Enum", "Function", struct name)
isLength(10mm)    // true (also isNumber, isAngle, isArea, isVolume, isString, isBool, isList, isShape, isFunction)
```

### Text & strings
```swift
let label = "M\(size) — \(width)x\(depth)"       // Swift-style \(expr) interpolation
let full  = "Part " + label                      // + concatenation with values or strings

label.count    label[0]    label.first    label.last
"  Forma  ".trim().upper()                       // "FORMA"
"A,B,C".split(",").join(" · ")                   // "A · B · C"
"abc".chars()                                    // ["a", "b", "c"]
"M3x12".contains("M3")                           // true (also .startsWith, .endsWith)
"v1-old".replace("old", "new")                   // "v1-new" (plain replace)
"M3 x 12mm".replace(regex: "\\d+", with: "#")    // "M# x #mm" (RegExp; default flags: "g")
"foo-12".replace(regex: "([a-z]+)-(\\d+)", with: "$2:$1", flags: "gi")
chr(65)                                          // "A" (Unicode code point → text)
ord("A")                                         // 65  (first Unicode code point → Number)
```

## Functions and components
```swift
func hyp(a: Length, b: Length) -> Length {   // a function returns a value
    sqrt(a * a + b * b)                      // a single expression needs no return
}

let ease = { t in t * t * (3 - 2 * t) }      // first-class closure value (callable as ease(0.5) or passed to .map/.filter)

component Plate(thickness: Length = 2mm) {    // a component creates shapes
    Difference {
        Box(width: 40mm, depth: 30mm, height: thickness)
        children                              // the shapes from the { } block of the call
    }
}

Plate(thickness: 3mm) {
    Cylinder(d: 5mm, h: 10mm).at(x: 12mm)
}
```

### Structs (custom record types)
```swift
struct BearingSpec {
    od: Length = 22mm
    id: Length = 8mm
    width: Length = 7mm

    func radius() -> Length {
        od / 2
    }
}

let b608 = BearingSpec()
let b625 = BearingSpec(od: 16mm, id: 5mm, width: 5mm)
let wide = b625.with(width: 9mm)     // immutable copy with updated fields
Cylinder(d: b625.od, h: wide.width)
```

For a full data-driven example using `struct` + grid loops, see `examples/remote_control.forma` ([open in Playground](play.html?example=remote_control)).

## Math

Names follow Swift: `abs`, `sign`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`, `pow` (or `^`),
`exp`, `log` (natural), `log10`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`,
`norm`, `dot`, `cross`, `pi`, and `%` (remainder).

### Deterministic randomness (`Random`)
```swift
param seed = 42 in 1...999
let rng = Random(seed: seed)               // deterministic PRNG (same seed → same mesh everywhere)

let x = rng.next(in: -30mm...30mm)         // unit-aware float (Length, Angle, or Number; default 0...1)
let n = rng.int(in: 1...6)                 // whole integer in inclusive range
let b = rng.bool(chance: 0.3)              // true 30% of the time
let c = rng.pick([.red, .blue, .orange])   // random element from a list
let r = rng.list(count: 10, in: 2mm...8mm) // list of 10 random Lengths
```

## Checks and output
```swift
let part = Plate()
assert(part.height <= 250mm, "won't fit the printer")
print("size:", part.width, part.depth, part.height)
export part              // without export, every top-level shape is exported
```

## Errors

Errors point to the line and column and suggest a fix:

```
model.forma:2:5: error: unknown name 'Spher' (did you mean 'Sphere'?)
        Spher(r: 10mm)
        ^
```

With `--json` the same error comes as `{"ok": false, "error": {"message", "line", "column", "kind", "hint", "excerpt"}}`,
so an AI assistant can read it and fix the code by itself. `kind` is one of `syntax`, `name`, `unit`, `type`,
`geometry`, `io`, `timeout`; `hint` is the suggestion on its own (it stays inside `message` too); `excerpt` is
the source line with a caret.

## Checking a model for printing (inspect)

`forma model.forma --check --inspect` (or `--inspect --json`, or the MCP tool `forma_check` with `inspect: true`)
adds checks that "watertight" does not cover:

```
  bodies:    2   overhang: 0%   plate contact: 900 mm²
  warning:   1 of 2 bodies do not reach the build plate (they float) — connect them or move them down
```

- `bodies`: the separate solids, each with volume, bounding box, `on_plate` and the line it most likely comes from.
- `floating`: bodies that do not reach the lowest Z, with the gap to the nearest other body.
- `intersections`: separate shapes that overlap. Shapes on different export layers always count; shapes in the
  same layer count only when the overlap is deeper than 1 mm. Overlap **inside** a `Union { }` or a component
  is normal CSG practice and is never reported.
- `union_issues`: inside a `Union` or a component, parts that only touch along an edge or at a point
  (`touch_only`; a shared face is fine), parts that hang in the air (`gap`), exact `duplicate`s and `buried` parts.
- `noop_differences`: every `Difference` cutter is checked on its own against the original base; a cutter that
  removes nothing (a hole that misses the wall) is listed with its line.
- `overhang_area_mm2` / `overhang_pct` (faces more than 45° from vertical, `-0.99 ≤ nz < -0.707`) and
  `bridge_area_mm2` (flat ceilings, `nz < -0.99`) do not overlap; `plate_contact_mm2` is what rests on the
  plate, with a warning when a part stands on an edge or a point.

Preview flags that help to see these problems: `--preview-highlight` (floating bodies red, collision boxes
orange, missed cutters magenta), `--preview-section z=5` (a plane cut with a solid red-orange cut face),
`--preview-edges`, `--preview-ao` and `--preview-dims`.

### Checking every param combination (sweep)

A part that is fine with its default sizes can break at others. `forma model.forma --check --sweep` (or `--sweep --json`,
or the MCP tool `forma_check` with `sweep: true`) builds the model with combinations of its params, runs the inspect
checks on each one, and shows the values that break it:

```
  sweep:     336 of 336 combinations tested, 14 with errors, 266 with warnings (0.9s)
  error:     plate.forma:9:1: assertion failed: the 35mm hole is wider than the plate
             in 12 of 336, seen at width = 30mm and hole = 35mm; e.g. -D width=30mm -D hole=35mm
```

- Swept params: ranges (`in 1mm...4mm, step: 0.5mm`), choices (`in [.round, .hex]`) and `true`/`false`. Other params keep
  their default. A param set with `-D` (MCP: `defines`) keeps that value, which makes the sweep smaller.
- At most 200 combinations are built (`--sweep-max N`; MCP: `sweep: N`). When there are more, each range gets the default,
  the ends and evenly spaced steps in between. Combinations that change the fewest params come first.
- `exhaustive` is `true` only when every allowed value was tested in every combination. `stopped` says why some
  combinations were left out: `limit`, or `time` (the MCP server ends the sweep before its `--timeout`).
- An `error` is a combination that does not build or gives an open mesh; `sweep.ok` is then `false` and the CLI exits
  with code 1. A `warning` is an inspect finding, plus `separate_bodies`: the model falls into more pieces than by default.
- `when` lists the tested values at which a problem was seen, `examples` has up to 3 combinations to try, and
  `at_default` marks problems that the default model has too.

## Converting OpenSCAD models

Open an OpenSCAD model on the website's [OpenSCAD page](https://ivanmakhnyk.github.io/formacad/openscad.html)
(paste a link or drop `.scad` files or a `.zip`), or run `forma convert model.scad`. The converter writes readable
Forma code: Customizer parameters become `param`s, modules become components, `use <file>` becomes an `import`.

```
forma convert box.scad --units inch     # → box.forma, sizes in mm
```

- Plain OpenSCAD converts: shapes, transforms (also `multmatrix`), booleans, extrusions, `hull`, `minkowski`,
  `offset`, `text`, modules with `children()`, functions, loops, list comprehensions and `include`/`use`.
- When a model can't be converted, every reason is listed with its line: function literals, BOSL2/BOSL/NopSCADlib/dotSCAD,
  imported meshes and `surface()`, and include files that were not found.
- Things that may differ slightly are listed as warnings (fonts, `rands()` values, `undef`). `$fa`/`$fs` are left to Forma's quality setting.

## Current limitations

- The kernel is mesh-based (like OpenSCAD's): `.fillet()` and `.chamfer()` work on 2D outlines and 3D shapes (with edge selectors), but CAD-native STEP export is not available yet.
- Versioned external packages are not yet available (built-in `std/*.forma` libraries and local `.forma` files are supported).
- See [roadmap.md](roadmap.md) for what is planned.
