// openscad (with $fa=1 $fs=0.1, as smooth as Forma): size [6.196, 80.58, 6.4] volume 1299.6
// Regression: a for loop inside minkowski() is one child (a union); summing each cylinder separately never finished.
lineSize = 16; // number of bit places (pcs) 
diameter=4.6;  // bit place diameter (depends on filament you use) (mm) 
depth=8;       // depth of bit place (mm) 
thickness=0.8; // wall thickness (mm) 

r=diameter/2;
h=depth;
b=thickness;
difference() {
    minkowski(){
        for(i=[0:lineSize-1]) 
            translate([0, (r*2+b/2)*i,0]) 
                cylinder(h,r,r,$fn=6);
        sphere(r=b);
    }
    for(i=[0:lineSize-1]) 
        translate([0, (r*2+b/2)*i,b*2]) 
            cylinder(h+b*2,r,r,$fn=6);
    for(i=[0:lineSize-1]) 
        translate([0, (r*2+b/2)*i,0]) 
            cylinder(h,1,1,$fn=6);
    cube([1000,1000,b*2],center=true);
    translate([0, 0,h]) cube([1000,1000,b*2],center=true);
}

