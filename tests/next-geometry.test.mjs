import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PMC,contourHeight,orientations} from '../src/pmc-engine.mjs';
import {Grid3D,cover,intersects,EPS} from '../src/packing/next/spatial.mjs';
import {boundary,cutSpaces,supportSurfaces,points,roofRange} from '../src/packing/next/mep.mjs';
import {clusteredOrdering,clusterPieces,validClusterThresholds} from '../src/packing/next/clusters.mjs';
import {footprintContact,faceContact} from '../src/packing/next/contact.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {randomFrom} from '../src/packing/next/neighborhood.mjs';
import {mechanics,signedMargin,supportHull} from '../src/packing/next/mechanics.mjs';
import {timing} from './hub-fixtures/benchmark.mjs';

const box=(id,x=20,y=20,z=0,w=20,l=30,h=10,weight=10,supportIds=[])=>({
  id,rowId:id,x,y,z,w,l,h,weight,palletIndex:0,stackable:true,supportIds});
const m=(placements,opts)=>mechanics({placements},opts);
const codes=report=>report.violations.map(v=>v.code);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);
test('P05 timing uses nearest rank p95 only after twenty samples and reports dispersion',()=>{
  assert.equal(timing([4,6,5]).p95Ms,null);
  assert.deepEqual(timing(Array.from({length:20},(_,i)=>i+1)),{runs:20,minMs:1,maxMs:20,medianMs:10.5,madMs:5,p95Ms:19});
  assert.throws(()=>timing([]));
  assert.throws(()=>timing([NaN]));
});

