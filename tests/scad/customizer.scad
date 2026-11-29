// openscad: size [125.64, 127, 25] volume 12634.8
// Parametric box
// Customizer parameters, modules, loops and extrusions

/* [Size] */
// Box width
width = 40; // [10:100]
depth = 30; // [10:1:80]
height = 20;
style = "round"; // [round, square]
wall = 2; // [1:Thin, 2:Normal, 3:Thick]
lid = true;
/* [Hidden] */
$fn = 48;
eps = 0.01;

module shell(w, d, h) {
  difference() {
    cube([w, d, h]);
    translate([wall, wall, wall]) cube([w - 2*wall, d - 2*wall, h]);
  }
}

function half(x) = x / 2;

shell(width, depth, height);
if (lid) translate([0, depth + 5, 0]) cube([width, depth, wall]);
for (i = [0:3]) rotate([0, 0, i * 90]) translate([60, 0, 0]) cylinder(r = half(4), h = 10);
rotate(45) translate([0, 80, 0]) cube(10, center = true);
pts = [for (i = [0:5]) [cos(i * 60) * 10, sin(i * 60) * 10]];
translate([0, -40, 0]) linear_extrude(height = 5, twist = 30) polygon(pts);
color("red") translate([-30, 0]) sphere(d = 8);
