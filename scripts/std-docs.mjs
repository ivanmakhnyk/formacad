// Metadata, API reference tables, and interactive demo programs for the 8 Forma standard libraries.

export const STD_DOCS = [
  {
    id: 'fasteners',
    title: 'Fasteners',
    file: 'std/fasteners.forma',
    alias: 'fasteners',
    tagline: 'Metric screw holes, brass heat-set inserts, hex nut traps, magnet pockets, and reference bolts with 3D-printing clearances.',
    items: [
      ['holeDiameter(size:, clearance:)', 'Function', 'Clearance hole diameter for M2..M8 screws (default clearance 0.2mm).'],
      ['nutWidth(size:)', 'Function', 'ISO hex nut width across flats for M2..M8.'],
      ['headDiameter(size:)', 'Function', 'ISO socket-head cap diameter for M2..M8.'],
      ['ScrewHole(size:, depth:, head:, clearance:)', 'Component', 'Through-hole cutter with `.socket` counterbore, `.countersunk` 90° bevel, or `.none`.'],
      ['HeatInsert(size:, depth:)', 'Component', 'Heat-set brass insert pocket (Ruthex / CNC Kitchen style) with lead-in chamfer.'],
      ['NutTrap(size:, depth:, clearance:, slot:)', 'Component', 'Hexagonal nut pocket with optional side insertion slot (`slot: 10mm`).'],
      ['MagnetPocket(d:, h:, clearance:)', 'Component', 'Press-fit pocket for neodymium disc magnets (default 6×2mm).'],
      ['Bolt(size:, length:)', 'Component', 'Reference socket-head bolt model (great with `.layer(.reference)`).'],
    ],
    demo: `// std/fasteners.forma demo: test block with screw hole, heat-set insert,
// side-entry nut trap, magnet pocket, and a reference M3 bolt.

import "std/fasteners.forma" as f

let block = Difference {
    Box(width: 64mm, depth: 22mm, height: 10mm)
        .fillet(r: 3mm, edges: .vertical)
        .chamfer(0.6mm, edges: .top)
    f.ScrewHole(size: 3, depth: 10mm, head: .socket).at(x: -22mm)
    f.ScrewHole(size: 3, depth: 10mm, head: .countersunk).at(x: -7mm)
    f.HeatInsert(size: 3, depth: 6mm).at(x: 8mm, z: 4mm)
    f.NutTrap(size: 3, depth: 3.2mm, slot: 12mm).at(x: 22mm, z: 2mm)
    f.MagnetPocket(d: 6mm, h: 2mm).at(x: 22mm, z: 8mm)
}.color(.blue)

Union {
    block
    f.Bolt(size: 3, length: 12mm).at(x: -22mm, z: 12mm).layer(.reference)
}`,
  },
  {
    id: 'joints',
    title: 'Joints',
    file: 'std/joints.forma',
    alias: 'joints',
    tagline: 'Screwless 3D-printable mechanical connections: cantilever snap-fits, dovetails, print-in-place hinges, and alignment pins.',
    items: [
      ['SnapFit(width:, length:, thick:, hook:)', 'Component', 'Cantilever snap-fit clip with tapered catch ramp.'],
      ['DovetailPin(width:, depth:, height:, flare:, clearance:)', 'Component', 'Male dovetail tenon for joining split parts without glue or screws.'],
      ['DovetailSlot(width:, depth:, height:, flare:, clearance:)', 'Component', 'Matching female dovetail slot cutter (use inside `Difference`).'],
      ['Hinge(length:, d:, leaf:, thick:, knuckles:, clearance:)', 'Component', 'Print-in-place knuckle hinge that prints assembled in one piece.'],
      ['AlignmentPin(d:, h:)', 'Component', 'Registration pin with chamfered lead-in tip.'],
      ['AlignmentHole(d:, h:, clearance:)', 'Component', 'Matching registration socket cutter (use inside `Difference`).'],
    ],
    demo: `// std/joints.forma demo: print-in-place hinge, dovetail pair, snap-fit clip, and alignment pins.

import "std/joints.forma" as j

Union {
    j.Hinge(length: 36mm, knuckles: 3).color(.orange)
    // Dovetail male pin & matching slotted block
    Union {
        Box(width: 20mm, depth: 8mm, height: 10mm).at(y: -4mm)
        j.DovetailPin(width: 10mm, depth: 6mm, height: 10mm)
    }.at(x: -36mm).color(.blue)
    Difference {
        Box(width: 20mm, depth: 12mm, height: 10mm).at(y: 12mm)
        j.DovetailSlot(width: 10mm, depth: 6mm, height: 10mm).at(y: 6mm)
    }.at(x: -36mm).color(.gray)
    // Snap-fit clip & alignment pin
    j.SnapFit(width: 6mm, length: 14mm).at(x: 34mm, y: 4mm).color(.green)
    j.AlignmentPin(d: 5mm, h: 8mm).at(x: 34mm, y: -10mm).color(.yellow)
}`,
  },
  {
    id: 'enclosures',
    title: 'Enclosures',
    file: 'std/enclosures.forma',
    alias: 'enclosures',
    tagline: 'Reusable enclosure features: gusseted PCB standoffs, rounded ventilation slots, lid centering lips, mounting ears, and screw bosses.',
    items: [
      ['Standoff(h:, od:, hole:, gussets:)', 'Component', 'PCB mounting standoff with reinforcing gussets and screw pilot hole.'],
      ['VentSlots(count:, slotW:, slotL:, pitch:, depth:)', 'Component', 'Array of rounded cooling vent slots (use inside `Difference`).'],
      ['LidLip(width:, depth:, height:, wall:, r:, clearance:)', 'Component', 'Centering perimeter rim for snap/drop-in enclosure lids.'],
      ['MountingEar(width:, length:, thick:, hole:)', 'Component', 'External flange tab with mounting screw hole.'],
      ['CornerPost(h:, od:, hole:)', 'Component', 'Internal corner screw boss for securing enclosure lids.'],
    ],
    demo: `// std/enclosures.forma demo: vented enclosure base with standoffs, mounting ears, and lid lip.

import "std/enclosures.forma" as enc

let w = 70mm
let d = 46mm

Difference {
    Union {
        Box(width: w, depth: d, height: 4mm).fillet(r: 4mm, edges: .vertical)
        enc.LidLip(width: w - 4mm, depth: d - 4mm, height: 4mm).at(z: 4mm)
        enc.Standoff(h: 8mm, gussets: 4).at(x: -22mm, y: -12mm, z: 4mm)
        enc.Standoff(h: 8mm, gussets: 4).at(x: -22mm, y: 12mm, z: 4mm)
        enc.MountingEar().at(x: -w / 2, y: 0mm).rotate(z: 90deg)
        enc.MountingEar().at(x: w / 2, y: 0mm).rotate(z: -90deg)
    }
    enc.VentSlots(count: 5, slotL: 24mm).at(x: 12mm, z: -1mm)
}.color(.gray)`,
  },
  {
    id: 'electronics',
    title: 'Electronics',
    file: 'std/electronics.forma',
    alias: 'elec',
    tagline: 'Reference boards (Raspberry Pi, ESP32, 18650 cells) for .reference fit checks plus ready-made port, OLED, and fan cutouts.',
    items: [
      ['RaspberryPiBoard()', 'Component', 'Raspberry Pi 4/5 reference PCB (85×56mm) with headers and ports.'],
      ['ESP32Board()', 'Component', 'ESP32 DevKit reference PCB (51.5×28mm).'],
      ['USBC_Cutout(wall:, clearance:)', 'Component', 'Rounded USB-C port opening cutter (cuts along Y).'],
      ['FanCutout(size:, wall:, hole:)', 'Component', 'Cooling fan airway + 4 mounting holes for 30/40/50/60/80/120mm fans.'],
      ['OLED_Cutout(wall:)', 'Component', '0.96" I2C OLED display window + 4 M2 mounting holes.'],
      ['Battery18650()', 'Component', '18650 lithium-ion cell reference model (18×65mm).'],
      ['BatteryHolder18650(wall:)', 'Component', 'Printable snap-in 18650 battery cradle.'],
    ],
    demo: `// std/electronics.forma demo: 40mm fan grill plate, 18650 cradle, and translucent ESP32 reference.

import "std/electronics.forma" as elec

let panel = Difference {
    Box(width: 56mm, depth: 56mm, height: 4mm)
        .fillet(r: 4mm, edges: .vertical)
        .chamfer(0.6mm, edges: .top)
    elec.FanCutout(size: 40mm, wall: 4mm).at(z: 2mm)
}.color(.black)

Union {
    panel
    elec.BatteryHolder18650().at(y: 44mm).color(.orange)
    elec.Battery18650().at(y: 44mm, z: 11mm).layer(.reference)
    elec.ESP32Board().at(z: 10mm).layer(.reference)
}`,
  },
  {
    id: 'mechanics',
    title: 'Mechanics',
    file: 'std/mechanics.forma',
    alias: 'mech',
    tagline: 'Spur and helical gears, linear racks, ball bearings & press-fit seats, D-shaft bores, and NEMA 17 stepper mounts.',
    items: [
      ['pitchRadius(teeth:, mod:)', 'Function', 'Exact pitch radius (`teeth * mod / 2`) for spacing meshing gears.'],
      ['SpurGear(teeth:, mod:, thickness:, bore:, twist:)', 'Component', 'Spur or helical gear (`twist: 20deg`) with center bore.'],
      ['GearRack(teeth:, mod:, thickness:, back:)', 'Component', 'Linear gear rack matching `SpurGear(mod:)`.'],
      ['Bearing(od:, id:, width:)', 'Component', 'Reference ball bearing (default 608: 22×8×7mm).'],
      ['BearingSeat(od:, width:, clearance:)', 'Component', 'Press-fit bearing pocket cutter (use inside `Difference`).'],
      ['DShaftHole(d:, flat:, depth:, clearance:)', 'Component', 'D-shaft bore cutter with flat on +X side.'],
      ['Nema17Mount(wall:)', 'Component', 'NEMA 17 stepper motor faceplate cutout (31mm M3 bolt pattern + 22.6mm pilot).'],
    ],
    demo: `// std/mechanics.forma demo: meshing spur + helical gears, matching rack, and 608 bearing.

import "std/mechanics.forma" as mech

let m = 2mm
let r1 = mech.pitchRadius(teeth: 16, mod: m)
let r2 = mech.pitchRadius(teeth: 10, mod: m)

Union {
    mech.SpurGear(teeth: 16, mod: m, thickness: 7mm, bore: 8mm).color(.orange)
    mech.SpurGear(teeth: 10, mod: m, thickness: 7mm, bore: 5mm)
        .at(x: r1 + r2 + 0.3mm)
        .rotate(z: 18deg)
        .color(.blue)
    mech.GearRack(teeth: 10, mod: m, thickness: 7mm)
        .at(x: 6mm, y: -r1 - 3.5mm)
        .color(.gray)
    mech.Bearing().at(z: 9mm).layer(.reference)
}`,
  },
  {
    id: 'threads',
    title: 'Threads',
    file: 'std/threads.forma',
    alias: 'threads',
    tagline: '3D-printable helical metric threads (external rods & internal taps), PET bottle necks, and 1/4"-20 tripod mounts.',
    items: [
      ['MetricThread(d:, pitch:, h:, internal:, clearance:)', 'Component', '3D-printable helical thread rod with chamfered lead-in, or internal cutter (`internal: true`).'],
      ['BottleNeck(h:, wall:)', 'Component', 'Standard 28mm PET bottle neck (PCO-1881, 2.7mm pitch).'],
      ['TripodHole(depth:, clearance:)', 'Component', '1/4"-20 camera tripod mounting hole cutter (use inside `Difference`).'],
    ],
    demo: `// std/threads.forma demo: printable M14 bolt, matching threaded nut, and PET bottle neck.

import "std/threads.forma" as th

let bolt = Union {
    Polygon(sides: 6, d: 22mm).extrude(height: 6mm)
    th.MetricThread(d: 14mm, pitch: 2.2mm, h: 18mm).at(z: 6mm)
}.color(.orange)

let nut = Difference {
    Polygon(sides: 6, d: 24mm).extrude(height: 8mm)
    th.MetricThread(d: 14mm, pitch: 2.2mm, h: 10mm, internal: true).at(z: -1mm)
}.at(x: 28mm).color(.blue)

Union {
    bolt
    nut
    th.BottleNeck().at(x: -32mm).color(.green)
}`,
  },
  {
    id: 'gridfinity',
    title: 'Gridfinity & Mounting',
    file: 'std/gridfinity.forma',
    alias: 'gf',
    tagline: '42mm-pitch Gridfinity bins and baseplates, IKEA Skadis pegboard hooks, and 35mm DIN rail clips.',
    items: [
      ['BaseFoot(magnets:)', 'Component', 'Single 42×42mm Gridfinity stepped base foot with optional 6×2mm magnet pockets.'],
      ['Baseplate(x:, y:)', 'Component', 'Gridfinity baseplate grid (`x` by `y` 42mm cells).'],
      ['Bin(x:, y:, z:, wall:, magnets:)', 'Component', 'Parametric Gridfinity storage bin (`z` in 7mm height units).'],
      ['SkadisHook(reach:, thick:)', 'Component', 'Hook for IKEA Skadis pegboard slots (5×15mm).'],
      ['DinRailClip(width:, thick:)', 'Component', 'Snap-on clip for standard 35mm EN 60715 top-hat DIN rails.'],
    ],
    demo: `// std/gridfinity.forma demo: 1x1 Gridfinity bin, IKEA Skadis hook, and 35mm DIN rail clip.

import "std/gridfinity.forma" as gf

Union {
    gf.Bin(x: 1, y: 1, z: 3).color(.blue)
    gf.SkadisHook(reach: 24mm).at(x: 34mm, z: 0mm).color(.orange)
    gf.DinRailClip(width: 16mm).at(x: -46mm, z: 0mm).color(.gray)
}`,
  },
  {
    id: 'patterns',
    title: 'Patterns & Ergonomics',
    file: 'std/patterns.forma',
    alias: 'pat',
    tagline: 'Linear & circular arrays, hexagonal honeycomb cutouts, diamond-knurled rotary knobs, cable clips, and zip-tie slots.',
    items: [
      ['LinearArray(count:, step:, center:) { ... }', 'Component', 'Repeats child shapes in a straight line along X.'],
      ['CircularArray(count:, r:) { ... }', 'Component', 'Repeats child shapes evenly around a circle of radius `r`.'],
      ['HexGrid(cols:, rows:, cell:, wall:, depth:)', 'Component', 'Hexagonal honeycomb cutout grid (use inside `Difference`).'],
      ['KnurledKnob(d:, h:, teeth:, bore:)', 'Component', 'Diamond-knurled rotary knob with chamfered top and shaft bore.'],
      ['CableClip(cableD:, count:, wall:)', 'Component', 'Desk/wall snap-in multi-cable organizer clip.'],
      ['ZipTieSlot(width:, thick:, depth:)', 'Component', 'Zip-tie pass-through slot cutter.'],
    ],
    demo: `// std/patterns.forma demo: diamond-knurled knob, 3-slot cable clip, and honeycomb panel.

import "std/patterns.forma" as pat

let panel = Difference {
    Box(width: 52mm, depth: 36mm, height: 3mm).fillet(r: 3mm, edges: .vertical)
    pat.HexGrid(cols: 4, rows: 3, cell: 7.5mm).at(z: 1.5mm)
}.at(y: -30mm).color(.gray)

Union {
    pat.KnurledKnob(d: 26mm, h: 14mm).at(x: -18mm).color(.orange)
    pat.CableClip(cableD: 5mm, count: 3).at(x: 22mm).color(.blue)
    panel
}`,
  },
];
