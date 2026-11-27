# Мова Forma — довідка

Повний опис мови. Короткий огляд проєкту — у [README](../README.md).

## Запуск

```bash
python3 python/forma.py examples/snowman.forma                       # створить examples/snowman.stl
python3 python/forma.py examples/snowman.forma --preview snowman.png # + картинка з 4 видами
python3 python/forma.py examples/pencil_cup.forma -D height=120mm    # змінити параметр
python3 python/forma.py examples/twisted_vase.forma -D twist=180deg   # закрутити сильніше
python3 python/forma.py model.forma --check --json                   # лише перевірка, звіт у JSON (для AI)
python3 python/forma.py model.forma --quality fine                   # draft | normal | fine
```

## Мова за 2 хвилини

```swift
// Коментар
let wall = 2mm                 // значення (змінити не можна)
param height = 90mm            // параметр, його можна змінити через -D height=...

Sphere(r: 10mm)                // кожна фігура в файлі потрапляє в модель
Box(width: 20mm, depth: 10mm, height: 5mm).at(x: 30mm)
```

**Одиниці:** `mm`, `cm`, `m`, `deg`, `rad`. Число без одиниць у розмірах означає міліметри.
Мова стежить за одиницями: `3mm * 4mm` = `12mm²`, `sqrt(25mm²)` = `5mm`, а `10mm + 45deg` дає помилку.
Тригонометрія вимагає кут з одиницями: `sin(30deg)`, не `sin(30)`.

**3D-фігури**

| Фігура | Параметри | Де стоїть |
|---|---|---|
| `Sphere` | `r:` або `d:`, `segments:` | центр у точці (0, 0, 0) |
| `Box` / `Cube` | `size:` (число або `[x, y, z]`) або `width:`, `depth:`, `height:`; `center:` | по центру X/Y, дно на Z = 0 |
| `Cylinder` | `r:`/`d:`, `h:`, `segments:`, `center:` | основа на Z = 0 |
| `Cone` | `r1:`/`d1:`, `r2:`/`d2:` (типово 0), `h:` | основа на Z = 0 |
| `Torus` | `r:`/`d:` (кільце), `tube:` (товщина) | центр у (0, 0, 0) |

**2D-фігури і видавлювання**

| Фігура | Параметри |
|---|---|
| `Circle` | `r:`/`d:`, `segments:` |
| `Rect` / `Square` | `size:` (число або `[w, h]`) або `width:`, `height:` — завжди по центру |
| `Polygon` | `points: [[x, y], ...]` або правильний багатокутник `sides:` + `r:`/`d:` |

2D-фігури можна об'єднувати, віднімати й перетинати так само, як 3D. Друкувати їх не можна,
спершу перетворіть на 3D:

```swift
Circle(d: 30mm).extrude(height: 5mm)                          // пряме видавлювання
star.extrude(height: 40mm, twist: 90deg, scale: 0.5)          // з закрученням і звуженням
profile.revolve()                                             // обертання навколо осі Z (x = радіус, y = висота)
profile.revolve(angle: 180deg)                                // частина оберту
Extrude(height: 10mm) { Circle(r: 5mm); Rect(size: 4mm) }     // те саме блоком
```

**Дії з фігурою:** `.at(x:, y:, z:)` (або `.move`), `.rotate(x:, y:, z:)` або `.rotate(by: 30deg, around: [1, 1, 0])`,
`.scale(2)` або `.scale(x:, y:, z:)`, `.mirror(.x)`, `.color(.orange)`, `.color("#ff8800", opacity: 0.5)`.

Обертання і масштаб завжди виконуються навколо власного «центру» фігури, а `.at()` переносить цей центр.
Тому порядок `.at()` і `.rotate()` не важливий — так простіше для початківців.

Властивості: `part.width`, `part.depth`, `part.height`, `part.volume` (мм³), `flat.area` (мм² для 2D),
`part.bbox.min`, `part.bbox.max`, `part.bbox.center`.

**Поєднання фігур**

```swift
Union { a; b }           // об'єднати
Difference { a; b; c }   // з першої фігури вирізати всі наступні
Intersection { a; b }    // лише спільна частина
Hull { a; b }            // опукла оболонка: «обтягнути плівкою» (працює і для 2D)
```

Класичний прийом — пластина із закругленими кутами як `Hull` з чотирьох циліндрів (див. `examples/bracket.forma`).

**Інші файли**

```swift
import "lib/fasteners.forma" as fasteners    // бібліотека з простором імен
fasteners.ScrewHole(size: 3, depth: 5mm)

import "lib/fasteners.forma"                 // або все одразу у свій файл
ScrewHole(size: 3)

let part = Import("goblet.stl")              // готова модель як фігура
let gem  = Import("gem.obj", up: .y)         // OBJ з Blender: вісь Y догори → Z догори
let lid  = Import("project.3mf", object: "Lid")  // одна деталь з проєкту слайсера
let logo = Import("logo.svg", center: true)  // SVG стає 2D-фігурою
logo.extrude(height: 3mm)
```

