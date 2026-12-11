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
    f.TeardropHole(d: 4mm, depth: 26mm).at(x: 19mm, z: 5.5mm)
}.color(.blue)

// Visual reference M3 bolt + print-in-place FDM clearance gauge
let bolt = f.Bolt(size: 3, length: 12mm).at(x: -31mm, z: 7.6mm).layer(.reference)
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

// The mating faces are at Y = ±10. The print layout separates them along X.
let maleHalf = Union {
    Box(width: 40mm, depth: 20mm, height: 10mm).fillet(r: 2mm, edges: .vertical)
    j.DovetailPin(width: 10mm, depth: 6mm, height: 10mm, angle: 60deg).at(y: 10mm)
    j.AlignmentPin(d: 4mm, h: 6mm).rotate(x: -90deg).at(x: -14mm, y: 10mm, z: 5mm)
    j.SnapFit(width: 6mm, length: 14mm, thick: 2mm, hook: 1.2mm, flat: true)
        .rotate(y: -90deg).at(x: 17mm, y: 9mm, z: 6mm)
}.at(x: -24mm).color(.orange)

// Slide this half to (-24, 20) to check the closed joint.
let femaleHalf = Difference {
    Box(width: 40mm, depth: 20mm, height: 10mm).fillet(r: 2mm, edges: .vertical)
    j.DovetailSlot(width: 10mm, depth: 6mm, height: 10mm, angle: 60deg).at(y: -10mm)
    j.AlignmentHole(d: 4mm, h: 6mm).rotate(x: -90deg).at(x: -14mm, y: -10mm, z: 5mm)
    j.SnapSlot(width: 6mm, catchH: 3.2mm, depth: 13mm).at(x: 14mm, y: -3mm, z: 2.6mm)
    // Window for the raised hook at the tip of the cantilever
    Box(width: 6.5mm, depth: 5mm, height: 5mm).at(x: 14mm, y: 1.5mm, z: 5.5mm)
}.at(x: 24mm).color(.green)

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
    Difference {
        Box(width: w, depth: d, height: 2mm).fillet(r: 4mm, edges: .vertical)
        for sx in [-1, 1] {
            for sy in [-1, 1] {
                Cylinder(d: 3.4mm, h: 4mm).at(x: sx * (w / 2 - 4.5mm), y: sy * (d / 2 - 4.5mm), z: -1mm)
            }
        }
    }
    Difference {
        enc.LidLip(width: w - 2 * wall, depth: d - 2 * wall, height: 2.8mm, wall: 1.6mm, r: 2.5mm)
        for sx in [-1, 1] {
            for sy in [-1, 1] {
                Cylinder(d: 7.1mm, h: 4mm).at(x: sx * (w / 2 - 4.5mm), y: sy * (d / 2 - 4.5mm), z: -0.5mm)
            }
        }
    }.at(z: 2mm)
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
let esp = e.ESP32Board().at(x: -55mm, y: -48mm).layer(.reference)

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

// A straight rack needs a spur pinion. Keep it clear of the helical pair.
let rack = m.GearRack(teeth: 8, mod: mod, thickness: 8mm, back: 4mm)
    .at(y: -m.pitchRadius(teeth: z2, mod: mod) - 6 * mod)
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
    .at(x: -gf.pitch / 2)
    .color(.blue)
let foot = gf.BaseFoot(magnets: true)
    .at(x: gf.pitch / 2)
    .color(.green)
