// openscad: size [115.976, 125, 90.116] volume 5491.4
$fn = 32;
module ring(r = 10, t = 2) {
  rotate_extrude() translate([r, 0]) circle(r = t);
}
module place(n = 4, r = 20) {
  for (i = [0 : n - 1]) rotate(i * 360 / n) translate([r, 0, 0]) children();
}
function fact(n) = n <= 1 ? 1 : n * fact(n - 1);
function sum(v, i = 0) = i >= len(v) ? 0 : v[i] + sum(v, i + 1);
evens = [for (i = [0:10]) if (i % 2 == 0) i];
pairs = [for (i = [1:3]) for (j = [1:2]) [i, j]];
flat = [for (p = pairs) each p];
ring();
place(6, 30) cylinder(r = 2, h = fact(3));
translate([0, 0, 20]) mirror([1, 0, 0]) translate([15, 0, 0]) cube([5, sum(evens), 3]);
translate([0, 0, -20]) scale([1, 2, 0.5]) rotate([30, 0, 0]) translate([0, 5, 0]) cube(4, center = true);
multmatrix([[1, 0.5, 0, 10], [0, 1, 0, 0], [0, 0, 1, 40], [0, 0, 0, 1]]) cube([3, 3, len(flat)]);
hull() { translate([50, 0, 0]) sphere(3); translate([60, 0, 0]) sphere(5); }
translate([-50, 0, 0]) linear_extrude(4) offset(r = 1) square([10, 5]);
translate([-50, 30, 0]) linear_extrude(2) polygon(points = [[0,0],[20,0],[20,20],[0,20],[5,5],[15,5],[15,15],[5,15]], paths = [[0,1,2,3],[4,5,6,7]]);
intersection_for (a = [0, 60, 120]) rotate([0, 0, a]) translate([0, -40, 0]) cube([30, 8, 8], center = true);
translate([0, 60, 0]) cylinder(h = 10, r1 = 5, r2 = 0);
translate([20, 60, 0]) cylinder(h = 10, r1 = 0, r2 = 5);
translate([40, 60, 0]) cylinder(10, 5);
translate([0, -60, 0]) rotate_extrude(angle = 90) translate([5, 0]) square([2, 4]);
translate([0, 0, 60]) difference() { cube(10); for (x = [2:3:8]) translate([x, -1, 5]) rotate([-90, 0, 0]) cylinder(d = 1.5, h = 12); }