test('P06 complete link blocks a sequence of individually similar dimensions',()=>{
  const items=[100,94,88,95].map((w,i)=>({id:String(i),w,l:100,h:30,area:w*100}));
  const calls=[];
  const order=clusteredOrdering(items,p=>{calls.push(p.id);return p.id==='3'?'other':'same';});
  assert.deepEqual(order.map(p=>p.id),['0','1','3','2']);
  assert.deepEqual(items.map(p=>p.id),['0','1','2','3']);
  assert.equal(calls.length,4);
  assert.equal(validClusterThresholds({}),false);
  assert.throws(()=>clusteredOrdering(items,x=>x.id,{height:2}));
});
test('P06 permissions and contour bands cannot be copied between similar pieces',()=>{
  const p=preparePieces([100,99,98].map((n,i)=>({id:String(i),instanceId:String(i),orientationMode:'upright',
    allowRotation:i===1,stackable:true,width:n,height:60,length:120})));
  const order=clusterPieces(p,()=>1);
  assert.deepEqual(order.map(x=>x.item.id),['0','2','1']);
  for(const piece of order)assert.equal(piece.faces.length,orientations(piece.item).length);
});
test('P07 touching a point is zero, coincident intervals and area are counted once',()=>{
  const boundary={x0:0,x1:100,y0:0,y1:100};
  const b=box('b',0,0),a=box('a',20,0),c=box('c',20,30);
  assert.equal(footprintContact(b,[c],boundary).packageCm,0);
  assert.equal(footprintContact(b,[a,a],boundary).packageCm,30);
  assert.equal(footprintContact(b,[],boundary).footprintCm,50);
  assert.equal(faceContact(b,[a,a],boundary).sideCm2,300);
  assert.equal(faceContact(b,[{...a,z:6}],boundary).sideCm2,120);
  assert.equal(faceContact(b,[{...a,z:10}],boundary).sideCm2,0);
  assert.equal(faceContact(b,[a],boundary).physicalRestraintCm2,null);
});
test('P09 randomized all-pair parity, negative origins, cell boundaries and conservative contacts',()=>{
  const random=randomFrom(897);
  for(const step of [10,35,100]) {
    const grid=new Grid3D(step);
    const arr=Array.from({length:105},(_,i)=>box(String(i),Math.round(random()*300)-150,Math.round(random()*300)-150,
      Math.floor(100*random()),1+random()*55,1+random()*40,1+random()*60));
    arr.forEach(b=>grid.insert(b));
    for(let i=0;i<220;i++) {
      const q=box('q',Math.floor(random()*330)-170,Math.floor(random()*330)-170,Math.floor(random()*120));
      const ids=list=>list.filter(b=>intersects(q,b)).map(b=>b.id).sort();
      assert.deepEqual(ids(grid.query(q)),ids(arr));
    }
    const q=box('q',-20,-30,-10);
    grid.insert(q);
    assert.ok(grid.query(box('touch',EPS/2,0,0)).some(a=>a.id==='q'));
    assert.throws(()=>grid.update({...q,h:-1}));
    assert.ok(grid.query(q).some(a=>a.id==='q'));
    assert.ok(grid.update({...q,x:700}));
    assert(!grid.query(q).some(a=>a.id==='q'));
    assert.throws(()=>grid.insert(q));
    assert.ok(grid.remove('q'));assert(!grid.remove('q'));
    assert.throws(()=>grid.query({...q,h:1e12}));
  }
  assert.throws(()=>new Grid3D(0));
});
test('P10 exact footprint union detects interior hole and overlapping support',()=>{
  const b=box('b',0,0,0,100,100);
  const parts=[box('a',0,0,0,45,100),box('c',55,0,0,45,100),box('d',40,0,0,20,45),box('e',40,55,0,20,45)];
  const c=cover(b,[...parts,parts[0]],{gaps:true});
  assert.equal(c.area,9900);assert.equal(c.full,false);
  assert.deepEqual(c.missing,[{x:45,y:45,w:10,l:10}]);
  assert(cover(b,[...parts,...c.missing]).full);
  const hull=supportHull(c.spans);
  assert.equal(signedMargin({x:50,y:50},hull),50);
  assert.equal(signedMargin({x:110,y:50},hull),-10);
});
test('P10 split, merge, conservative ancestry, per-layer caps and mass conservation',()=>{
  const deck=box('base',20,20,0,80,40,10,80);
  const a=box('a',20,20,10,20,40,10,11,['base']),b=box('b',40,20,10,60,40,10,13,['base']);
  const top=box('top',20,20,20,80,40,10,12,['a','b']);
  const placements=[a,top,deck,b];
  const before=structuredClone(placements);
  const r=m(placements,{rows:[{id:'base',maxStackLoadKg:36}]});
  assert.deepEqual(r.violations,[]);
  const p=id=>r.pieces.find(q=>q.id===id);
  assert.equal(p('base').conservativeAboveKg,36);
  assert.equal(p('a').estimatedThroughKg,14);
  assert.equal(p('b').estimatedThroughKg,22);
  assert.equal(p('a').conservativeAboveKg,12);
  assert.equal(p('top').layer,3);
  assert.equal(r.pallets[0].estimatedBaseKg,116);
  assert.equal(r.strength,'UNKNOWN');assert(!r.operationalApproved);
  assert.ok(r.missing.includes('REACTION_SPLIT'));
  assert.deepEqual(placements,before);
  const failed=m(placements,{maxLayers:2,maxFloorKgM2:1,rows:[{id:'a',maxStackLoadKg:11}]});
  for(const c of ['BEARING_EXCEEDED','LAYER_LIMIT','AREA_LOAD'])assert(codes(failed).includes(c));
});
test('P10 unknown heights, mass and invalid CG cannot manufacture a valid measurement',()=>{
  const lower=box('base'),upper=box('top',20,20,10,20,30,10,null,['base']);
  const a=m([lower,upper],{rows:[{id:'base',maxStackLoadKg:30}]});
  assert.equal(a.pallets[0].cargoCg,null);
  assert.ok(codes(a).includes('MISSING_LOAD_FOR_LIMIT'));
  const shifted=m([lower,{...upper,x:34,weight:5}]);
  assert(codes(shifted).includes('CG_OUTSIDE'));assert(codes(shifted).includes('SUPPORT_GAP'));
  assert(codes(m([lower,{...upper,z:9}])).includes('COLLISION'));
  assert(codes(m([lower,{...upper,supportIds:[]}])).includes('SUPPORT_IDENTITY'));
  assert(codes(m([{...lower,stackable:false},upper])).includes('SUPPORT_GAP'));
  assert.throws(()=>m([lower],{centres:new Map([['base',{x:30,y:0,z:0}]])}));
  assert.throws(()=>m([lower,lower]));assert.throws(()=>m([{...lower,z:NaN}]));
});
test('P10 pallet CG is in local coordinates, user supplied CG honoured',()=>{
  const b={...box('k'),y:PMC.length+10,palletIndex:1};
  const r=m([b],{centres:new Map([['k',{x:2,y:4,z:3}]])});
  assert.deepEqual(r.pallets[0].cargoCg,{x:22,y:14,z:3});
  assert(!r.missing.includes('TRUE_CG'));
});
test('P11 six 3D residual spaces contain every free voxel and none of the occupied ones',()=>{
  const s={x0:0,x1:10,y0:0,y1:10,z0:0,z1:10};
  const b=box('b',2,3,4,4,5,2);
  const free=cutSpaces([s],b);
  assert.equal(free.length,6);
  for(let x=0;x<10;x++)for(let y=0;y<10;y++)for(let z=0;z<10;z++){
    const found=free.some(a=>[x>=a.x0,x<a.x1,y>=a.y0,y<a.y1,z>=a.z0,z<a.z1].every(Boolean));
    assert.equal(found,!intersects(b,box('q',x,y,z,1,1,1)));
  }
});
test('P11 inverse roof uses absolute z+h and mirrors only the candidate frame',()=>{
  const s={...boundary(0),z:150},b={w:60,l:40,h:70};
  for(const mirrored of [false,true]) {
    const options=[...points(s,b,mirrored,20)];
    assert(options.length>=2);
    for(const p of options)assert(p.z+p.h<=contourHeight(mirrored?p.x:p.x+p.w,mirrored)+EPS);
    assert(![...points(s,{...b,h:100},mirrored)].length);
    const span=roofRange(b.h,mirrored),tight=roofRange(s.z+b.h,mirrored);
    assert(span.right-span.left>tight.right-tight.left);
  }
  assert.equal(roofRange(PMC.maxHeight+1),null);
  near(roofRange(PMC.maxHeight).right,PMC.shoulderX);
});
test('P11 coplanar support permits a bridge only without a hole',()=>{
  const b=boundary(0),s1=box('a'),s2=box('b',40,20);
  assert(supportSurfaces(b,[s1,s2]).some(r=>r.x1-r.x0===40&&r.y1-r.y0===30));
  assert(!supportSurfaces(b,[s1,{...s2,x:41}]).some(r=>r.x1-r.x0>=40));
});
