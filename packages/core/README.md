# @forma/core

Рушій мови Forma на TypeScript: лексер, парсер, інтерпретатор, геометричне ядро (BSP-булеві операції,
hull, видавлювання), імпорт STL/OBJ/SVG/3MF і запис STL. Без жодних залежностей — працює в Node,
у браузері та у плагіні VSCode.

Поведінка збігається з еталонним Python-рушієм (`python/forma.py`) аж до тексту помилок:
обидва проходять спільні тести з `tests/`.

## Використання

```ts
import { build, MemoryHost, stlBytes } from '@forma/core';

const host = new MemoryHost({ '/project/main.forma': 'Sphere(r: 10mm)' });
const { report, polys } = build({ host, file: '/project/main.forma', defines: { size: '20mm' } });

if (report.ok) {
  console.log(report.size_mm, report.volume_mm3, report.watertight);
  const stl = stlBytes(polys!);              // Uint8Array, двійковий STL
} else {
  const { message, line, column } = report.error!;  // для підкреслення в редакторі
}
```

`Host` — це все, що рушію потрібно від зовнішнього світу (читання файлів). `MemoryHost` тримає файли
в пам'яті (браузер, тести); CLI реалізує його через диск.

## Будова

| Файл | Що робить |
|---|---|
| `lexer.ts`, `parser.ts` | текст → токени → дерево (AST) |
| `interp.ts` | виконання програми, усі вбудовані функції й методи |
| `values.ts` | значення мови: числа з одиницями, фігури, модулі |
| `geometry.ts` | полігони, BSP-булеві операції, примітиви, 2D, hull, ремонт сітки, STL |
| `importers.ts` | STL, OBJ (+MTL), SVG, 3MF |
| `xml.ts`, `inflate.ts` | власний розбір XML і розпакування zip/deflate (для SVG і 3MF) |
| `difflib.ts` | підказки «did you mean …?», точна копія алгоритму Python |
| `host.ts` | доступ до файлів і робота зі шляхами |
