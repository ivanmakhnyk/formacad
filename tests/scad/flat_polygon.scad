// openscad: size [20, 20, 5] volume 1913.4
// polygons whose points end up on one line draw nothing (computed and literal points)
module wedge(a) polygon([[0, 0], [10, 0], [10, tan(a) * 10]]);
difference() {
  linear_extrude(5) square(20);
  linear_extrude(10) wedge(0);
  translate([0, 0, 2]) linear_extrude(10) wedge(30);
}
linear_extrude(5) polygon([[30, 0], [35, 0], [40, 0]]);
