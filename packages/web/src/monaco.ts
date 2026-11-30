// Optional Monaco Editor integration loaded from CDN with Forma syntax highlighting,
// context-aware autocompletion, hover documentation, and inline error markers.
// Falls back silently to the built-in CodeEditor when offline or in embedded mode.

import type { EditorAdapter, EditorError, EditorOptions } from './editor.js';

const MONACO_VERSION = '0.52.2';
const MONACO_BASE = `https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min`;
const MONACO_VS = `${MONACO_BASE}/vs`;
const LOAD_TIMEOUT_MS = 8000;

interface SnippetEntry {
  name: string;
  snippet: string;
  detail: string;
  doc?: string;
}

const BUILTIN_SNIPPETS: SnippetEntry[] = [
  { name: 'Box', snippet: 'Box(width: ${1:20mm}, depth: ${2:20mm}, height: ${3:10mm})', detail: '3D box centred in X/Y, base at Z = 0' },
  { name: 'Sphere', snippet: 'Sphere(r: ${1:10mm})', detail: '3D sphere centred at origin' },
  { name: 'Cylinder', snippet: 'Cylinder(d: ${1:10mm}, h: ${2:20mm})', detail: '3D cylinder standing on Z = 0' },
  { name: 'Cone', snippet: 'Cone(r1: ${1:10mm}, r2: ${2:0mm}, h: ${3:20mm})', detail: '3D cone or frustum standing on Z = 0' },
  { name: 'Torus', snippet: 'Torus(r: ${1:15mm}, tube: ${2:3mm})', detail: '3D torus centred at origin' },
  { name: 'Polyhedron', snippet: 'Polyhedron(points: [${1}], faces: [${2}])', detail: 'Arbitrary closed mesh from points and faces' },
  { name: 'Surface', snippet: 'Surface(width: ${1:60mm}, depth: ${2:60mm}, base: ${3:2mm}) { x, y in\n    ${4:2mm}\n}', detail: 'Heightmap solid from PNG, .dat, heights:, or math closure' },
  { name: 'Circle', snippet: 'Circle(d: ${1:20mm})', detail: '2D circle centred at origin' },
  { name: 'Rect', snippet: 'Rect(width: ${1:30mm}, height: ${2:20mm})', detail: '2D rectangle centred at origin' },
  { name: 'Polygon', snippet: 'Polygon(points: [${1}])', detail: '2D polygon or regular polygon (sides:, d:)' },
  { name: 'Text', snippet: 'Text("${1:Forma}", size: ${2:10mm})', detail: '2D text outline (bundled Roboto or custom Font)' },
  { name: 'Font', snippet: 'Font(size: ${1:10mm}, weight: .${2|regular,bold|})', detail: 'Reusable typography style' },
  { name: 'Layer', snippet: 'Layer("${1:Lid}", color: .${2:blue})', detail: 'Reusable custom layer (export:, opacity:, visible:)' },
  { name: 'Random', snippet: 'Random(seed: ${1:42})', detail: 'Deterministic unit-aware random generator' },
  { name: 'Union', snippet: 'Union {\n    ${1}\n}', detail: 'Boolean union of child shapes' },
  { name: 'Difference', snippet: 'Difference {\n    ${1}\n}', detail: 'Boolean subtraction (first shape minus the rest)' },
  { name: 'Intersection', snippet: 'Intersection {\n    ${1}\n}', detail: 'Boolean intersection of child shapes' },
  { name: 'Hull', snippet: 'Hull {\n    ${1}\n}', detail: 'Convex hull (2D or 3D)' },
  { name: 'Loft', snippet: 'Loft(height: ${1:50mm}, smooth: ${2|false,true|}) {\n    ${3}\n}', detail: 'Transition smoothly between 2D cross-section profiles' },
  { name: 'Helix', snippet: 'Helix(r: ${1:12mm}, pitch: ${2:5mm}, turns: ${3:4})', detail: '3D helical point path for .sweep(path:)' },
  { name: 'Bezier', snippet: 'Bezier(points: [${1:[0mm, 0mm, 0mm], [20mm, 0mm, 10mm], [20mm, 0mm, 30mm]}], segments: ${2:24})', detail: '2D or 3D Bezier curve point list' },
  { name: 'Spline', snippet: 'Spline(points: [${1:[0mm, 0mm], [10mm, 15mm], [20mm, 0mm]}], closed: ${2|false,true|})', detail: 'Smooth Catmull-Rom spline point list' },
  { name: 'Minkowski', snippet: 'Minkowski {\n    ${1}\n}', detail: 'Minkowski sum (2D or 3D)' },
  { name: 'Import', snippet: 'Import("${1:part.stl}")', detail: 'Import STL, OBJ, 3MF, SVG, or DXF' },
];

