// expect: 3 uses a function literal
module m(s) { cube(s); }
double = function(x) x * 2;
m(double(3));