let hook = gf.SkadisHook(reach: 20mm).at(x: -26mm, y: -44mm).color(.orange)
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
  {
    id: 'dfm',
    title: 'Design for Manufacturing (DFM)',
    file: 'std/dfm.forma',
    alias: 'dfm',
    tagline: 'Support-free FDM/SLA printing primitives: teardrop holes & counterbores, sacrificial bridges, mouse ears, breakaway supports, elephant\'s-foot chamfers, and calibration gauges.',
    items: [
      ['TeardropHole(diameter:, depth:, angle:)', 'Component', 'Horizontal teardrop hole cutter for vertical walls without drooping bridges.'],
      ['TeardropCounterbore(diameter:, headDiameter:, depth:, headDepth:, angle:)', 'Component', 'Stepped horizontal counterbore cutter with teardrop roofs.'],
      ['SacrificialBridge(diameter:, layerHeight:)', 'Component', 'Single-layer sacrificial membrane for support-free top-down counterbores.'],
      ['MouseEar(diameter:, thickness:)', 'Component', 'Thin anti-warping corner adhesion disc on the build plate.'],
      ['BreakawaySupport(width:, height:, gap:, wall:)', 'Component', 'Thin zigzag breakaway support wall with a controlled breakaway Z gap.'],
      ['ChamferedBottom(width:, depth:, height:, chamfer:)', 'Component', 'Base block with first-layer elephant\'s-foot compensation chamfer.'],
      ['OverhangTest(startAngle:, endAngle:, step:)', 'Component', 'Calibration strip for testing filament overhang angles (30°..80°).'],
      ['ToleranceGauge(baseDiameter:, clearances:)', 'Component', 'Pin-and-hole clearance calibration gauge for dialing in tolerances.'],
    ],
    demo: `// std/dfm.forma — showcases every DFM primitive & calibration gauge.
import "std/dfm.forma" as dfm

let block = Difference {
    dfm.ChamferedBottom(width: 44mm, depth: 18mm, height: 18mm, chamfer: 0.6mm)
    dfm.TeardropHole(diameter: 6mm, depth: 20mm, angle: 45deg).at(x: -10mm, z: 9mm)
    dfm.TeardropCounterbore(diameter: 3.4mm, headDiameter: 6.4mm, depth: 20mm, headDepth: 4mm).at(x: 10mm, z: 9mm)
}.at(x: -36mm, y: 20mm).color(.blue)

let bridge = dfm.SacrificialBridge(diameter: 8mm, layerHeight: 0.4mm).at(x: -36mm, y: 0mm).color(.orange)
let ear = dfm.MouseEar(diameter: 15mm, thickness: 0.4mm).at(x: -58mm, y: 29mm).color(.orange)
let sup = dfm.BreakawaySupport(width: 22mm, height: 10mm, gap: 0.2mm, wall: 0.8mm).at(x: -36mm, y: -16mm).color(.gray)
let overhang = dfm.OverhangTest(startAngle: 30deg, endAngle: 70deg, step: 10deg).at(x: 30mm, y: 22mm).color(.green)
let gauge = dfm.ToleranceGauge(baseDiameter: 8mm, clearances: [0.1mm, 0.2mm, 0.3mm]).at(x: 30mm, y: -16mm).color(.purple)

Union { block; bridge; ear; sup; overhang; gauge }`,
  },
  {
    id: 'extrusions',
    title: 'Extrusions & Rails',
    file: 'std/extrusions.forma',
    alias: 'ext',
    tagline: 'Aluminum T-slot & V-slot profiles (2020–4040), lightweight references, gusseted corner brackets, printable drop-in T-nuts, end caps, slot clips, and MGN linear rails.',
    items: [
      ['TSlotProfile(size:, length:)', 'Component', '3D aluminum T-slot profile (`"2020"`, `"2040"`, `"3030"`, `"4040"`).'],
      ['VSlotProfile(size:, length:)', 'Component', '3D OpenBuilds-style V-slot profile with V-chamfered roller tracks.'],
      ['ExtrusionRef(size:, length:)', 'Component', 'Lightweight reference envelope for fast assembly layouts (use with `.layer(.reference)`).'],
      ['CornerBracket(size:, gusset:)', 'Component', '90° extrusion corner bracket with reinforcing side gussets and bolt holes.'],
      ['DropInTNut(profile:, thread:)', 'Component', '3D-printable drop-in T-nut with captured DIN 934 hex nut pocket (`"M3"`..`"M5"`).'],
      ['EndCap(size:)', 'Component', 'Snap-in end cap with central bore alignment pins.'],
      ['SlotCableClip(profile:)', 'Component', 'Twist-in cable clip for routing wires inside 20mm or 30mm slots.'],
      ['LinearRailRef(type:, length:, carriage:)', 'Component', 'Reference MGN9 / MGN12 / MGN15 linear rail and C/H carriage block.'],
    ],
    demo: `// std/extrusions.forma — showcases every extrusion, bracket, nut, clip, and rail.
import "std/extrusions.forma" as ext

let tslot = ext.TSlotProfile(size: "2020", length: 50mm).at(x: -45mm).color(.gray)
let vslot = ext.VSlotProfile(size: "2040", length: 50mm).at(x: -10mm).color("#8c96a0")
let ref = ext.ExtrusionRef(size: "2020", length: 50mm).at(x: 24mm).layer(.reference)
let bracket = ext.CornerBracket(size: 20mm, gusset: true).at(x: 42mm, y: -10mm).color(.orange)
let tnut = ext.DropInTNut(profile: 20, thread: "M4").at(x: 42mm, y: 20mm).color(.blue)
let cap = ext.EndCap(size: "2020").at(x: -45mm, y: 34mm, z: 7mm).color("#37474f")
let clip = ext.SlotCableClip(profile: 20).at(x: -10mm, y: 38mm, z: 4.2mm).color(.green)
let rail = ext.LinearRailRef(type: "MGN12", length: 90mm, carriage: "H").at(x: 0mm, y: -38mm)

Union { tslot; vslot; ref; bracket; tnut; cap; clip; rail }`,
  },
  {
    id: 'profiles',
    title: '2D Profiles & Airfoils',
    file: 'std/profiles.forma',
    alias: 'prof',
    tagline: 'Parametric 2D structural cross-sections (I-beam, C-channel, L-angle, hollow tube), rounded polygons, stars, splined shafts, and NACA 4-digit airfoils.',
    items: [
      ['IBeamProfile(width:, height:, webThickness:, flangeThickness:, fillet:)', 'Component', 'Structural I-beam 2D cross-section.'],
      ['ChannelProfile(width:, height:, thickness:, fillet:)', 'Component', 'Structural C-channel (U-section) 2D cross-section.'],
      ['AngleProfile(legA:, legB:, thickness:, fillet:)', 'Component', 'Equal or unequal L-angle 2D cross-section.'],
      ['HollowRectProfile(width:, height:, wall:, outerRadius:)', 'Component', 'Rounded rectangular / square hollow structural tube 2D profile.'],
      ['RoundedPolygon(sides:, radius:, cornerRadius:)', 'Component', 'Regular N-sided 2D polygon with filleted corners.'],
      ['StarProfile(points:, outerRadius:, innerRadius:, tipRadius:)', 'Component', 'Symmetric N-pointed star / spline-socket 2D profile.'],
      ['SplineShaftProfile(teeth:, outerRadius:, innerRadius:)', 'Component', 'Splined shaft 2D profile with straight-sided teeth.'],
      ['AirfoilNACA(code:, chord:, points:)', 'Component', 'NACA 4-digit aerodynamic airfoil 2D profile (e.g. `"2412"`, `"0012"`).'],
    ],
    demo: `// std/profiles.forma — extrudes all 8 parametric 2D profiles.
import "std/profiles.forma" as p

let ibeam = p.IBeamProfile(width: 18mm, height: 24mm).extrude(height: 12mm).at(x: -45mm, y: 20mm).color(.blue)
let chan  = p.ChannelProfile(width: 16mm, height: 24mm).extrude(height: 12mm).at(x: -18mm, y: 20mm).color(.orange)
let ang   = p.AngleProfile(legA: 20mm, legB: 20mm).extrude(height: 12mm).at(x: 10mm, y: 20mm).color(.green)
let tube  = p.HollowRectProfile(width: 24mm, height: 16mm).extrude(height: 12mm).at(x: 42mm, y: 20mm).color(.purple)
let poly  = p.RoundedPolygon(sides: 6, radius: 12mm, cornerRadius: 2mm).extrude(height: 10mm).at(x: -45mm, y: -18mm).color(.red)
let star  = p.StarProfile(points: 5, outerRadius: 13mm, innerRadius: 6mm).extrude(height: 10mm).at(x: -16mm, y: -18mm).color(.orange)
let spl   = p.SplineShaftProfile(teeth: 10, outerRadius: 10mm, innerRadius: 8mm).extrude(height: 14mm).at(x: 14mm, y: -18mm).color(.gray)
let wing  = p.AirfoilNACA(code: "2412", chord: 55mm, points: 36).extrude(height: 10mm).at(x: 28mm, y: -20mm).color(.blue)

Union { ibeam; chan; ang; tube; poly; star; spl; wing }`,
  },
  {
    id: 'robotics',
    title: 'Robotics Actuators & Mounts',
    file: 'std/robotics.forma',
    alias: 'robo',
    tagline: 'Hobby servo references & brackets (SG90/MG996R), flush servo horn cutouts, 28BYJ-48 & NEMA 14/17/23 brackets, sensor mounts, and omni-wheel hubs.',
    items: [
      ['ServoRef(model:)', 'Component', 'Reference servo model (`"SG90"`, `"MG90S"`, `"MG996R"`, `"DS3218"`).'],
      ['ServoMount(model:, wallThickness:, style:)', 'Component', 'Printable `"flat"` or `"upright"` servo mounting bracket.'],
      ['ServoHornCutout(type:, teeth:, depth:)', 'Component', 'Negative cutout (`"single"`, `"cross"`, `"disc"`) for embedding a servo horn flush.'],
      ['Stepper28BYJ48Ref()', 'Component', 'Reference 28BYJ-48 geared stepper motor model.'],
      ['Stepper28BYJ48Mount(wall:)', 'Component', 'Printable mounting flange for the 28BYJ-48 stepper.'],
      ['NemaMount(size:, length:, slots:)', 'Component', 'L-shaped NEMA 14 / 17 / 23 bracket with belt-tensioning slots.'],
      ['SensorMount(type:, wall:)', 'Component', 'Faceplate/mount for `"HCSR04"`, `"VL53L0X"`, `"MPU6050"`, or `"IR_Obstacle"`.'],
      ['OmniWheelHub(rollerCount:, diameter:, shaftDiameter:)', 'Component', 'Printable omni-wheel central hub with radial roller pockets.'],
    ],
    demo: `// std/robotics.forma — showcases every servo, stepper, sensor mount, and omni hub.
import "std/robotics.forma" as r

let servo = r.ServoRef(model: "SG90").at(x: -55mm, y: 24mm, z: 15.9mm).layer(.reference)
let smount = r.ServoMount(model: "SG90", style: "upright").at(x: -55mm, y: -15mm).color(.orange)
let lever = Difference {
    Box(width: 30mm, depth: 12mm, height: 5mm).at(x: -10mm, y: -15mm)
    r.ServoHornCutout(type: "single", teeth: 25, depth: 3mm).at(x: -18mm, y: -15mm, z: 2.5mm)
}.color(.blue)
// Show the motor beside the printable flange, with its can on the same plane.
let stepRef = r.Stepper28BYJ48Ref().at(x: -12mm, y: 65mm, z: 19mm).layer(.reference)
let stepMnt = r.Stepper28BYJ48Mount().at(x: -12mm, y: 24mm, z: 0mm).color(.green)
let nema = r.NemaMount(size: 17, length: 44mm, slots: true).at(x: 42mm, y: 28mm).color("#37474f")
let sensor = r.SensorMount(type: "HCSR04").at(x: 42mm, y: -30mm).color(.purple)
let omni = r.OmniWheelHub(rollerCount: 8, diameter: 44mm, shaftDiameter: 5mm).at(x: 92mm, y: 0mm).color(.orange)

Union { servo; smount; lever; stepRef; stepMnt; nema; sensor; omni }`,
  },
  {
    id: 'optics',
    title: 'Optics, LEDs & Displays',
    file: 'std/optics.forma',
    alias: 'opt',
    tagline: 'Anti-bleed WS2812B LED matrix baffles, LED strip diffuser channels, straight & 90° light pipes, snap-in LED bezels, and beveled OLED/TFT/LCD display frames.',
    items: [
      ['LedMatrixHolder(cols:, rows:, pitch:, baffleHeight:)', 'Component', 'Grid baffle for addressable LED matrices to prevent pixel bleed.'],
      ['LedStripChannel(width:, length:, diffuserSnap:)', 'Component', 'Extruded LED strip channel with snap-in diffuser grooves.'],
      ['LightPipe(diameter:, length:, bendAngle:)', 'Component', 'Clear-filament light pipe (`0deg` straight or `90deg` bent).'],
      ['LedBezel(size:, panelThickness:)', 'Component', 'Snap-in panel bezel for standard 3mm or 5mm LEDs.'],
      ['DisplayBezel(type:)', 'Component', 'Beveled display frame with standoffs (`"OLED_096"`, `"OLED_13"`, `"TFT_18"`, `"EPaper_29"`, `"LCD_1602"`).'],
    ],
    demo: `// std/optics.forma — showcases every LED & display component.
import "std/optics.forma" as o

let mat = o.LedMatrixHolder(cols: 4, rows: 4, pitch: 9mm, baffleHeight: 7mm).at(x: -42mm, y: 12mm).color("#37474f")
let chan = o.LedStripChannel(width: 10mm, length: 55mm, diffuserSnap: true).rotate(y: 90deg).at(x: -10mm, y: -26mm, z: 7mm).color(.gray)
let pipe = o.LightPipe(diameter: 3.5mm, length: 18mm, bendAngle: 90deg).at(x: 6mm, y: 12mm).color("#80d8ff")
let bezel = o.LedBezel(size: 5mm, panelThickness: 2mm).at(x: 24mm, y: 12mm).color(.orange)
let disp = o.DisplayBezel(type: "OLED_096").at(x: 52mm, y: 12mm).color(.blue)

Union { mat; chan; pipe; bezel; disp }`,
  },
  {
    id: 'fluidics',
    title: 'Fluidics & Pneumatics',
    file: 'std/fluidics.forma',
    alias: 'fl',
    tagline: 'Barbed hose fittings, smooth Loft duct adapters, tapered vacuum cuffs, PTFE bowden passthroughs, O-ring seal grooves, and multi-port manifolds.',
    items: [
      ['HoseBarb(innerDiameter:, barbs:, wallThickness:, baseThread:)', 'Component', 'Barbed fitting for silicone/PVC tubing.'],
      ['DuctAdapter(fromDiameter:, toDiameter:, length:, wall:, flange:)', 'Component', 'Smooth Loft circular duct adapter with optional bolt flange.'],
      ['VacuumCuff(hoseDiameter:, taperRatio:, ribs:)', 'Component', 'Tapered friction-fit vacuum cuff with external grip ribs.'],
      ['PtfePassthrough(tubeOD:, thread:)', 'Component', 'Printable PTFE bowden tube passthrough fitting (`"M6"` / `"M10"`).'],
      ['ORingGroove(innerDiameter:, cordDiameter:, type:)', 'Component', 'Negative O-ring groove cutter (`"axial"` or `"radial"`) with 20% squeeze.'],
      ['Manifold(inletDiameter:, outletDiameter:, ports:, spacing:)', 'Component', 'Multi-port distribution manifold block with barbed inlet & outlets.'],
    ],
    demo: `// std/fluidics.forma — showcases every fluidic/pneumatic component.
import "std/fluidics.forma" as fl

let barb = fl.HoseBarb(innerDiameter: 8mm, barbs: 3).at(x: -55mm, y: 24mm).color(.orange)
let duct = fl.DuctAdapter(fromDiameter: 40mm, toDiameter: 28mm, length: 36mm, flange: true).at(x: -10mm, y: 24mm).color(.blue)
let cuff = fl.VacuumCuff(hoseDiameter: 30mm, ribs: true).at(x: 45mm, y: 24mm).color("#37474f")
let ptfe = fl.PtfePassthrough(tubeOD: 4mm, thread: "M6").at(x: -55mm, y: -22mm, z: 4mm).color(.green)
let sealBlock = Difference {
    Cylinder(d: 32mm, h: 6mm)
    fl.ORingGroove(innerDiameter: 18mm, cordDiameter: 2mm, type: "axial").at(z: 4.4mm)
}.at(x: -22mm, y: -22mm).color(.purple)
let man = fl.Manifold(inletDiameter: 10mm, outletDiameter: 6mm, ports: 3, spacing: 14mm).at(x: 40mm, y: -22mm).color(.orange)

Union { barb; duct; cuff; ptfe; sealBlock; man }`,
  },
  {
    id: 'springs',
    title: 'Springs & Flexures',
    file: 'std/springs.forma',
    alias: 'spr',
    tagline: 'Compliant plastic mechanisms: axial wave springs, flat spiral clock springs, print-in-place living hinges, parallelogram flexure stages, and tapered cantilever snap beams.',
    items: [
      ['WaveSpring(outerDiameter:, innerDiameter:, height:, waves:, turns:, thickness:)', 'Component', 'Compact axial sinusoidal wave spring.'],
      ['ClockSpring(outerRadius:, innerRadius:, turns:, stripThickness:, height:)', 'Component', 'Flat Archimedean spiral torsion spring with center hub.'],
      ['LivingHinge(length:, width:, webThickness:, radius:)', 'Component', 'Print-in-place thin-web living hinge connecting two rigid leaves.'],
      ['FlexureStage(travel:, width:, length:, bladeThickness:)', 'Component', 'Frictionless parallelogram compliant linear flexure stage.'],
      ['CantileverSnapBeam(length:, width:, thickness:, deflection:)', 'Component', 'Tapered constant-stress cantilever snap beam with catch hook.'],
    ],
    demo: `// std/springs.forma — showcases every compliant spring & flexure mechanism.
import "std/springs.forma" as s

let wave = s.WaveSpring(outerDiameter: 26mm, innerDiameter: 18mm, height: 12mm, waves: 3, turns: 3).at(x: -45mm, y: 18mm).color(.orange)
let clock = s.ClockSpring(outerRadius: 18mm, innerRadius: 5mm, turns: 3, height: 5mm).at(x: 0mm, y: 18mm).color(.blue)
let hinge = s.LivingHinge(length: 28mm, width: 16mm, webThickness: 0.5mm).at(x: 42mm, y: 18mm).color(.green)
let stage = s.FlexureStage(travel: 2mm, width: 38mm, length: 42mm, bladeThickness: 0.8mm).at(x: -24mm, y: -28mm).color(.purple)
let beam = s.CantileverSnapBeam(length: 18mm, width: 6mm, thickness: 2.2mm, deflection: 1.5mm).at(x: 24mm, y: -28mm).color(.red)

Union { wave; clock; hinge; stage; beam }`,
  },
  {
    id: 'jig_fixtures',
    title: 'Jigs & Workshop Fixtures',
    file: 'std/jig_fixtures.forma',
    alias: 'jig',
    tagline: '3D-printable workshop tools: 90° V-blocks, perpendicular drill guides, corner gluing clamps, PCB soldering holders, and convex/concave radius gauges.',
    items: [
      ['VBlock(width:, length:, maxPipeDiameter:, clampSlot:)', 'Component', '90° prismatic V-block with clamping slots for round stock.'],
      ['DrillGuide(holeDiameters:, height:, edgeOffset:)', 'Component', 'Perpendicular drill bushing block with edge-alignment lip.'],
      ['CornerClamp(maxBoardThickness:, armLength:)', 'Component', '90° workshop corner gluing square with clamp cutouts.'],
      ['SolderingHolder(boardWidth:, jawHeight:)', 'Component', 'V-grooved PCB soldering vise sized for a target board width.'],
      ['RadiusGauge(radii:)', 'Component', 'Convex and concave radius measurement gauge set.'],
    ],
    demo: `// std/jig_fixtures.forma — showcases every workshop jig & gauge.
import "std/jig_fixtures.forma" as j

let vblk = j.VBlock(width: 36mm, length: 42mm, maxPipeDiameter: 24mm).at(x: -55mm, y: 24mm).color(.blue)
let drill = j.DrillGuide(holeDiameters: [3mm, 5mm, 8mm], height: 18mm).at(x: 5mm, y: 24mm, z: 8mm).color(.orange)
let clamp = j.CornerClamp(maxBoardThickness: 20mm, armLength: 60mm).at(x: 48mm, y: 8mm).color(.red)
let vise = j.SolderingHolder(boardWidth: 42mm, jawHeight: 14mm).at(x: -45mm, y: -28mm).color(.green)
let gauge = j.RadiusGauge(radii: [2mm, 5mm, 8mm]).at(x: 15mm, y: -28mm).color(.purple)

Union { vblk; drill; clamp; vise; gauge }`,
  },
  {
    id: 'rigging',
    title: 'Camera & Studio Rigging',
    file: 'std/rigging.forma',
    alias: 'rig',
    tagline: 'Photo, video, and studio hardware: 38mm Arca-Swiss plates & clamps, ISO 518 male/female cold shoes, GoPro action-cam mounts with M5 nut trap, and split pipe clamps.',
    items: [
      ['ArcaSwissPlate(length:, safetyScrews:, slot:)', 'Component', '38mm Arca-Swiss quick-release dovetail plate with 1/4"-20 slot.'],
      ['ArcaSwissClamp(length:, knobSide:)', 'Component', 'Arca-Swiss dovetail clamp body with side clamping boss.'],
      ['ColdShoeMount(type:, lockPin:)', 'Component', 'ISO 518 `"male"` foot or `"female"` cold-shoe receiver.'],
      ['ActionCamMount(fins:, nutTrap:)', 'Component', 'GoPro-compatible 2- or 3-fin mount with captured M5 nut trap.'],
      ['PipeClamp(pipeDiameter:, width:, boltSize:)', 'Component', 'Split tube/light-stand clamp with flat 1/4"-20 accessory pad.'],
    ],
    demo: `// std/rigging.forma — showcases every camera & studio rigging mount.
import "std/rigging.forma" as rig

let plate = rig.ArcaSwissPlate(length: 48mm, safetyScrews: true, slot: true).at(x: -45mm, y: 22mm).color("#37474f")
let clamp = rig.ArcaSwissClamp(length: 38mm, knobSide: "right").at(x: 15mm, y: 22mm).color(.blue)
let shoe  = rig.ColdShoeMount(type: "female", lockPin: true).at(x: 62mm, y: 22mm).color(.orange)
let gopro = rig.ActionCamMount(fins: 3, nutTrap: "M5").at(x: -30mm, y: -24mm).color(.red)
let pipe  = rig.PipeClamp(pipeDiameter: 25mm, width: 18mm, boltSize: 4).at(x: 30mm, y: -32mm).color(.green)

Union { plate; clamp; shoe; gopro; pipe }`,
  },
  {
    id: 'cable_management',
    title: 'Cable Management',
    file: 'std/cable_management.forma',
    alias: 'cab',
    tagline: 'CNC/3D-printer drag chain links & end mounts, 1- and 2-row wire combs, snap cable clips, slotted desk grommets, and reusable cable spools.',
    items: [
      ['DragChainLink(innerWidth:, innerHeight:, bendRadius:, pitch:)', 'Component', 'Articulating drag chain link with side pivot pins and crossbars.'],
      ['DragChainEnd(innerWidth:, innerHeight:)', 'Component', 'Bolt-on drag chain end-connector block.'],
      ['CableComb(wireDiameter:, count:, rows:)', 'Component', 'Parallel 1- or 2-row snap-in wire separator comb.'],
      ['SnapCableClip(cableDiameter:, mount:)', 'Component', 'Snap-in cable clip (`"screw"`, `"adhesive"`, or `"din"`).'],
      ['DeskGrommet(holeDiameter:, boardThickness:, brushSlot:)', 'Component', 'Desk cable pass-through sleeve with slotted top cover.'],
      ['CableSpool(diameter:, width:, centerHole:)', 'Component', 'Flanged wire/solder/cord spool with lightening cutouts.'],
    ],
    demo: `// std/cable_management.forma — showcases every cable management component.
import "std/cable_management.forma" as c

let link1 = c.DragChainLink(innerWidth: 15mm, innerHeight: 10mm, pitch: 18mm).at(x: -48mm, y: 24mm).color("#37474f")
let link2 = c.DragChainLink(innerWidth: 15mm, innerHeight: 10mm, pitch: 18mm).at(x: -30mm, y: 24mm).color(.gray)
let end   = c.DragChainEnd(innerWidth: 15mm, innerHeight: 10mm).at(x: -60mm, y: 24mm).color(.orange)
let comb  = c.CableComb(wireDiameter: 3.5mm, count: 6, rows: 2).at(x: 12mm, y: 24mm).color(.blue)
let clip  = c.SnapCableClip(cableDiameter: 7mm, mount: "screw").at(x: 52mm, y: 24mm).color(.green)
let grom  = c.DeskGrommet(holeDiameter: 44mm, boardThickness: 14mm, brushSlot: true).at(x: -30mm, y: -26mm, z: 14mm).color(.purple)
let spool = c.CableSpool(diameter: 48mm, width: 16mm, centerHole: 14mm).at(x: 34mm, y: -26mm).color(.orange)

Union { end; link1; link2; comb; clip; grom; spool }`,
  },
  {
    id: 'honeycomb_wall',
    title: 'Honeycomb Storage Wall (HSW)',
    file: 'std/honeycomb_wall.forma',
    alias: 'hsw',
    tagline: 'Modular 20mm Honeycomb Storage Wall (HSW) panels, snap-in hex inserts (empty, M3–M5 nut, hook), multi-panel edge connectors, and angled tool holders.',
    items: [
      ['HswPanel(cols:, rows:, wallThickness:)', 'Component', 'Hexagonal HSW wall panel section (20mm inner flat-to-flat hex grid).'],
      ['HswInsert(type:)', 'Component', 'Snap-in HSW insert (`"empty"`, `"m3_nut"`, `"m4_nut"`, `"m5_nut"`, `"hook"`).'],
      ['HswConnector(plates:)', 'Component', '2- or 3-plate HSW edge connector pin.'],
      ['HswToolHolder(toolDiameter:, count:, angle:)', 'Component', 'Angled HSW screwdriver/hex-key holder rack with rear hex plugs.'],
    ],
    demo: `// std/honeycomb_wall.forma — showcases every HSW panel, insert, connector, and rack.
import "std/honeycomb_wall.forma" as hsw

let panel = hsw.HswPanel(cols: 4, rows: 3, wallThickness: 1.8mm).at(x: -55mm, y: -25mm).color("#37474f")
let ins1  = hsw.HswInsert(type: "m4_nut").at(x: 38mm, y: 24mm).color(.orange)
let ins2  = hsw.HswInsert(type: "hook").at(x: 38mm, y: -4mm, z: 18mm).color(.blue)
let conn  = hsw.HswConnector(plates: 3).at(x: 68mm, y: 24mm).color(.green)
let rack  = hsw.HswToolHolder(toolDiameter: 8mm, count: 4, angle: 15deg).at(x: 52mm, y: -32mm).color(.purple)

Union { panel; ins1; ins2; conn; rack }`,
  },
  {
    id: 'audio',
    title: 'Audio & Speaker Enclosures',
    file: 'std/audio.forma',
    alias: 'aud',
    tagline: 'DIY speaker building blocks: recessed driver cutouts (2"–4"), hex/radial/slotted protective grilles, aerodynamically flared bass-reflex ports, and perforated acoustic baffles.',
    items: [
      ['SpeakerCutout(inchSize:, mountingHoles:, recessed:)', 'Component', 'Recessed speaker driver flange & bolt-circle cutout (`2`, `2.5`, `3`, `4` inch).'],
      ['SpeakerGrille(diameter:, pattern:, frameHeight:)', 'Component', 'Protective speaker grille (`"hex"`, `"radial"`, or `"slotted"`).'],
      ['BassReflexPort(innerDiameter:, length:, flareRadius:)', 'Component', 'Flared bass-reflex port tube with smooth entrance & exit flares.'],
      ['AcousticBaffle(width:, height:, holeRatio:)', 'Component', 'Perforated internal acoustic damping baffle panel.'],
    ],
    demo: `// std/audio.forma — showcases every audio & speaker enclosure component.
import "std/audio.forma" as a

let face = Difference {
    Box(width: 96mm, depth: 96mm, height: 8mm).fillet(r: 6mm, edges: .vertical)
    a.SpeakerCutout(inchSize: 3, mountingHoles: 4, recessed: true).at(z: 4mm)
}.at(x: -55mm, y: 22mm).color("#37474f")

let grille = a.SpeakerGrille(diameter: 76mm, pattern: "hex", frameHeight: 5mm).at(x: 42mm, y: 22mm).color(.orange)
let port   = a.BassReflexPort(innerDiameter: 30mm, length: 55mm, flareRadius: 7mm).at(x: -55mm, y: -56mm).color(.blue)
let baffle = a.AcousticBaffle(width: 84mm, height: 84mm, holeRatio: 0.3).at(x: 42mm, y: -64mm).color(.green)

Union { face; grille; port; baffle }`,
  },
];
