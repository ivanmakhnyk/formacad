# Forma Robotics Library (`libraries/robotics`)

A modular, AI-friendly 3D CAD library of popular DIY robotics modules, Chinese electronics boards, motor drivers, actuators, sensors, wheels, tracks, and mobile platforms written in [Forma](../../docs/language.md).

Designed for two workflows:
1. **3D-printable robot design** — drop hardware models into a `.forma` assembly as `.reference` geometry and subtract exact mounting pockets, screw holes, and port cutouts from your chassis.
2. **Physics & 3D terrain simulation readiness** — every module ships with a simplified `.collision` proxy and structured `PhysicsSpec` / `ActuatorSpec` metadata (real mass in grams, friction, torque, RPM, and joint axes) so assemblies can be exported per-layer (`--export-layers`) and bridged to MuJoCo, PyBullet, or Gazebo.

## Tree Structure

```text
libraries/robotics/
├── catalog.json                  # Machine-readable index for AI assistants (search all parts in 1 read)
├── _core/
│   ├── types.forma               # Anchor, MountHole, PhysicsSpec, ActuatorSpec, WheelSpec, PlatformSpec
│   ├── layers.forma              # Hardware, Collision, and Keepout layer presets
│   └── helpers.forma             # HolePatternCutout, StandoffPattern, logSimLink, logSimJoint
├── actuators/
│   ├── dc_gearmotors/            # tt_motor, n20_motor, jga25_370
│   ├── servos/                   # sg90, mg996r
│   └── steppers/                 # stepper_28byj48, nema17
├── controllers/                  # arduino_nano, arduino_uno, esp32_devkit, wemos_d1_mini
├── drivers/                      # mx1508, ta6586, l9110s, tb6612fng, l298n, pca9685, uln2003
├── sensors/                      # hcsr04, tcrt5000, mpu6050, optical_encoder
├── comms_ui/                     # ps2_receiver, jdy31_bt, oled_096
├── power/                        # battery_18650_box, tp4056, lm2596, mini360
├── locomotion/
│   ├── wheels/                   # tt_wheel_65mm, mecanum_wheel, offroad_tire
│   ├── tracks/                   # rubber_track
│   └── casters/                  # ball_caster
├── platforms/                    # chassis_2wd, chassis_4wd, tank_chassis
├── manipulators/                 # pan_tilt_sg90, arm_4dof
└── examples/
    ├── ghex_v1.forma             # Six-legged robot with individual leg exports
    └── rover_4wd.forma           # Complete 4WD robot assembly using the library
```

## Module Convention (4-Artifact Contract)

Every module follows the same predictable API so humans and AI assistants can use any part without guessing:

1. **Coordinate Standard:**
   - **PCBs / Drivers / MCUs / Batteries / Platforms:** centered in `X/Y`, bottom face at `Z = 0`, `+Z` up.
   - **Servos:** output shaft axis centered on `X = 0, Y = 0`, underside of mounting ears at `Z = 0`, output shaft pointing `+Z`.
   - **Wheels:** hub centered at `(0, 0, 0)`, rotation axis along `Z` (rotate `x: 90deg` to mount on a `Y` axle).
2. **`<Part>Spec` struct + default instances** — holds exact dimensions, `mountHoles()`, anchor functions (e.g., `shaftLeft()`, `usbPort()`), and `physics` / `actuator` specs. Handle vendor clone variance cleanly with `.with(...)`:
   ```swift
   let customEsp = esp.esp32_30pin.with(width: 52mm)
   ```
3. **Unified `mode:` parameter on every component:**
   - `mode: .visual` *(default)* — color-coded reference model. Modules do not set a layer, so in an assembly put them on a non-exported layer such as `L.hardwareLayer` from `_core/layers.forma` to keep them out of STL export.
   - `mode: .cutout` — mounting holes, pockets, and port/shaft clearance for use inside `Difference { chassis; ... }`.
   - `mode: .collision` — simplified convex `Box` / `Cylinder` proxy for fast physics simulation.
   - `mode: .keepout` *(optional where relevant)* — swept clearance or plug insertion zone.

## Quick Example

Save this under `examples/` at the repository root. The deck and board supports are printable. Toggle Hardware to see the fitted parts.

```swift
import "../libraries/robotics/actuators/dc_gearmotors/tt_motor.forma" as tt
import "../libraries/robotics/locomotion/wheels/tt_wheel_65mm.forma" as wheel
import "../libraries/robotics/controllers/arduino_nano.forma" as nano
import "../libraries/robotics/drivers/mx1508.forma" as mx
import "../libraries/robotics/_core/layers.forma" as L

// The deck rests on the motor and clears the wheel by 1 mm.
Box(width: 120mm, depth: 70mm, height: 3mm).at(z: 43.75mm)
tt.TTMotor().at(x: -20mm, y: 24mm, z: 21.25mm).layer(L.hardwareLayer)
wheel.TTWheel65mm().rotate(x: 90deg).at(x: -31.3mm, y: 49mm, z: 32.5mm).layer(L.hardwareLayer)

// Support the Nano above its downward-facing headers.
for h in nano.arduinoNano.mountHoles() {
    Cylinder(d: 3mm, h: 5mm).at(x: h.pos[0], y: h.pos[1], z: 46.75mm)
}
nano.ArduinoNano().at(z: 51.75mm).layer(L.hardwareLayer)
mx.MX1508().at(x: 38mm, z: 46.75mm).layer(L.hardwareLayer)
```

## Simulation layers

The JSON following each `SIM_JOINT` log prefix names its parent and child export layers.
Positions in `pos_mm` are numbers in millimetres. GHex exports each leg separately
(`leg_fl`, `leg_ml`, `leg_rl`, `leg_fr`, `leg_mr`, `leg_rr`) in place of the old
`Legs_Tripod_A` and `Legs_Tripod_B` groups. The tripod colors are unchanged.

## Validation

Run the automated library test script (validates every module in `.visual`, `.cutout`, and `.collision` modes, plus the rover and GHex assemblies):

```bash
node scripts/test-robotics-lib.mjs
```