- `import` пишеться на початку файлу; шлях рахується від файлу, де стоїть `import`.
- З бібліотеки беруться `let`, `func`, `component` і `param` (як константи). Її фігури й `export` не потрапляють у модель.
- Якщо назва з бібліотеки збігається з вашою, рушій попросить використати `as`. Цикли імпорту теж ловляться.
- `Import` читає:
  - `.stl` — двійковий і текстовий;
  - `.obj` — трикутники й багатокутники, усі форми індексів (`1`, `1/2`, `1//3`, `-1`), кольори з `.mtl` (`Kd`);
  - `.3mf` — файли з PrusaSlicer, Bambu Studio, Cura тощо: одиниці (мікрони…метри), кольори матеріалів
    (`basematerials`, `colorgroup`), трансформації, складені об'єкти й моделі в окремих файлах архіву
    (як у проєктах Bambu Studio). `object: "Назва"` бере лише одну деталь; помилка в назві покаже список доступних;
  - `.svg` — `path` (усі команди, включно з кривими й дугами), `rect` (із заокругленням), `circle`, `ellipse`,
    `polygon`, `polyline`, трансформації груп. Отвори в контурах (як у літерах «О», «А») враховуються.
    Розмір береться з `width`/`height` у мм і `viewBox`; якщо одиниць немає — 96 dpi, можна змінити: `dpi: 72`.
    Текст у SVG треба спершу перетворити на контури (в Inkscape: Path → Object to Path).
- `center: true` ставить імпортовану модель по центру X/Y.
- Якщо імпортована сітка не замкнена, рушій попередить: булеві операції з нею можуть дати хибний результат.

**Готовність до друку.** Після булевих операцій рушій сам ремонтує T-подібні з'єднання в сітці й
перевіряє, що вона замкнена. Результат видно у звіті (`closed: yes, ready to print`) і в `--json` (`watertight`).

**Логіка**

```swift
for i in 0..<8 { ... }                         // 0..<8 = 0…7,  1...3 = 1, 2, 3
for x in stride(from: 0mm, to: 50mm, by: 10mm) { ... }   // з кроком, як у Swift
ForEach([1mm, 2mm]) { r in Sphere(r: r) }
if height > 100mm { ... } else { ... }
let wall = thin ? 1.2mm : 2mm                  // тернарний оператор

let sizes = [10mm, 20mm, 30mm]
sizes[0]  sizes.count  sizes.first  sizes.last  point.x  point.y  point.z
sizes.map { s in s * 2 }    sizes.filter { s in s > 15mm }    concat(a, b)
```

Увага: `+` і `-` для списків рахують поелементно, як вектори (`[1mm, 2mm] + [3mm, 4mm]` = `[4mm, 6mm]`).
Щоб склеїти списки, використовуйте `concat`.

**Функції та компоненти**

```swift
func hyp(a: Length, b: Length) -> Length {   // функція повертає значення
    sqrt(a * a + b * b)                      // один вираз — return не потрібен
}

component Plate(thickness: Length = 2mm) {    // компонент створює фігури
    Difference {
        Box(width: 40mm, depth: 30mm, height: thickness)
        children                              // фігури з блоку { } при виклику
    }
}

Plate(thickness: 3mm) {
    Cylinder(d: 5mm, h: 10mm).at(x: 12mm)
}
```

**Математика** (назви як у Swift): `abs`, `sign`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`, `pow` (або `^`),
`exp`, `log` (натуральний), `log10`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`,
`norm`, `dot`, `cross`, `pi`, а також `%` (остача).

**Перевірки та вивід**

```swift
let part = Plate()
assert(part.height <= 250mm, "не влізе в принтер")
print("розмір:", part.width, part.depth, part.height)
export part              // якщо export немає, експортуються всі фігури верхнього рівня
```

## Помилки

Помилки вказують рядок і колонку і підказують виправлення:

```
model.forma:2:5: error: unknown name 'Spher' (did you mean 'Sphere'?)
        Spher(r: 10mm)
        ^
```

З `--json` та сама помилка приходить як `{"ok": false, "error": {"message", "line", "column"}}`,
щоб AI-асистент міг сам її прочитати і виправити код.

## Обмеження прототипу

- Ядро сітчасте (як в OpenSCAD): фасок, скруглень довільних ребер і експорту в STEP поки немає.
- CSG на Python повільніший за C++: прості моделі будуються за секунди, дуже складні — помітно довше.
- Ще немає: `text`, `minkowski`, `offset`, `polyhedron`, експорту в 3MF (з кольорами) і пакетів з версіями (лише локальні файли).
