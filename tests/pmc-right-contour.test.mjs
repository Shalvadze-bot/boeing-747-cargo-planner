import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRCRAFT_RIGHT_POINTS, RIGHT_PALLET_OFFSET, contourOutline, contourHeight, contourWidthAtHeight, contourArea } from '../src/pmc-right-contour.mjs';
import { PMC, runPacking } from '../src/pmc-engine.mjs';
import { lateralBounds } from '../src/pmc-long-cargo.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} vs ${b}`);
test('A330F right outline preserves all 500 source coordinates and the low-wall return',()=>{
 assert.equal(AIRCRAFT_RIGHT_POINTS.length,500);
 const normal=contourOutline(), mirror=contourOutline(true);
 for(const [i,[x,z]] of AIRCRAFT_RIGHT_POINTS.entries()){
   near(normal[i+2][0]+RIGHT_PALLET_OFFSET,x);
   near(normal[i+2][1],z);
   near(mirror[i+2][0]+normal[i+2][0],PMC.width);
 }
 near(RIGHT_PALLET_OFFSET,0.08);
 near(Math.max(...normal.map(([x])=>x)),244.55);
 near(normal.at(-2)[0],243.92);
 near(normal.at(-2)[1],0);
});
test('right contour, inverse boundary and net usable rectangular floor agree',()=>{
 for(const [x,z] of [[120,240.57],[180,196.73],[240,101.95]]){
   near(contourHeight(x-RIGHT_PALLET_OFFSET),z);
   near(contourHeight(PMC.width-x+RIGHT_PALLET_OFFSET,true),z);
   near(contourWidthAtHeight(z),x-RIGHT_PALLET_OFFSET);
 }
 assert.equal(PMC.margin,8.5);
 near(PMC.width-2*PMC.margin,226.84);
 near(PMC.length-2*PMC.margin,300.5);
 near(contourArea(PMC.margin,PMC.width-PMC.margin,true),contourArea(PMC.margin,PMC.width-PMC.margin));
 const edge={w:70,h:200,x:8.5,y:8.5,l:20};
 const range=lateralBounds(edge);
 assert.ok(range.valid);
 near(contourHeight(range.max+edge.w),edge.h);
});
test('wide carton is accepted below, rejected just above the same curved roof',()=>{
 const row={id:'curve-box',name:'Synthetic only',length:40,width:220,quantity:1,allowRotation:false};
 const cut=contourHeight(PMC.margin+row.width);
 assert.equal(runPacking([{...row,height:cut-.05}],{maxPallets:1}).placements.length,1);
 assert.equal(runPacking([{...row,height:cut+.05}],{maxPallets:1}).placements.length,0);
});
