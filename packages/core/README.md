# @forma/core

The Forma language engine in TypeScript: lexer, parser, interpreter, geometry kernel (BSP booleans,
hull, extrusion), STL/OBJ/SVG/3MF import and STL output. No dependencies — it runs in Node,
in the browser and in the VSCode extension.

Its behaviour matches the Python reference engine (`python/forma.py`) down to the error messages:
both pass the shared tests in `tests/`.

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
| `geometry.ts` | polygons, BSP booleans, primitives, 2D, hull, mesh repair, STL |
| `importers.ts` | STL, OBJ (+MTL), SVG, 3MF |
| `xml.ts`, `inflate.ts` | own XML parser and zip/deflate reader (for SVG and 3MF) |
| `difflib.ts` | "did you mean …?" hints, an exact copy of Python's algorithm |
| `host.ts` | file access and path handling |
