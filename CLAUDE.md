# CLAUDE.md — working on Forma

Forma is a Swift-style language for 3D models, with its own geometry engine written from scratch.
Code goes in, an STL/3MF mesh ready for 3D printing comes out. Website: https://ivanmakhnyk.github.io/formacad/

Read these first:
- `docs/language.md` — the language reference (what users can write).
- `docs/design.md` — why the language and engine are the way they are. Don't "fix" deliberate choices.
- `docs/roadmap.md` — what is done, what is next, and the long-term ideas.

## Rules

1. **Two engines, one behaviour.** `python/forma.py` is the reference engine; `packages/core` (TypeScript) is the main
   one and must match it exactly: same sizes, volumes, error messages and error positions (line:column).
   Every language or geometry change goes into **both** engines, with a shared test.
2. **Shared tests are the contract.** `tests/run_tests.py` runs against any engine. Add a golden case
   (`tests/golden.json`, re-record with `--update` only after an intentional change) or an error case
   (`tests/errors/*.forma` with a `// expect: line:col message` comment).
3. **Everything on GitHub is in English** — code, comments, docs, examples, commit messages, the website.
4. **No runtime dependencies.** The engine, CLI and website use only the platform (Node 22.3+, browser APIs,
   Python standard library). The only dev dependency is TypeScript. Python's matplotlib is optional (`--preview`).
5. **Errors are for beginners and for AI.** Every error has a line, a column, plain words, and a hint when one
   is possible ("did you mean 'Sphere'?" — `difflib.ts` is a port of Python's difflib so both engines suggest the same).
   Errors point at the start of the call or label, not at `(`.
6. **Keep the language small and readable.** A non-programmer should understand a model by reading it.
   Prefer named arguments, units, and one obvious way to do things.
7. **Code is the user's property.** No open-source license has been added on purpose; don't add one.
8. The site is only published if tests pass (`.github/workflows/pages.yml`). CI compiles with TypeScript 5,
   so don't rely on newer TypeScript features (e.g. iterate a `FileList` with `Array.from`).

## Commands

```bash
npm install                  # once: TypeScript compiler
npm run build                # tsc → build/
npm test                     # build + core API tests + shared tests on the TS engine
npm run test:python          # shared tests on the Python engine
npm run build:site           # build + site-dist/
npm run serve                # preview the site at http://localhost:8080/
node build/cli/src/forma.js examples/snowman.forma --json      # run a model
python3 python/forma.py examples/snowman.forma --preview s.png  # 4-view picture (Python only)
```

CLI options (both engines): `-o out.stl`, `-D name=value`, `--quality draft|normal|fine`, `--check`, `--json`.

## Where things are

```
packages/core/src/
  lexer.ts parser.ts     source → AST (Swift-style syntax, units on numbers)
  values.ts              runtime values, units/dimensions
  interp.ts              the interpreter: builtins, shapes, methods, functions, components, import
  geometry.ts            mesh kernel: BSP CSG (csg.js-style), n-way union, T-junction repair,
                         watertight check, quickhull, ear clipping, extrude/revolve
  importers.ts           STL, OBJ(+MTL), SVG, 3MF readers (xml.ts, inflate.ts for zip)
  errors.ts difflib.ts   errors with positions and "did you mean" hints
  host.ts                file access abstraction (Node files, or MemoryHost in the browser)
  index.ts               public API: build({host, file, source?, defines?, quality?}) → {report, polys}; stlBytes
packages/cli/src/forma.ts  Node CLI, same JSON report as Python
packages/web/src/        website: app.ts, editor.ts (own textarea-overlay editor + highlight.ts),
                         viewer.ts (WebGL), worker.ts (engine in a Web Worker), exporters.ts (STL, 3MF),
                         share.ts (model compressed into the URL hash), markdown.ts (docs pages)
packages/web/site/       static files and style.css
scripts/                 build-site.mjs (site, examples manifest, llms.txt), serve.mjs, render-thumbnails.py
python/forma.py          reference engine in one file
examples/                example models; lib/ = fastener library; assets/ = files to import
tests/                   run_tests.py, golden.json, errors/, js/ (API), web/ (Playwright smoke test, optional)
```

## How 2D works inside

2D shapes are thin prisms (z from 0 to 1); cutters are stretched to z −1..2 so 2D booleans reuse the 3D kernel.
`.extrude()` / `.revolve()` take the outline back out. Keep this in mind when adding 2D operations.

## Adding a feature (checklist)

1. Syntax/semantics written down in `docs/language.md` first (short, with an example).
2. Python engine → TypeScript engine, same messages.
3. Shared tests (golden + at least one error case), both engines green.
4. If users see it: example in `examples/`, playground highlighting/completions in `packages/web`, `llms.txt` stays accurate.
5. Update `docs/roadmap.md`.
