// openscad: size [6, 6, 6] volume 216
module m(s) { cube(s); }
double = function(x) x * 2;
assert(is_function(double));
m(double(3));
