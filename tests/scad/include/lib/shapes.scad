r_default = 2;
module rounded(s, r = r_default) {
  hull() for (x = [r, s - r], y = [r, s - r]) translate([x, y, 0]) cylinder(r = r, h = 5, $fn = 24);
}
rounded(100);
