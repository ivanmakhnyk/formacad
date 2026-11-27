# Forma

Мова для 3D-моделей у стилі Swift: модель — це код, який легко читати людям і писати AI.
Результат — STL, готовий до 3D-друку.

```swift
Union {
    Sphere(r: 25mm).at(z: 25mm)
    Sphere(r: 18mm).at(z: 62mm)
    Sphere(r: 12mm).at(z: 88mm)
    Cone(r1: 2mm, h: 10mm).at(y: -11mm, z: 88mm).rotate(x: 90deg).color(.orange)
}
```

![Приклади](docs/images/twisted_vase.png)

## Можливості

- **Мова:** одиниці з перевіркою (`mm`, `deg`, `mm²`), `let`, `param`, `func`, `component` з `children`,
  `for`, `if`, `? :`, списки з `.map`/`.filter`, `stride`, `assert`, `print`, `import` інших файлів.
- **3D:** `Sphere`, `Box`, `Cylinder`, `Cone`, `Torus`; `Union`, `Difference`, `Intersection`, `Hull`.
- **2D:** `Circle`, `Rect`, `Polygon` → `.extrude(height:, twist:, scale:)` і `.revolve(angle:)`.
- **Імпорт:** STL, OBJ (з кольорами `.mtl`), 3MF (зі слайсерів, з кольорами), SVG (криві, дуги, отвори).
- **Для людей і AI:** помилки з рядком, колонкою й підказкою («did you mean 'Sphere'?»), звіт у JSON,
  перевірка замкненості сітки, картинка з чотирма видами для перевірки результату очима.

## Швидкий старт

Потрібен лише Python 3.8+ (matplotlib — тільки для `--preview`).

```bash
python3 python/forma.py examples/snowman.forma                        # → examples/snowman.stl
python3 python/forma.py examples/snowman.forma --preview snowman.png  # + картинка
python3 python/forma.py examples/pencil_cup.forma -D height=120mm     # змінити параметр
python3 python/forma.py model.forma --check --json                    # звіт для інструментів і AI
```

Повний опис мови: [docs/language.md](docs/language.md).

## Структура

```
python/forma.py      еталонний рушій (чистий Python, без залежностей)
examples/            приклади; lib/ — бібліотека кріплень, assets/ — файли для імпорту
tests/run_tests.py   тести, які має проходити будь-яка реалізація Forma
tests/golden.json    очікувані розміри й об'єми прикладів
tests/errors/        очікувані повідомлення про помилки
docs/                довідка з мови та зображення
```

## Тести

```bash
python3 tests/run_tests.py           # перевірити рушій
python3 tests/run_tests.py --update  # перезаписати golden.json після навмисних змін
```

Тести не залежать від мови реалізації: майбутній JS-рушій перевірятиметься тією самою командою
з `--engine "node packages/cli/forma.js"`.

## План

1. **TypeScript-рушій** (`packages/core`) — перенесення Python-версії, що проходить ті самі тести.
2. **Сайт** (`packages/web`) — редактор, 3D-перегляд, перетягування файлів, експорт; статичний, без сервера.
3. **Плагін для VSCode** (`packages/vscode`) — підсвітка, помилки в коді, автодоповнення, панель перегляду.
4. **Швидке ядро** — Manifold (WebAssembly) замість власного BSP-ядра; звіряється тими самими тестами.
5. Експорт у 3MF з кольорами, `text`, `offset`, пакети з версіями.