const METHOD_SNIPPETS: SnippetEntry[] = [
  { name: 'at', snippet: 'at(x: ${1:0mm}, y: ${2:0mm}, z: ${3:0mm})', detail: 'Move shape by (x, y, z)' },
  { name: 'rotate', snippet: 'rotate(z: ${1:45deg})', detail: 'Rotate shape around its own origin' },
  { name: 'scale', snippet: 'scale(${1:2})', detail: 'Scale shape uniformly or per-axis (x:, y:, z:)' },
  { name: 'resize', snippet: 'resize(x: ${1:50mm}, auto: true)', detail: 'Resize shape to exact dimensions' },
  { name: 'mirror', snippet: 'mirror(.${1|x,y,z|})', detail: 'Mirror shape across an axis' },
  { name: 'transform', snippet: 'transform(matrix: [[1, 0, 0, ${1:0mm}], [0, 1, 0, 0mm], [0, 0, 1, 0mm]])', detail: 'Apply a 3x4 or 4x4 affine transform matrix' },
  { name: 'align', snippet: 'align(x: .${1|center,left,right|}, to: ${2:base})', detail: 'Align shape to another shape along X, Y, or Z' },
  { name: 'above', snippet: 'above(${1:base}, gap: ${2:0mm})', detail: 'Place shape directly above (+Z) another shape' },
  { name: 'below', snippet: 'below(${1:base}, gap: ${2:0mm})', detail: 'Place shape directly below (-Z) another shape' },
  { name: 'leftOf', snippet: 'leftOf(${1:base}, gap: ${2:0mm})', detail: 'Place shape to the left (-X) of another shape' },
  { name: 'rightOf', snippet: 'rightOf(${1:base}, gap: ${2:0mm})', detail: 'Place shape to the right (+X) of another shape' },
  { name: 'inFrontOf', snippet: 'inFrontOf(${1:base}, gap: ${2:0mm})', detail: 'Place shape in front (-Y) of another shape' },
  { name: 'behind', snippet: 'behind(${1:base}, gap: ${2:0mm})', detail: 'Place shape behind (+Y) of another shape' },
  { name: 'color', snippet: 'color(.${1|orange,blue,green,red,gray,white,yellow,purple,teal,black|})', detail: 'Set shape colour' },
  { name: 'layer', snippet: 'layer(.${1|default,debug,reference,hidden|})', detail: 'Assign shape to a layer' },
  { name: 'fillet', snippet: 'fillet(r: ${1:2mm}, edges: .${2|all,vertical,horizontal,top,bottom|})', detail: 'Round edges (2D or 3D)' },
  { name: 'chamfer', snippet: 'chamfer(${1:1mm}, edges: .${2|all,vertical,horizontal,top,bottom|})', detail: 'Bevel edges (2D or 3D)' },
  { name: 'shell', snippet: 'shell(wall: ${1:2mm}, open: .${2|top,none,bottom|})', detail: 'Hollow a 3D solid with uniform wall thickness' },
  { name: 'extrude', snippet: 'extrude(height: ${1:5mm})', detail: 'Extrude 2D shape into 3D' },
  { name: 'revolve', snippet: 'revolve(angle: ${1:360deg})', detail: 'Revolve 2D profile around Z axis' },
  { name: 'sweep', snippet: 'sweep(path: [${1:[0mm, 0mm, 0mm], [0mm, 0mm, 25mm]}], smooth: ${2|true,false|})', detail: 'Sweep 2D profile along a 3D path' },
  { name: 'offset', snippet: 'offset(r: ${1:2mm})', detail: 'Grow or shrink 2D outline' },
  { name: 'slice', snippet: 'slice(z: ${1:5mm})', detail: 'Cross-section 3D shape into 2D at z' },
  { name: 'project', snippet: 'project()', detail: 'Project 3D silhouette onto XY plane' },
  { name: 'range', snippet: 'range(${1:10mm}, ${2:100mm}, step: ${3:1mm})', detail: 'Constrain a param to a slider range' },
  { name: 'options', snippet: 'options([${1:"small", "medium", "large"}])', detail: 'Constrain a param to a dropdown list of options' },
  { name: 'animate', snippet: 'animate(duration: ${1:3}, loop: .${2|cycle,bounce,once|}, ease: .${3|linear,inOut,in,out|})', detail: 'Make a ranged param animatable in Playground & CLI' },
  // List & collection methods
  { name: 'map', snippet: 'map { ${1:x} in ${2:x} }', detail: 'Transform each element in a list' },
  { name: 'filter', snippet: 'filter { ${1:x} in ${2:true} }', detail: 'Keep list elements matching a predicate' },
  { name: 'reduce', snippet: 'reduce(${1:0}) { ${2:acc}, ${3:x} in ${4:acc + x} }', detail: 'Fold a list into a single value' },
  { name: 'contains', snippet: 'contains(${1:item})', detail: 'Return true if list contains item' },
  { name: 'firstIndex', snippet: 'firstIndex(${1:item})', detail: 'Return index of first match, or -1' },
  { name: 'find', snippet: 'find { ${1:x} in ${2:true} }', detail: 'Return first element matching predicate' },
  { name: 'reverse', snippet: 'reverse()', detail: 'Return a reversed copy of a list' },
  { name: 'sort', snippet: 'sort()', detail: 'Return a sorted copy of a list' },
  // Bounding box / shape properties
  { name: 'size', snippet: 'size', detail: 'Bounding box size { x, y, z }' },
  { name: 'min', snippet: 'min', detail: 'Bounding box minimum corner { x, y, z }' },
  { name: 'max', snippet: 'max', detail: 'Bounding box maximum corner { x, y, z }' },
  { name: 'center', snippet: 'center', detail: 'Bounding box centre { x, y, z }' },
  { name: 'count', snippet: 'count', detail: 'Number of elements in list or characters in string' },
];

