# @forma/core

The Forma language engine in TypeScript + Manifold WASM: lexer, parser, interpreter, geometry kernel (booleans,
hull, Minkowski, extrusion, Loft, `.sweep()`, `.shell()`, fillets/chamfers, fonts, layers), STL/OBJ/SVG/DXF/3MF import,
OpenSCAD (`.scad`) → Forma conversion, and STL/3MF/glTF/GLB/SVG/DXF/1:1 PDF output.
Runs in Node.js, in the browser (Web Worker), and in editor extensions.

## Usage

```ts
import { build, MemoryHost, stlBytes } from '@forma/core';

const host = new MemoryHost({ '/project/main.forma': 'Sphere(r: 10mm)' });
const { report, polys } = build({ host, file: '/project/main.forma', defines: { size: '20mm' } });

if (report.ok) {
  console.log(report.size_mm, report.volume_mm3, report.watertight);
  const stl = stlBytes(polys!);              // Uint8Array, binary STL
} else {
  const { message, line, column } = report.error!;  // for underlining in an editor
}
```

`Host` is everything the engine needs from the outside world (reading files). `MemoryHost` keeps files
in memory (browser, tests); the CLI implements it with the disk.

## Structure

| File | What it does |
|---|---|
| `lexer.ts`, `parser.ts` | text → tokens → syntax tree (AST) |
| `interp.ts` | runs the program; all built-in functions and methods |
| `values.ts` | language values: numbers with units, shapes, modules |
| `geometry.ts`, `manifold.ts` | Manifold WASM booleans, primitives, 2D, hull, mesh repair, STL |
| `bevel.ts`, `modeling.ts` | 2D/3D fillets & chamfers, `.shell()`, `Loft`, `.sweep()` |
| `threemf.ts`, `gltf.ts`, `export2d.ts` | 3MF (with colours), static glTF 2.0 / GLB, 2D SVG/DXF/1:1 PDF |
| `importers.ts`, `surface.ts` | STL, OBJ (+MTL), SVG, DXF, 3MF, PNG/DAT/CSV heightmaps |
| `scad/` | OpenSCAD (`.scad`) → Forma converter |
| `xml.ts`, `inflate.ts` | own XML parser and zip/deflate reader (for SVG and 3MF) |
| `difflib.ts` | "did you mean …?" hints, an exact copy of Python's algorithm |
| `host.ts` | file access and path handling |
