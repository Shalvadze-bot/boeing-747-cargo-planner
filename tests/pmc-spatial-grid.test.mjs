import assert from 'node:assert/strict';
import test from 'node:test';
import { SpatialGrid } from '../src/geometry/spatial-grid.mjs';
import { boxRelation } from '../src/geometry/pmc-geometry.mjs';
import { runPackingV2 } from '../src/packing/optimizer-v2.mjs';
import { TC_MCZ_CONDITIONAL,profileRef } from '../src/profiles/aircraft-profiles.mjs';

const b=(id,x,y,w,l,z=0)=>({id,x,y,w,l,z,h:10});
const exact=(target,boxes)=>boxes.filter(box=>box.id!==target.id&&boxRelation(target,box)==='OVERLAP')
  .map(box=>box.id).sort();

test('inclusive cells retain face, corner and multicell neighbours while the exact test decides overlap',()=>{
  const a=b('a',0,0,300,300);
  const grid=new SpatialGrid(100);
  grid.insert(a);
  for(const target of [b('b',300,100,40,40),b('c',300,300,40,40),b('d',299.9,299.9,40,40)]) {
    assert.deepEqual(grid.query(target).map(box=>box.id),['a']);
    assert.deepEqual(exact(target,grid.query(target)),exact(target,[a]));
  }
  assert.equal(grid.remove('a'),true);
  assert.deepEqual(grid.query(a),[]);
  grid.insert(a);
  assert.equal(grid.update({...a,x:1000}),true);
  assert.deepEqual(grid.query(a),[]);
  assert.throws(()=>grid.update({...a,x:Infinity}),RangeError);
  assert.deepEqual(grid.query({...a,x:1000}).map(box=>box.id),['a']);
  assert.equal(grid.update(b('missing',100,100,30,30)),false);
  assert.deepEqual(new SpatialGrid(100).query(a),[]);
});

test('seeded mirrored, mixed-height and multicell queries match brute force at multiple sizes',()=>{
  let seed=723;
  const n=max=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%max);
  const boxes=Array.from({length:130},(_,i)=>b(String(i),n(2400)-30,n(3100),1+n(800),1+n(1200),n(20)));
  for(const size of [100,250,600,1200]) for(const mirrored of [false,true]) {
    const mirror=box=>mirrored?{...box,x:2438.4-box.x-box.w}:box;
    const dataset=boxes.map(mirror);
    const grid=new SpatialGrid(size);
    for(const box of dataset) grid.insert(box);
    for(const target of dataset) {
      const neighbours=grid.query(target);
      assert.equal(new Set(neighbours.map(box=>box.id)).size,neighbours.length);
      assert.deepEqual(exact(target,neighbours),exact(target,dataset));
    }
  }
});

test('optimizer grid and brute force yield the same canonical plans after LNS repairs',()=>{
  const rows=Array.from({length:12},(_,i)=>({id:'box'+i,width:33+i*3,length:100-i*2,
    height:70,quantity:2,orientationMode:'upright',allowRotation:true}));
  for(const mirrored of [false,true]){
    const config={maxPallets:3,mirrored,geometryProfile:profileRef(TC_MCZ_CONDITIONAL)};
    const opts={lns:true,seed:726,vcs:true,clustering:true};
    const brute=runPackingV2(rows,config,opts);
    for(const gridCellMm of [250,600,1200]){
      const indexed=runPackingV2(rows,config,{...opts,grid:true,gridCellMm});
      assert.deepEqual(indexed.placements,brute.placements);
      assert.deepEqual(indexed.unplaced,brute.unplaced);
      assert.deepEqual(indexed.geometryReview,brute.geometryReview);
      assert.equal(indexed.optimization.searchWork,brute.optimization.searchWork);
      assert.ok(indexed.optimization.exactCollisionChecks<=brute.optimization.exactCollisionChecks);
    }
  }
});
