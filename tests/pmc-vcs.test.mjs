import assert from 'node:assert/strict';
import test from 'node:test';
import {footprintContact,planContact} from '../src/packing/vcs.mjs';
import {runPackingV2} from '../src/packing/optimizer-v2.mjs';

const box=(x,y,w=40,l=40,z=0)=>({x,y,w,l,z,h:30});
const boundary={x0:0,y0:0,x1:200,y1:200};

test('face segments are unioned and corner and artificial boundaries add no package contact',()=>{
  const b=box(40,40);
  const neighbours=[box(0,40,40,25),box(0,55,40,25),box(0,0),box(40,0,40,40,30)];
  assert.deepEqual(footprintContact(b,neighbours,boundary),
    {packageMm:40,footprintMm:0,physicalRestraintMm:null,normalized:.25});
  assert.equal(footprintContact(b,[],boundary).normalized,0);
});

test('only the configured usable boundary counts and pair lengths are counted once per PMC',()=>{
  const a=box(0,0), b=box(40,0);
  assert.deepEqual(footprintContact(a,[b],boundary,.25),
    {packageMm:40,footprintMm:80,physicalRestraintMm:null,normalized:.375});
  assert.deepEqual(planContact([[a,b],[a]],boundary),
    {packageMm:40,footprintMm:200,physicalRestraintMm:null});
  assert.equal(footprintContact(a,[b],boundary,0).normalized,.25);
});

test('VCS is an extra bounded policy and its result still passes exact checks',()=>{
  const rows=[{id:'a',width:52,length:100,height:60,quantity:4,orientationMode:'upright'}];
  const p=runPackingV2(rows,{}, {vcs:true});
  assert.equal(p.optimization.startsEvaluated,15);
  assert.equal(p.geometryReview.checks.collision.status,'PASS');
  assert.equal(p.summary.placedCount,4);
});