const FUNC_SNIPPETS: SnippetEntry[] = [
  { name: 'sin', snippet: 'sin(${1:30deg})', detail: 'Sine of an angle' },
  { name: 'cos', snippet: 'cos(${1:30deg})', detail: 'Cosine of an angle' },
  { name: 'tan', snippet: 'tan(${1:30deg})', detail: 'Tangent of an angle' },
  { name: 'asin', snippet: 'asin(${1:0.5})', detail: 'Arc sine returning an angle' },
  { name: 'acos', snippet: 'acos(${1:0.5})', detail: 'Arc cosine returning an angle' },
  { name: 'atan', snippet: 'atan(${1:1})', detail: 'Arc tangent returning an angle' },
  { name: 'atan2', snippet: 'atan2(${1:y}, ${2:x})', detail: 'Two-argument arc tangent returning an angle' },
  { name: 'sqrt', snippet: 'sqrt(${1:x})', detail: 'Square root (preserves units: sqrt(25mm²) == 5mm)' },
  { name: 'abs', snippet: 'abs(${1:x})', detail: 'Absolute value' },
  { name: 'min', snippet: 'min(${1:a}, ${2:b})', detail: 'Minimum of values' },
  { name: 'max', snippet: 'max(${1:a}, ${2:b})', detail: 'Maximum of values' },
  { name: 'clamp', snippet: 'clamp(${1:x}, ${2:lo}, ${3:hi})', detail: 'Clamp x between lo and hi' },
  { name: 'lerp', snippet: 'lerp(${1:a}, ${2:b}, ${3:0.5})', detail: 'Linear interpolation between a and b' },
  { name: 'floor', snippet: 'floor(${1:x})', detail: 'Round down to integer' },
  { name: 'ceil', snippet: 'ceil(${1:x})', detail: 'Round up to integer' },
  { name: 'round', snippet: 'round(${1:x})', detail: 'Round to nearest integer' },
  { name: 'pow', snippet: 'pow(${1:base}, ${2:exp})', detail: 'Raise base to exponent' },
  { name: 'exp', snippet: 'exp(${1:x})', detail: 'Exponential e^x' },
  { name: 'log', snippet: 'log(${1:x})', detail: 'Natural logarithm' },
  { name: 'pi', snippet: 'pi', detail: 'Mathematical constant π ≈ 3.14159' },
  { name: 'assert', snippet: 'assert(${1:cond}, "${2:message}")', detail: 'Fail the build with a message if condition is false' },
  { name: 'print', snippet: 'print(${1:value})', detail: 'Print a value to the console' },
  { name: 'warn', snippet: 'warn("${1:message}")', detail: 'Emit a warning to the console' },
  { name: 'chr', snippet: 'chr(${1:65})', detail: 'Unicode character from code point' },
  { name: 'ord', snippet: 'ord("${1:A}")', detail: 'Unicode code point of first character' },
  { name: 'typeOf', snippet: 'typeOf(${1:value})', detail: 'Return the type name of a value as text' },
  { name: 'isNumber', snippet: 'isNumber(${1:x})', detail: 'True if value is a unitless number' },
  { name: 'isLength', snippet: 'isLength(${1:x})', detail: 'True if value is a Length' },
  { name: 'isAngle', snippet: 'isAngle(${1:x})', detail: 'True if value is an Angle' },
  { name: 'isString', snippet: 'isString(${1:x})', detail: 'True if value is a String' },
  { name: 'isBool', snippet: 'isBool(${1:x})', detail: 'True if value is a Bool' },
  { name: 'isList', snippet: 'isList(${1:x})', detail: 'True if value is a List' },
  { name: 'isShape', snippet: 'isShape(${1:x})', detail: 'True if value is a 2D or 3D Shape' },
  { name: 'isFunction', snippet: 'isFunction(${1:x})', detail: 'True if value is a Function or closure' },
];

