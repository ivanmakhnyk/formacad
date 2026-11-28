// Metadata, API reference tables, and interactive demo programs for the 8 Forma standard libraries.
// Every library demo exercises ALL public components, functions, and constants of that library.

export const STD_DOCS = [
  {
    id: 'fasteners',
    title: 'Fasteners',
    file: 'std/fasteners.forma',
    alias: 'fasteners',
    tagline: 'Metric screw holes (socket, ISO 10642 countersunk, hex, FDM sacrificial bridge), heat-set inserts, nut traps, magnet pockets, and reference bolts.',
    items: [
      ['defaultClearance', 'Constant', 'Default 3D-printing radial clearance (`0.2mm`).'],
      ['perimeters(count:, nozzle:)', 'Function', 'Exact FDM wall thickness for `count` perimeter loops (avoids weak slicer gap-fill).'],
      ['holeDiameter(size:, clearance:)', 'Function', 'Clearance hole diameter for M2..M8 screws.'],
      ['nutWidth(size:)', 'Function', 'ISO hex nut width across flats for M2..M8.'],
      ['headDiameter(size:)', 'Function', 'ISO 4762 socket-head cap diameter for M2..M8.'],
      ['countersunkDiameter(size:)', 'Function', 'ISO 10642 90° flat countersunk head diameter for M2..M8.'],
      ['ScrewHole(size:, depth:, head:, clearance:, sacrificialLayer:)', 'Component', 'Through-hole cutter with `.socket`, `.countersunk`, `.hex`, or `.none`, plus optional 0.2mm FDM bridge layer.'],
      ['TeardropHole(d:, depth:, clearance:)', 'Component', 'Horizontal-axis teardrop hole cutter with 45° roof (zero crown sag in FDM).'],
      ['HeatInsert(size:, depth:, meltZone:)', 'Component', 'Heat-set brass insert pocket (M2..M8) with lead-in chamfer and bottom melt-zone relief.'],
      ['NutTrap(size:, depth:, clearance:, slot:, bridgeStep:)', 'Component', 'Hexagonal nut pocket with aligned `+X` slot and optional sequential-bridge step.'],
      ['MagnetPocket(d:, h:, clearance:, knockout:)', 'Component', 'Press-fit magnet pocket with optional 2mm air-escape / punch-out pinhole.'],
      ['Bolt(size:, length:)', 'Component', 'Reference socket-head bolt model (use with `.layer(.reference)`).'],
      ['ToleranceTest(thick:)', 'Component', 'Print-in-place FDM clearance gauge (`0.15`..`0.40mm` radial gaps).'],
    ],
    demo: `// std/fasteners.forma — showcases every function & component in the library.
import "std/fasteners.forma" as f

let wall = f.perimeters(count: 4, nozzle: 0.4mm)
let m3Hole = f.holeDiameter(size: 3, clearance: f.defaultClearance)
let m3Head = f.headDiameter(size: 3)
let m3Cs   = f.countersunkDiameter(size: 3)
let m3Nut  = f.nutWidth(size: 3)

let block = Difference {
    Box(width: 82mm, depth: 24mm, height: 11mm)
        .fillet(r: 3mm, edges: .vertical)
        .chamfer(0.6mm, edges: .top)
    f.ScrewHole(size: 3, depth: 11mm, head: .socket).at(x: -31mm)
    f.ScrewHole(size: 3, depth: 11mm, head: .countersunk).at(x: -17mm)
    f.ScrewHole(size: 3, depth: 11mm, head: .hex, sacrificialLayer: true).at(x: -3mm)
    f.HeatInsert(size: 3, depth: 6mm, meltZone: 1.5mm).at(x: 11mm, z: 5mm)
    f.NutTrap(size: 3, depth: 3.2mm, slot: 14mm, bridgeStep: true).at(x: 28mm, z: 2mm)
    f.MagnetPocket(d: 6mm, h: 2mm, knockout: true).at(x: 28mm, z: 9mm)
    f.TeardropHole(d: 4mm, depth: 26mm).at(x: 11mm, z: 5.5mm)
}.color(.blue)

// Visual reference M3 bolt + print-in-place FDM clearance gauge
let bolt = f.Bolt(size: 3, length: 12mm).at(x: -31mm, z: 11mm).layer(.reference)
let gauge = f.ToleranceTest(thick: 6mm).at(y: -26mm).color(.orange)

Union { block; bolt; gauge }`,
  },
  {
    id: 'joints',
    title: 'Joints',
    file: 'std/joints.forma',
    alias: 'joints',
    tagline: 'Screwless 3D-printable connections: tapered snap-fit clips & slots, 60° dovetails, 45° double-cone print-in-place hinges, and alignment pins.',
    items: [
      ['SnapFit(width:, length:, thick:, hook:, flat:)', 'Component', 'Tapered cantilever snap-fit clip with root reinforcement (`flat: true` prints in XY for 5× layer strength).'],
      ['SnapSlot(width:, catchH:, depth:, clearance:)', 'Component', 'Matching receiver slot cutter for `SnapFit` (use inside `Difference`).'],
      ['DovetailPin(width:, depth:, height:, angle:, clearance:)', 'Component', 'Male dovetail pin with chamfered lead-in edges (default 60°).'],
      ['DovetailSlot(width:, depth:, height:, angle:, clearance:)', 'Component', 'Matching female dovetail slot cutter (use inside `Difference`).'],
      ['Hinge(length:, d:, leaf:, thick:, knuckles:, clearance:)', 'Component', 'Self-centering 45° double-cone print-in-place knuckle hinge (no horizontal bridging).'],
      ['AlignmentPin(d:, h:)', 'Component', 'Tapered alignment pin for registering two mating halves.'],
      ['AlignmentHole(d:, h:, clearance:)', 'Component', 'Matching alignment hole cutter with lead-in chamfer.'],
    ],
    demo: `// std/joints.forma — showcases every component in the library.
import "std/joints.forma" as j

// Left mating half: dovetail pin, alignment pin, and tapered snap-fit clip
let maleHalf = Union {
    Box(width: 22mm, depth: 20mm, height: 10mm).fillet(r: 2mm, edges: .vertical)
    j.DovetailPin(width: 10mm, depth: 6mm, height: 10mm, angle: 60deg).at(y: 10mm)
    j.AlignmentPin(d: 4mm, h: 6mm).at(x: -6mm, z: 10mm)
    j.SnapFit(width: 6mm, length: 14mm, thick: 2.0mm, hook: 1.2mm).at(x: 6mm, y: 10mm, z: 10mm)
}.at(x: -24mm).color(.orange)

// Right receiver half: dovetail slot, alignment hole, and snap receiver slot
let femaleHalf = Difference {
    Box(width: 24mm, depth: 20mm, height: 16mm).fillet(r: 2mm, edges: .vertical)
    j.DovetailSlot(width: 10mm, depth: 6mm, height: 16mm, angle: 60deg).at(y: -10mm)
    j.AlignmentHole(d: 4mm, h: 6mm).at(x: -7mm, z: 10mm)
    j.SnapSlot(width: 6mm, catchH: 3.2mm, depth: 5mm).at(x: 6mm, y: 8mm, z: 10mm)
}.at(x: 4mm).color(.green)

// Print-in-place 45-degree conical hinge
let hinge = j.Hinge(length: 36mm, d: 8mm, leaf: 11mm, thick: 3mm, knuckles: 5)
    .at(x: -10mm, y: -26mm)
    .color(.gray)

Union { maleHalf; femaleHalf; hinge }`,
  },
  {
    id: 'enclosures',
    title: 'Enclosures',
    file: 'std/enclosures.forma',
    alias: 'enclosures',
    tagline: 'Building blocks for 3D-printable electronics boxes: 45° gusseted PCB standoffs, vent slots, chamfered lid lips, mounting ears, and corner posts.',
    items: [
      ['Standoff(h:, od:, hole:, gussets:)', 'Component', 'PCB standoff with 45° overhang-free triangular gussets and pilot hole.'],
      ['VentSlots(count:, slotW:, slotL:, pitch:, depth:)', 'Component', 'Rounded ventilation slot array cutter (use inside `Difference`).'],
      ['LidLip(width:, depth:, height:, wall:, r:, clearance:)', 'Component', 'Centering lid lip with top lead-in chamfer for snapping into an enclosure cavity.'],
      ['MountingEar(width:, length:, thick:, hole:)', 'Component', 'External screw-mounting ear / flange.'],
      ['CornerPost(h:, od:, hole:, through:)', 'Component', 'Internal corner screw boss (blind or through-hole).'],
    ],
    demo: `// std/enclosures.forma — showcases every component in the library.
import "std/enclosures.forma" as enc

let w = 64mm
let d = 44mm
let h = 18mm
let wall = 2mm

let base = Union {
    Difference {
        Box(width: w, depth: d, height: h).fillet(r: 4mm, edges: .vertical)
        Box(width: w - 2 * wall, depth: d - 2 * wall, height: h).fillet(r: 2.5mm, edges: .vertical).at(z: 2mm)
        enc.VentSlots(count: 6, slotW: 2.6mm, slotL: 10mm, pitch: 5.5mm, depth: 8mm)
            .rotate(x: 90deg).at(y: d / 2 + 2mm, z: 10mm)
    }
    for ix in 0..<2 {
        for iy in 0..<2 {
            enc.Standoff(h: 6mm, od: 6.5mm, hole: 2.6mm, gussets: 4)
                .at(x: (ix == 0 ? -1 : 1) * 18mm, y: (iy == 0 ? -1 : 1) * 11mm, z: 2mm)
            enc.CornerPost(h: h - 2mm, od: 6.5mm, hole: 2.8mm)
                .at(x: (ix == 0 ? -1 : 1) * (w / 2 - 4.5mm), y: (iy == 0 ? -1 : 1) * (d / 2 - 4.5mm), z: 2mm)
        }
    }
    enc.MountingEar(width: 12mm, length: 12mm, thick: 3mm, hole: 4.2mm).rotate(z: 90deg).at(x: -w / 2 + 1mm)
    enc.MountingEar(width: 12mm, length: 12mm, thick: 3mm, hole: 4.2mm).rotate(z: -90deg).at(x: w / 2 - 1mm)
}.color(.gray)

let lid = Union {
    Box(width: w, depth: d, height: 2mm).fillet(r: 4mm, edges: .vertical)
    enc.LidLip(width: w - 2 * wall, depth: d - 2 * wall, height: 2.8mm, wall: 1.6mm, r: 2.5mm).at(z: 2mm)
}.at(y: -52mm).color(.orange)

Union { base; lid }`,
  },
  {
    id: 'electronics',
    title: 'Electronics',
    file: 'std/electronics.forma',
    alias: 'elec',
    tagline: 'Reference PCBs & cells (.reference) with mounting coordinates, plus USB-C (with plug relief), fan, OLED, and 18650 cradle models.',
    items: [
      ['rpiMountPoints', 'Constant', '4 exact M2.5 mounting hole `[x, y]` coordinates for Raspberry Pi 4/5 (`58 × 49mm`).'],
      ['fanHoleSpacing(size:)', 'Function', 'Standard corner screw spacing for 30, 40, 50, 60, 80, and 120mm fans.'],
      ['RaspberryPiBoard()', 'Component', 'Raspberry Pi 4/5 reference PCB (85 × 56mm) with M2.5 holes and ports.'],
      ['ESP32Board()', 'Component', 'ESP32 DevKit reference PCB (51.5 × 28mm) for `.layer(.reference)`.'],
      ['USBC_Cutout(wall:, clearance:, plugRelief:)', 'Component', 'USB-C cutout along Y with optional outer plug overmold relief for thick walls.'],
      ['FanCutout(size:, wall:, hole:)', 'Component', 'Circular fan airway + 4 corner mounting holes (30..120mm).'],
      ['OLED_Cutout(wall:)', 'Component', '0.96" I2C OLED display window + 4 M2 mounting holes.'],
      ['Battery18650()', 'Component', '18650 Li-ion cell reference cylinder (18.2 × 65mm).'],
      ['BatteryHolder18650(wall:)', 'Component', 'Printable 18650 snap-in cradle with end contact slots and finger push-out window.'],
    ],
    demo: `// std/electronics.forma — showcases every constant, function & component.
import "std/electronics.forma" as e

let fanSpace = e.fanHoleSpacing(size: 40mm)

// Instrument faceplate with 40mm fan, 0.96" OLED, and stepped USB-C port
let faceplate = Difference {
    Box(width: 96mm, depth: 50mm, height: 3.5mm).fillet(r: 4mm, edges: .vertical)
    e.FanCutout(size: 40mm, wall: 4mm).at(x: -22mm, z: 1.75mm)
    e.OLED_Cutout(wall: 4mm).at(x: 24mm, y: 6mm, z: 1.75mm)
    e.USBC_Cutout(wall: 4mm, plugRelief: true).rotate(x: 90deg).at(x: 24mm, y: -14mm, z: 1.75mm)
}.at(y: 34mm).color(.blue)

// 18650 cradle + reference cell
let cradle = e.BatteryHolder18650().at(x: -55mm, y: -22mm).color(.orange)
let cell = e.Battery18650().at(x: -55mm, y: -22mm, z: 10.8mm).layer(.reference)

// Raspberry Pi mounting bosses from rpiMountPoints + reference RPi & ESP32 boards
let piTray = Union {
    Box(width: 90mm, depth: 60mm, height: 2mm).fillet(r: 3mm, edges: .vertical)
    for p in e.rpiMountPoints {
        Cylinder(d: 5.5mm, h: 4mm).at(x: p[0], y: p[1], z: 2mm)
    }
}.at(x: 34mm, y: -26mm).color(.gray)
let rpi = e.RaspberryPiBoard().at(x: 34mm, y: -26mm, z: 6mm).layer(.reference)
let esp = e.ESP32Board().at(x: -55mm, y: -48mm, z: 2mm).layer(.reference)

Union { faceplate; cradle; cell; piTray; rpi; esp }`,
  },
  {
    id: 'mechanics',
    title: 'Mechanics',
    file: 'std/mechanics.forma',
    alias: 'mech',
    tagline: 'True involute gears (spur, helical, herringbone, internal ring), matching racks, GT2 timing pulleys, bearings, D-shafts, and NEMA 17 mounts.',
    items: [
      ['pitchRadius(teeth:, mod:)', 'Function', 'Pitch circle radius `teeth * mod / 2`.'],
      ['centerDistance(z1:, z2:, mod:, backlash:)', 'Function', 'Exact center-to-center spacing for two meshing external gears.'],
      ['meshAngle(teeth:)', 'Function', 'Phase rotation for the mating gear on `+X` so a tooth lands in a valley.'],
      ['SpurGear(teeth:, mod:, thickness:, bore:, boreClearance:, elephantsFoot:, pressureAngle:, helix:, herringbone:, backlash:, profileShift:, hubD:, hubH:)', 'Component', 'True involute spur/helical/herringbone gear with FDM bore shrinkage & elephant’s-foot compensation.'],
      ['RingGear(teeth:, mod:, thickness:, rim:, elephantsFoot:, pressureAngle:, helix:, herringbone:, backlash:)', 'Component', 'Internal involute ring gear with bottom chamfer for planetary gearboxes.'],
      ['GearRack(teeth:, mod:, thickness:, back:, pressureAngle:, backlash:)', 'Component', 'Linear involute gear rack with exact pressure angle matching `SpurGear`.'],
      ['PulleyGT2(teeth:, beltW:, bore:, boreClearance:, flangeH:)', 'Component', 'Support-free GT2 2mm-pitch timing pulley with 45° chamfered upper flange and FDM bore clearance.'],
      ['Bearing(od:, id:, width:)', 'Component', 'Reference ball bearing model (default 608: 22×8×7mm).'],
      ['BearingSeat(od:, width:, clearance:)', 'Component', 'Press-fit bearing pocket cutter.'],
      ['DShaftHole(d:, flat:, depth:, clearance:)', 'Component', 'D-shaft cutout with flat on `+X`.'],
      ['Nema17Mount(wall:)', 'Component', 'NEMA 17 stepper faceplate cutout (31mm M3 bolt pattern + 22.6mm pilot).'],
    ],
    demo: `// std/mechanics.forma — showcases every function & component in the library.
import "std/mechanics.forma" as m

let mod = 2mm
let z1 = 12
let z2 = 20
let dist = m.centerDistance(z1: z1, z2: z2, mod: mod)

// Meshing herringbone pinion + driven gear with hub
let g1 = m.SpurGear(teeth: z1, mod: mod, thickness: 8mm, bore: 5mm, helix: 20deg, herringbone: true)
    .color(.orange)
let g2 = m.SpurGear(teeth: z2, mod: mod, thickness: 8mm, bore: 8mm, helix: -20deg, herringbone: true, hubD: 15mm, hubH: 4mm)
    .rotate(z: m.meshAngle(teeth: z2))
    .at(x: dist)
    .color(.blue)

// Linear rack aligned with g1 pitch radius
let rack = m.GearRack(teeth: 8, mod: mod, thickness: 8mm, back: 4mm)
    .at(y: -m.pitchRadius(teeth: z1, mod: mod) - 1.25 * mod)
    .color(.green)

// Internal ring gear + GT2 timing pulley
let ring = m.RingGear(teeth: 32, mod: 1.5mm, thickness: 6mm, rim: 4mm).at(x: -56mm, y: 10mm).color(.purple)
let pulley = m.PulleyGT2(teeth: 20, beltW: 6.5mm, bore: 5mm).at(x: -56mm, y: 10mm).color(.yellow)

// NEMA 17 + 608 bearing seat + D-shaft test bracket
let bracket = Difference {
    Box(width: 78mm, depth: 44mm, height: 6mm).fillet(r: 4mm, edges: .vertical)
    m.Nema17Mount(wall: 6mm).at(x: -16mm, z: 3mm)
    m.BearingSeat(od: 22mm, width: 7mm).at(x: 20mm)
    m.DShaftHole(d: 5mm, flat: 0.5mm, depth: 6mm).at(x: 34mm)
}.at(x: 16mm, y: 48mm).color(.gray)
let bearing = m.Bearing().at(x: 36mm, y: 48mm).layer(.reference)

Union { g1; g2; rack; ring; pulley; bracket; bearing }`,
  },
  {
    id: 'threads',
    title: 'Threads',
    file: 'std/threads.forma',
    alias: 'threads',
    tagline: 'True coaxial helical ISO metric threads & hex nuts, PCO-1881 PET bottle neck & matching cap, and 1/4"-20 tripod mounts.',
    items: [
      ['isoPitch(d:)', 'Function', 'Standard ISO coarse metric thread pitch lookup (M3..M20).'],
      ['MetricThread(d:, pitch:, h:, internal:, clearance:, flankAngle:, flatSide:)', 'Component', 'True coaxial helical V-thread (`Polyhedron`); use `flankAngle: 90deg` for 45° FDM overhangs or `flatSide: true` for horizontal bed printing.'],
      ['IsoNut(d:, pitch:, h:, clearance:)', 'Component', 'Printable hex nut with matching internal `MetricThread` and chamfered faces.'],
      ['BottleNeck(h:, wall:)', 'Component', 'Standard 28mm PET bottle neck (PCO-1881, 2.7mm pitch).'],
      ['BottleCap(h:, wall:, clearance:)', 'Component', 'Matching fluted screw-on cap for `BottleNeck`.'],
      ['TripodHole(depth:, clearance:)', 'Component', '1/4"-20 UNC camera tripod thread cutter (use inside `Difference`).'],
    ],
    demo: `// std/threads.forma — showcases every function & component in the library.
import "std/threads.forma" as t

let p12 = t.isoPitch(d: 12mm)

// M12 threaded bolt with hex head + matching IsoNut
let bolt = Union {
    Polygon(sides: 6, d: 21mm).extrude(height: 6mm).chamfer(0.6mm, edges: .horizontal)
    t.MetricThread(d: 12mm, pitch: p12, h: 16mm).at(z: 5.5mm)
}.at(x: -38mm).color(.blue)

let nut = t.IsoNut(d: 12mm, pitch: p12, h: 8mm).at(x: -14mm).color(.green)

// PCO-1881 PET bottle neck + matching screw-on cap
let neck = t.BottleNeck(h: 14mm).at(x: 16mm).color(.orange)
let cap  = t.BottleCap(h: 13mm).at(x: 52mm).color(.yellow)

// Camera tripod mount block with 1/4"-20 TripodHole
let tripod = Difference {
    Box(width: 22mm, depth: 22mm, height: 10mm).fillet(r: 3mm, edges: .vertical)
    t.TripodHole(depth: 8mm)
}.at(x: -14mm, y: -28mm).color(.gray)

Union { bolt; nut; neck; cap; tripod }`,
  },
  {
    id: 'gridfinity',
    title: 'Gridfinity & Storage',
    file: 'std/gridfinity.forma',
    alias: 'gf',
    tagline: 'Modular storage: stepped 45° Gridfinity baseplates & stackable bins with dividers/labels, IKEA Skadis hooks, and 35mm DIN rail clips.',
    items: [
      ['pitch', 'Constant', 'Standard Gridfinity cell pitch (`42mm`).'],
      ['unitHeight', 'Constant', 'Standard Gridfinity vertical unit (`7mm`).'],
      ['BaseFoot(magnets:)', 'Component', '42×42mm stepped Gridfinity base foot matching `Baseplate` with 0.2mm clearance.'],
      ['Baseplate(x:, y:)', 'Component', 'Stepped 45° Gridfinity baseplate grid (`x` by `y` units).'],
      ['Bin(x:, y:, z:, wall:, magnets:, dividersX:, dividersY:, stackingLip:, label:)', 'Component', 'Stackable Gridfinity bin with optional dividers, label shelf, and magnet pockets.'],
      ['SkadisHook(reach:, thick:)', 'Component', 'IKEA Skadis hook oriented flat in XY for 5× layer-line strength and zero supports.'],
      ['DinRailClip(width:, thick:)', 'Component', 'Flexure snap-clip for 35mm top-hat DIN rail (EN 60715) with spring arm and release tab.'],
    ],
    demo: `// std/gridfinity.forma — showcases every constant & component.
import "std/gridfinity.forma" as gf

let plate = gf.Baseplate(x: 2, y: 1).color(.gray)
let binUnits = round(21mm / gf.unitHeight)
let bin = gf.Bin(x: 1, y: 1, z: binUnits, dividersX: 1, stackingLip: true, label: true)
    .at(x: -gf.pitch / 2, z: 0.4mm)
    .color(.blue)
let foot = gf.BaseFoot(magnets: true)
    .at(x: gf.pitch / 2, z: 0.4mm)
    .color(.green)
let hook = gf.SkadisHook(reach: 20mm).at(x: -22mm, y: -34mm).color(.orange)
let din = gf.DinRailClip(width: 14mm).at(x: 22mm, y: -36mm).color(.green)

Union { plate; bin; foot; hook; din }`,
  },
  {
    id: 'patterns',
    title: 'Patterns & Arrays',
    file: 'std/patterns.forma',
    alias: 'pat',
    tagline: 'Parametric Linear, Grid, and Circular arrays, centered honeycomb grids, D-shaft diamond-knurled knobs, cable clips, and zip-tie slots.',
    items: [
      ['LinearArray(count:, step:, center:)', 'Component', 'Repeat child shapes along X.'],
      ['GridArray(cols:, rows:, stepX:, stepY:, center:)', 'Component', 'Repeat child shapes in a 2D X×Y rectangular grid.'],
      ['CircularArray(count:, r:, startAngle:, sweepAngle:, rotateItems:)', 'Component', 'Repeat child shapes around a circle or arc of radius `r`.'],
      ['HexGrid(cols:, rows:, cell:, wall:, depth:)', 'Component', 'Centered hexagonal honeycomb cutout grid (use inside `Difference`).'],
      ['KnurledKnob(d:, h:, teeth:, bore:, shaft:, flat:, setScrew:)', 'Component', 'Diamond-knurled knob with `.dshaft`/`.round` bore, bottom chamfer, pointer groove, and optional M3 set-screw.'],
      ['CableClip(cableD:, count:, wall:)', 'Component', 'Snap-in cable organizer clip with 45° V-funnel lead-ins.'],
      ['ZipTieSlot(width:, thick:, depth:)', 'Component', 'Pass-through zip-tie slot cutter.'],
    ],
    demo: `// std/patterns.forma — showcases every component in the library.
import "std/patterns.forma" as p

// Lightweight panel with centered HexGrid, LinearArray & GridArray holes, and ZipTieSlots
let panel = Difference {
    Box(width: 64mm, depth: 36mm, height: 3.5mm).fillet(r: 4mm, edges: .vertical)
    p.HexGrid(cols: 5, rows: 3, cell: 7mm, wall: 1.8mm, depth: 6mm).at(z: 1.75mm)
    p.LinearArray(count: 3, step: 18mm) {
        p.ZipTieSlot(width: 4.5mm, thick: 2mm, depth: 6mm)
    }.at(y: -14.5mm, z: 1.75mm)
    p.GridArray(cols: 2, rows: 2, stepX: 54mm, stepY: 26mm) {
        Cylinder(d: 3.2mm, h: 6mm, center: true)
    }.at(z: 1.75mm)
}.at(x: -14mm).color(.green)

// CircularArray arc of bosses on a mounting flange
let flange = Union {
    Cylinder(d: 34mm, h: 3mm)
    p.CircularArray(count: 5, r: 12mm, startAngle: -60deg, sweepAngle: 120deg) {
        Cylinder(d: 4mm, h: 6mm)
    }
}.at(x: 38mm, y: 10mm).color(.purple)

let knob = p.KnurledKnob(d: 22mm, h: 14mm, bore: 6mm, shaft: .dshaft).at(x: 38mm, y: -22mm).color(.orange)
let clip = p.CableClip(cableD: 5mm, count: 3).at(x: -14mm, y: -30mm).color(.blue)

Union { panel; flange; knob; clip }`,
  },
];
