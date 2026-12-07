# Forma CAD for Visual Studio Code

First-class support for [Forma](https://ivanmakhnyk.github.io/formacad/) (`.forma`) 3D CAD files in VSCode:

- **Syntax highlighting** (`.forma` TextMate grammar with units, built-in shapes, methods, and string interpolation `\(...)`)
- **Live diagnostics & hover docs** as you type — errors and *"did you mean"* hints underlined inline, plus Markdown hover documentation for shapes, methods, and keywords
- **Autocompletion** for shapes, booleans, `.methods`, and built-in `import "std/*.forma"` standard libraries
- **Interactive 3D WebGL Preview** side panel (`Forma: Open 3D Preview`) with orbit/pan/zoom, XY build-plate grid & axes, ortho/perspective toggle, 60 FPS section-plane cutaway (X/Y/Z + flip), click-to-measure ruler with vertex snapping, Normal/Ghost/Hidden/Solo layers, interactive `param` sliders & dropdowns, `.animate()` Play/Pause/Scrub timeline, `print()` log console, quality switcher, and PNG screenshots
- **One-click export** to **STL**, **3MF (with colours)**, **GLB (glTF 2.0)**, **2D SVG**, **2D DXF**, and **1:1 2D PDF**

## Developing locally

```bash
# From the repository root:
npm install
npm run build
npm run build:vscode
```

Then open `packages/vscode` in VSCode and press **F5** to launch an Extension Development Host window.

## Packaging a `.vsix`

```bash
# From the repository root (builds TypeScript + bundles the Forma core & Manifold WASM):
npm run build:vscode
cd packages/vscode
npx @vscode/vsce package --no-dependencies
```

Install the resulting `.vsix` in VSCode via **Extensions → `...` → Install from VSIX...**.