const KEYWORD_SNIPPETS: SnippetEntry[] = [
  { name: 'param', snippet: 'param ${1:width} = ${2:40mm}.range(${3:10mm}, ${4:100mm})', detail: 'Declare a customizable parameter' },
  { name: 'let', snippet: 'let ${1:name} = ${2:value}', detail: 'Bind an immutable value' },
  { name: 'func', snippet: 'func ${1:name}(${2:x}: Length) {\n    return ${3:x}\n}', detail: 'Define a pure function' },
  { name: 'component', snippet: 'component ${1:Part}(${2:width}: Length = ${3:20mm}) {\n    ${4:Box(width: width, depth: width, height: 10mm)}\n}', detail: 'Define a reusable 3D/2D component' },
  { name: 'struct', snippet: 'struct ${1:Spec} {\n    ${2:width}: Length = ${3:10mm}\n}', detail: 'Define a custom immutable record type' },
  { name: 'for', snippet: 'for ${1:i} in 0..<${2:4} {\n    ${3}\n}', detail: 'Loop over a range or list' },
  { name: 'if', snippet: 'if ${1:condition} {\n    ${2}\n}', detail: 'Conditional block' },
  { name: 'import', snippet: 'import "${1:std/fasteners.forma}" as ${2:F}', detail: 'Import a Forma library or file' },
  { name: 'export', snippet: 'export ${1:part}', detail: 'Explicitly select which shape to export' },
];

const STD_LIBS: [string, string][] = [
  ['std/fasteners.forma', 'Metric bolts, nuts, washers, heat-set inserts, counterbores'],
  ['std/joints.forma', 'Snap-fits, dovetails, finger joints, hinges, living hinges'],
  ['std/enclosures.forma', 'Snap-lid & screw-mount boxes, vents, standoffs, cable slots'],
  ['std/electronics.forma', 'USB-C, Arduino, Raspberry Pi, ESP32, fan & OLED mounts'],
  ['std/mechanics.forma', 'Spur/herringbone gears, GT2 pulleys, bearings, racks, springs'],
  ['std/threads.forma', 'ISO metric & bottle/pipe 3D-printable threads'],
  ['std/gridfinity.forma', 'Gridfinity baseplates and modular storage bins'],
  ['std/patterns.forma', 'Grid, radial, hex, and path repetition helpers'],
];

