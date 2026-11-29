// openscad: size [33.786, 20.833, 13.323] volume 619
// undef, type checks and rotate() with a value that may be a number or a list
module peg(r = undef, d = undef, h = 10, angle = 0) {
  rr = is_undef(r) ? d / 2 : r;
  rotate(angle) translate([is_list(angle) ? 20 : 10, 0, 0]) cylinder(r = rr, h = h, $fn = 24);
}
function tilt(a) = is_num(a) ? [0, 0, a] : a;
peg(d = 6);
peg(r = 2, angle = 90);
peg(r = 2, angle = [0, 0, 200]);
rotate(tilt(45)) cube([4, 4, 4]);
rotate(tilt([10, 0, 0])) translate([0, 0, 10]) cube(3);
