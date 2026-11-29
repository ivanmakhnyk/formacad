// openscad: size [20, 50, 5] volume 2759.8
include <parts.scad>
use <lib/shapes.scad>
size = 20; // [5:50]
plate(size);
translate([0, 30, 0]) rounded(size, 3);
echo("size is", s = size);
text_h = 2;
translate([40, 0, 0]) color([0.2, 0.4, 1, 0.5]) %cube(5);
*sphere(100);