const DOT_ENUMS: Record<string, string[]> = {
  color: ['orange', 'blue', 'green', 'red', 'gray', 'white', 'yellow', 'purple', 'teal', 'black', 'silver', 'gold', 'coral', 'navy'],
  edges: ['all', 'vertical', 'horizontal', 'top', 'bottom'],
  open: ['top', 'bottom', 'none'],
  mirror: ['x', 'y', 'z'],
  loop: ['cycle', 'bounce', 'once'],
  ease: ['linear', 'inOut', 'in', 'out'],
  layer: ['default', 'debug', 'reference', 'hidden'],
  weight: ['regular', 'bold'],
  align: ['center', 'left', 'right', 'front', 'back', 'top', 'bottom'],
};

const HOVER_DOCS = new Map<string, { sig: string; doc: string }>();
for (const entry of [...BUILTIN_SNIPPETS, ...METHOD_SNIPPETS, ...FUNC_SNIPPETS, ...KEYWORD_SNIPPETS]) {
  const sig = entry.snippet
    .replace(/\$\{\d+\|([^}]+)\|\}/g, (_, opts: string) => opts.split(',')[0])
    .replace(/\$\{\d+:([^}]+)\}/g, '$1')
    .replace(/\$\{\d+\}/g, '')
    .split('\n')[0];
  HOVER_DOCS.set(entry.name, { sig, doc: entry.doc ?? entry.detail });
}

let monacoPromise: Promise<any> | null = null;
let formaRegistered = false;

