# CLAUDE.md — working on Forma

Forma is a Swift-style language for 3D models, with its own geometry engine written from scratch.
Code goes in, an STL/3MF mesh ready for 3D printing comes out. Website: https://ivanmakhnyk.github.io/formacad/

Read these first:
- `docs/language.md` — the language reference (what users can write).
- `docs/design.md` — why the language and engine are the way they are. Don't "fix" deliberate choices.
- `docs/roadmap.md` — what is done, what is next, and the long-term ideas.

## Rules

1. **TypeScript + Manifold engine.** `packages/core` (TypeScript + `manifold-3d` WASM) is the single engine used by
   the CLI, the website (Web Worker), and the VSCode extension (`packages/vscode`).
2. **Golden & error tests are the contract.** `tests/run_tests.mjs` runs every example and error case against the CLI.
   Add a golden case (`tests/golden.json`, re-record with `--update` only after an intentional change) or an error case
   (`tests/errors/*.forma` with a `// expect: line:col message` comment), plus core API tests in `tests/js/memory_host.test.mjs`
   (MCP, inspect and preview tests in `tests/js/mcp.test.mjs`).
3. **Everything on GitHub is in English** — code, comments, docs, examples, commit messages, the website.
4. **Minimal dependencies.** The engine, CLI and website use Node 22.3+, browser APIs, and `manifold-3d` (WASM).
   The only dev dependency is TypeScript.
5. **Errors are for beginners and for AI.** Every error has a line, a column, plain words, and a hint when one
   is possible ("did you mean 'Sphere'?").
   Errors point at the start of the call or label, not at `(`.
6. **Keep the language small and readable.** A non-programmer should understand a model by reading it.
   Prefer named arguments, units, and one obvious way to do things.
7. **License:** Forma is licensed under **Apache-2.0** (`LICENSE`). Keep license notices intact.
8. The site is only published if tests pass (`.github/workflows/pages.yml`). CI compiles with TypeScript 5,
   so don't rely on newer TypeScript features (e.g. iterate a `FileList` with `Array.from`).

## Commands

```bash
npm install                  # once: TypeScript and manifold-3d
npm run build                # tsc → build/
npm test                     # build + core API tests + golden/error tests
npm run build:site           # build + site-dist/
npm run serve                # preview the site at http://localhost:8080/
node build/cli/src/forma.js examples/snowman.forma --json
node build/cli/src/forma.js examples/snowman.forma --preview s.png
```

CLI options: `-o out.stl|3mf|glb|gltf|svg|dxf|pdf`, `-D name=value`, `--quality draft|normal|fine`, `--layer NAME`, `--export-layers DIR`, `--preview PNG`, `--preview-size WxH`, `--preview-view VIEW`, `--preview-camera X,Y,Z`, `--preview-target X,Y,Z`, `--preview-grid`, `--preview-grid-step MM`, `--preview-axes`, `--preview-bg HEX`, `--preview-section A=MM`, `--preview-edges`, `--preview-ao`, `--preview-dims`, `--preview-highlight`, `--inspect`, `--sweep`, `--sweep-max N`, `--animate DIR`, `--frames N`, `--watch`, `--list-std`, `--check`, `--json`, `--version`, plus subcommands `forma convert model.scad` and `forma mcp [--root DIR] [--timeout SECONDS]`.

## Where things are

```
packages/core/src/
  lexer.ts parser.ts     source → AST (Swift-style syntax, units on numbers)
  values.ts              runtime values, units/dimensions, fonts, layers
  interp.ts              the interpreter: builtins, shapes, methods, functions, components, import
  std.ts                 built-in std/*.forma loader (packages/core/std/)
  manifold.ts            Manifold WASM geometry backend
  geometry.ts bevel.ts   mesh utilities, T-junction repair, watertight check, fillets/chamfers, STL
  modeling.ts            high-level 3D ops: .shell(wall:, open:), Loft, and .sweep(path:)
  inspect.ts             build({inspect}) checks: bodies, floating, collisions, Union contacts, missed cutters, overhang
  sweep.ts               sweepParams(): builds + inspects combinations of param ranges, groups what breaks
  ttf.ts                 TrueType font parser (bundled Roboto Regular/Bold + custom .ttf)
  surface.ts             PNG/DAT heightmap decoder and watertight Surface mesh builder
  threemf.ts gltf.ts     3MF (with colours) and static glTF 2.0 / binary GLB exporters
  export2d.ts            2D SVG, DXF (R12), and 1:1 mm PDF exporters
  importers.ts           STL, OBJ(+MTL), SVG, DXF, 3MF readers (xml.ts, inflate.ts for zip)
  scad/                  OpenSCAD (.scad) → Forma converter (parser.ts, convert.ts, sources.ts, colors.ts)
  errors.ts difflib.ts   errors with positions and "did you mean" hints
  host.ts                file access abstraction (Node files, or MemoryHost in the browser)
  index.ts               public API: build({host, file, source?, defines?, quality?, layer?}) → {report, polys, layers}
packages/cli/src/        Node CLI (forma.ts), PNG preview renderer (preview.ts: presets, sections, edges, AO, highlights),
                         MCP stdio server (mcp.ts protocol + worker manager, mcp_worker.ts, mcp_tools.ts schemas/handlers)
packages/web/src/        website: app.ts, openscad.ts, editor.ts (textarea-overlay + highlight.ts),
                         viewer.ts (WebGL + section plane + ruler), worker.ts (engine in a Web Worker),
                         exporters.ts (STL, 3MF, GLB), share.ts (URL hash), markdown.ts (docs pages)
packages/web/site/       static files and style.css
packages/vscode/         VSCode extension: grammar, diagnostics, autocompletion, 3D WebGL preview, export
scripts/                 build-site.mjs (site, libraries, examples manifest, llms.txt), std-docs.mjs, serve.mjs, render-thumbnails.mjs
examples/                example models; lib/ = fastener library; assets/ = files to import
tests/                   run_tests.mjs, golden.json, errors/, scad/ (OpenSCAD converter), js/ (API + mcp.test.mjs), inspect/ (inspect fixtures),
                         web/ (Playwright smoke tests, run in CI before Pages deploy)
```

## How 2D works inside

2D shapes are thin prisms (z from 0 to 1); cutters are stretched to z −1..2 so 2D booleans reuse the 3D kernel.
`.extrude()` / `.revolve()` take the outline back out. Keep this in mind when adding 2D operations.

## Adding a feature (checklist)

1. Syntax/semantics written down in `docs/language.md` first (short, with an example).
2. Implement in `packages/core` (and `packages/cli` if CLI-facing).
3. Add golden/error tests (`tests/run_tests.mjs`) and core API tests (`tests/js/memory_host.test.mjs`).
4. If users see it: example in `examples/`, playground highlighting/completions in `packages/web`, `llms.txt` stays accurate.
5. Update `docs/roadmap.md`.