/** Dynamically loads Monaco Editor from jsDelivr AMD CDN, or rejects if offline/timed out. */
export function loadMonaco(): Promise<any> {
  if ((window as any).monaco?.editor) return Promise.resolve((window as any).monaco);
  if (monacoPromise) return monacoPromise;

  monacoPromise = new Promise((resolve, reject) => {
    let settled = false;
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      monacoPromise = null;
      reject(reason);
    };
    const timer = window.setTimeout(() => fail(new Error('Monaco CDN timeout')), LOAD_TIMEOUT_MS);

    const onLoaderReady = () => {
      try {
        const req = (window as any).require;
        if (!req || typeof req.config !== 'function') {
          window.clearTimeout(timer);
          fail(new Error('Monaco AMD loader unavailable'));
          return;
        }
        const workerSrc = `self.MonacoEnvironment={baseUrl:'${MONACO_BASE}/'};importScripts('${MONACO_VS}/base/worker/workerMain.js');`;
        (window as any).MonacoEnvironment = {
          getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(workerSrc)}`,
        };
        req.config({ paths: { vs: MONACO_VS } });
        req(['vs/editor/editor.main'], (monaco: any) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          registerFormaLanguage(monaco);
          resolve(monaco);
        }, (err: unknown) => {
          window.clearTimeout(timer);
          fail(err);
        });
      } catch (err) {
        window.clearTimeout(timer);
        fail(err);
      }
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-monaco-loader]');
    if (existing) {
      if ((window as any).require?.config) onLoaderReady();
      else {
        existing.addEventListener('load', onLoaderReady, { once: true });
        existing.addEventListener('error', () => { window.clearTimeout(timer); fail(new Error('Monaco loader script failed')); }, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = `${MONACO_VS}/loader.js`;
    script.async = true;
    script.dataset.monacoLoader = '1';
    script.onload = onLoaderReady;
    script.onerror = () => {
      window.clearTimeout(timer);
      fail(new Error('Failed to load Monaco loader from CDN'));
    };
    document.head.appendChild(script);
  });

  return monacoPromise;
}

function extractDocumentSymbols(source: string): { name: string; kind: 'param' | 'let' | 'func' | 'component' | 'struct' | 'alias'; detail: string }[] {
  const seen = new Set<string>();
  const out: { name: string; kind: 'param' | 'let' | 'func' | 'component' | 'struct' | 'alias'; detail: string }[] = [];
  const add = (name: string, kind: 'param' | 'let' | 'func' | 'component' | 'struct' | 'alias', detail: string) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push({ name, kind, detail });
  };
  let m: RegExpExecArray | null;
  const declRe = /^\s*(param|let|func|component|struct)\s+([A-Za-z_][A-Za-z0-9_]*)(.*)$/gm;
  while ((m = declRe.exec(source))) {
    const kind = m[1] as 'param' | 'let' | 'func' | 'component' | 'struct';
    const name = m[2];
    const rest = m[3].trim().replace(/\{.*$/, '').trim();
    add(name, kind, `${kind} ${name}${rest ? ' ' + rest : ''}`.slice(0, 72));
  }
  const impRe = /^\s*import\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
  while ((m = impRe.exec(source))) {
    add(m[2], 'alias', `Imported module "${m[1]}"`);
  }
  return out;
}

function registerFormaLanguage(monaco: any): void {
  if (formaRegistered) return;
  formaRegistered = true;

  monaco.languages.register({ id: 'forma', extensions: ['.forma'], aliases: ['Forma', 'forma'] });

  monaco.languages.setLanguageConfiguration('forma', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
    ],
    indentationRules: {
      increaseIndentPattern: /^.*\{[^}"']*$/,
      decreaseIndentPattern: /^\s*\}/,
    },
  });

  monaco.languages.setMonarchTokensProvider('forma', {
    keywords: ['let', 'param', 'component', 'func', 'struct', 'return', 'import', 'export', 'for', 'in', 'if', 'else', 'true', 'false', 'as'],
    tokenizer: {
      root: [
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/"/, 'string', '@string'],
        [/\d+(?:\.\d+)?(?:mm|cm|m|deg|rad)\b/, 'number.unit'],
        [/\d+(?:\.\d+)?/, 'number'],
        [/(\.)([a-zA-Z_][\w]*)/, ['operator', 'method']],
        [/([a-z_][\w]*)(\s*)(:)/, ['label', '', 'operator']],
        [/[A-Z][\w]*/, 'type.identifier'],
        [/[a-z_][\w]*/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
        [/\.\.<|\.\.\.|->|[=+\-*/%^<>!?;&|:]+/, 'operator'],
        [/[{}()\[\],]/, 'delimiter'],
      ],
      comment: [
        [/[^/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[/*]/, 'comment'],
      ],
      string: [
        [/\\\(.*?\)/, 'identifier'],
        [/\\./, 'string.escape'],
        [/[^\\"]+/, 'string'],
        [/"/, 'string', '@pop'],
      ],
    },
  });

  monaco.editor.defineTheme('forma-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'a3368c' },
      { token: 'type.identifier', foreground: '1f6fb2' },
      { token: 'method', foreground: '2b7a78' },
      { token: 'number', foreground: 'b45309' },
      { token: 'number.unit', foreground: 'b45309' },
      { token: 'string', foreground: '3f7f2f' },
      { token: 'string.escape', foreground: '2b7a78' },
      { token: 'comment', foreground: '8a9099', fontStyle: 'italic' },
      { token: 'label', foreground: '6b4fbb' },
      { token: 'operator', foreground: '59606a' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1c1f23',
      'editorLineNumber.foreground': '#7b828a',
      'editorLineNumber.activeForeground': '#1c1f23',
      'editor.lineHighlightBackground': '#f3f4f288',
      'editor.selectionBackground': '#e8661c38',
      'editorCursor.foreground': '#1c1f23',
    },
  });

  monaco.editor.defineTheme('forma-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'e28ad0' },
      { token: 'type.identifier', foreground: '79b8ff' },
      { token: 'method', foreground: '6fd3c8' },
      { token: 'number', foreground: 'f0a35e' },
      { token: 'number.unit', foreground: 'f0a35e' },
      { token: 'string', foreground: '9ad07a' },
      { token: 'string.escape', foreground: '6fd3c8' },
      { token: 'comment', foreground: '6b737d', fontStyle: 'italic' },
      { token: 'label', foreground: 'b7a3ff' },
      { token: 'operator', foreground: '9aa3ad' },
    ],
    colors: {
      'editor.background': '#171a1f',
      'editor.foreground': '#e7e9ec',
      'editorLineNumber.foreground': '#858c96',
      'editorLineNumber.activeForeground': '#e7e9ec',
      'editor.lineHighlightBackground': '#1d2127aa',
      'editor.selectionBackground': '#ff8a3d38',
      'editorCursor.foreground': '#e7e9ec',
    },
  });

  monaco.languages.registerCompletionItemProvider('forma', {
    triggerCharacters: ['.', '"'],
    provideCompletionItems(model: any, position: any) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const Kind = monaco.languages.CompletionItemKind;
      const Snippet = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

      // 1. Inside import "..."
      const importMatch = /import\s+"([^"]*)$/.exec(linePrefix);
      if (importMatch) {
        const startCol = position.column - importMatch[1].length;
        const strRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: startCol,
          endColumn: position.column,
        };
        return {
          suggestions: STD_LIBS.map(([lib, detail]) => ({
            label: lib,
            kind: Kind.Module,
            insertText: lib,
            detail,
            range: strRange,
          })),
        };
      }

      // 2. After a dot (dot-enum value vs chained method)
      const dotMatch = /(?:^|[^A-Za-z0-9_)\]])\.([A-Za-z_]*)$/.exec(linePrefix);
      if (dotMatch) {
        // Dot-enum context, e.g. color(.orange), edges: .all, open: .top, loop: .cycle
        let enumKey: string | null = null;
        if (/\b(?:color)\s*\(\s*\.[\w]*$|\bcolor\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'color';
        else if (/\bedges\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'edges';
        else if (/\bopen\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'open';
        else if (/\bmirror\s*\(\s*\.[\w]*$/.test(linePrefix)) enumKey = 'mirror';
        else if (/\bloop\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'loop';
        else if (/\bease\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'ease';
        else if (/\blayer\s*\(\s*\.[\w]*$/.test(linePrefix)) enumKey = 'layer';
        else if (/\bweight\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'weight';
        else if (/\balign\s*\([^)]*[xyz]\s*:\s*\.[\w]*$/.test(linePrefix)) enumKey = 'align';

        if (enumKey && DOT_ENUMS[enumKey]) {
          return {
            suggestions: DOT_ENUMS[enumKey].map((v) => ({
              label: v,
              kind: Kind.EnumMember,
              insertText: v,
              detail: `.${v}`,
              range,
            })),
          };
        }
      }

      if (/\.[A-Za-z_]*$/.test(linePrefix)) {
        return {
          suggestions: METHOD_SNIPPETS.map((m) => ({
            label: m.name,
            kind: Kind.Method,
            insertText: m.snippet,
            insertTextRules: Snippet,
            detail: m.detail,
            range,
          })),
        };
      }

      // 3. General completions: built-ins, math/utils, keywords, and local document symbols
      const suggestions: any[] = [];
      for (const b of BUILTIN_SNIPPETS) {
        suggestions.push({
          label: b.name,
          kind: Kind.Class,
          insertText: b.snippet,
          insertTextRules: Snippet,
          detail: b.detail,
          range,
        });
      }
      for (const f of FUNC_SNIPPETS) {
        suggestions.push({
          label: f.name,
          kind: Kind.Function,
          insertText: f.snippet,
          insertTextRules: Snippet,
          detail: f.detail,
          range,
        });
      }
      for (const k of KEYWORD_SNIPPETS) {
        suggestions.push({
          label: k.name,
          kind: Kind.Keyword,
          insertText: k.snippet,
          insertTextRules: Snippet,
          detail: k.detail,
          range,
        });
      }
      for (const sym of extractDocumentSymbols(model.getValue())) {
        const symKind = sym.kind === 'func' ? Kind.Function
          : sym.kind === 'component' || sym.kind === 'struct' ? Kind.Struct
            : sym.kind === 'alias' ? Kind.Module
              : Kind.Variable;
        suggestions.push({
          label: sym.name,
          kind: symKind,
          insertText: sym.name,
          detail: sym.detail,
          range,
        });
      }
      return { suggestions };
    },
  });

  monaco.languages.registerHoverProvider('forma', {
    provideHover(model: any, position: any) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const info = HOVER_DOCS.get(word.word);
      if (!info) return null;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [
          { value: '```forma\n' + info.sig + '\n```' },
          { value: info.doc },
        ],
      };
    },
  });
}

function currentTheme(): string {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'forma-dark' : 'forma-light';
}

export class MonacoCodeEditor implements EditorAdapter {
  private editor: any;
  private model: any;
  private monaco: any;
  private suppressChange = false;
  private errorDecorations: string[] = [];
  private mediaQuery: MediaQueryList | null = null;
  private onThemeChange: (() => void) | null = null;

  constructor(container: HTMLElement, monaco: any, initialValue: string, opts: EditorOptions = {}) {
    this.monaco = monaco;
    container.innerHTML = '';
    container.classList.remove('code-editor');
    container.classList.add('monaco-host');

    const monoFont = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim()
      || 'ui-monospace, "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace';

    this.model = monaco.editor.createModel(initialValue, 'forma');
    this.editor = monaco.editor.create(container, {
      model: this.model,
      theme: currentTheme(),
      readOnly: Boolean(opts.readOnly),
      automaticLayout: true,
      fontFamily: monoFont,
      fontSize: 14,
      lineHeight: 21,
      tabSize: 4,
      insertSpaces: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      roundedSelection: true,
      renderLineHighlight: 'line',
      padding: { top: 10, bottom: 10 },
      suggestOnTriggerCharacters: true,
      quickSuggestions: { other: true, comments: false, strings: true },
      snippetSuggestions: 'top',
      wordBasedSuggestions: 'currentDocument',
      glyphMargin: false,
      folding: true,
      lineNumbersMinChars: 3,
      overviewRulerBorder: false,
      ariaLabel: 'Forma code',
    });

    this.editor.onDidChangeModelContent(() => {
      if (this.suppressChange) return;
      this.setError(null);
      opts.onChange?.(this.model.getValue());
    });

    this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      opts.onRun?.();
    });

    if (window.matchMedia) {
      this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      this.onThemeChange = () => monaco.editor.setTheme(currentTheme());
      this.mediaQuery.addEventListener?.('change', this.onThemeChange);
    }
  }

  get value(): string {
    return this.model.getValue();
  }

  set value(v: string) {
    if (this.model.getValue() === v) {
      this.setError(null);
      return;
    }
    this.suppressChange = true;
    try {
      this.model.setValue(v);
    } finally {
      this.suppressChange = false;
    }
    this.setError(null);
  }

  focus(): void {
    this.editor.focus();
  }

  setError(err: EditorError | null): void {
    if (!err) {
      this.monaco.editor.setModelMarkers(this.model, 'forma', []);
      this.errorDecorations = this.editor.deltaDecorations(this.errorDecorations, []);
      return;
    }
    const lineCount = this.model.getLineCount();
    const line = Math.max(1, Math.min(err.line, lineCount));
    const lineText: string = this.model.getLineContent(line);
    const col = Math.max(1, Math.min(err.col, lineText.length + 1));
    const rest = lineText.slice(col - 1);
    const tokenMatch = /^[\p{L}\p{N}_.]+|^./u.exec(rest);
    const endCol = tokenMatch ? col + tokenMatch[0].length : col + 1;

    this.monaco.editor.setModelMarkers(this.model, 'forma', [{
      severity: this.monaco.MarkerSeverity.Error,
      startLineNumber: line,
      startColumn: col,
      endLineNumber: line,
      endColumn: endCol,
      message: err.message ?? 'Error',
      source: 'forma',
    }]);

    this.errorDecorations = this.editor.deltaDecorations(this.errorDecorations, [{
      range: new this.monaco.Range(line, 1, line, 1),
      options: { isWholeLine: true, className: 'monaco-err-line' },
    }]);
  }

  goTo(line: number, col = 1): void {
    const pos = { lineNumber: Math.max(1, line), column: Math.max(1, col) };
    this.editor.setPosition(pos);
    this.editor.revealPositionInCenter(pos);
    this.editor.focus();
  }

  insertAtCursor(text: string): void {
    this.editor.focus();
    const sel = this.editor.getSelection() ?? new this.monaco.Selection(1, 1, 1, 1);
    this.editor.executeEdits('forma', [{ range: sel, text, forceMoveMarkers: true }]);
  }

  dispose(): void {
    if (this.mediaQuery && this.onThemeChange) {
      this.mediaQuery.removeEventListener?.('change', this.onThemeChange);
    }
    this.editor.dispose();
    this.model.dispose();
  }
}
