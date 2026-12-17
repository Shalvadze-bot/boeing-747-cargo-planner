import test from 'node:test';
import assert from 'node:assert/strict';
import {SAMPLE_CARGO,DEFAULT_CONFIG} from '../src/pmc-engine.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {sideArea} from '../src/packing/next/compact-stacks.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';

const equal=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,[a,b].join(' vs '));
const shape=boxes=>boxes.map(b=>[b.id,b.w,b.l,b.h,b.z,b.palletIndex,...b.supportIds]).sort();
const rows=SAMPLE_CARGO.map(r=>({...r,orientationMode:'all'}));
for(const mirrored of [false,true])test('contact refinement closes internal gaps and preserves layers, support and balance, mirror='+mirrored,()=>{
  const config={...DEFAULT_CONFIG,mirrored};
  const base=solveStudy(rows,config,{compaction:false});
  const run=solveStudy(rows,config,{goal:'recommended'});
  const before=base.result.placements,after=run.result.placements;
  assert.equal(run.evaluation.simulationGeometryStatus,'PASS');
  assert.equal(run.evaluation.validationReport.operationalApproved,false);
  assert.deepEqual(mechanics(run.result).violations,[]);
  assert.deepEqual(shape(after),shape(before));
  assert.ok(sideArea(after,0)>sideArea(before,0));
  assert.equal(run.result.pallets.length,1);
  const metrics=run.diagnostics.next.goals.recommended;
  const old=base.diagnostics.next.goals.recommended;
  assert.equal(metrics.height,140);
  assert.equal(metrics.maxLayer,2);
  equal(metrics.floorCoveragePct,old.floorCoveragePct);
  equal(metrics.meanHeight,old.meanHeight);
  equal(metrics.worstOffset,0);
  for(const [z,y] of [[0,70],[70,70],[0,150],[50,150],[0,215],[70,215],[0,275],[70,275]]){
    const band=after.filter(b=>b.z<=z&&b.z+b.h>z&&b.y<y&&y<b.y+b.l).sort((a,b)=>a.x-b.x);
    assert.ok(band.length>=2);
    for(let i=1;i<band.length;i++)equal(band[i-1].x+band[i-1].w,band[i].x);
  }
  const top=after.filter(b=>b.rowId==='a'&&b.z>0);
  assert.equal(new Set(top.map(b=>b.x)).size,2);
  assert.equal(new Set(top.map(b=>b.y)).size,2);
});

import {slideForContact} from '../src/packing/next/contact-slides.mjs';
import {balanceBasis,moments} from '../src/packing/p04/stability.mjs';
import {PMC} from '../src/pmc-engine.mjs';

for(const mirrored of [false,true])test('a supported branch and a floor stack close separate seams, mirror='+mirrored,()=>{
  const box=(id,x,y,z,w,l,h,weight,parent)=>({id,x:mirrored?PMC.width-x-w:x,y,z,w,l,h,weight,
    supportIds:parent?[parent]:[],stackable:true,palletIndex:0});
  const boxes=[
    box('floor',10,10,0,200,160,55,300),
    box('branch',10,10,55,185,140,70,400,'floor'),
    box('top',10,10,125,70,70,20,45,'branch'),
    box('back',10,170,0,110,130,145,100),
    box('side',120,185,0,90,100,85,40),
    box('cap',120,185,85,60,60,30,15,'side'),
  ];
  const original=structuredClone(boxes),basis=balanceBasis({});
  const packed=slideForContact(boxes,0,mirrored,basis);
  assert.deepEqual(boxes,original);
  assert.deepEqual(shape(packed),shape(boxes));
  assert.deepEqual(mechanics({placements:packed}).violations,[]);
  assert.ok(sideArea(packed,0)>sideArea(boxes,0));
  assert.ok(moments(packed,0,basis).offset<=moments(boxes,0,basis).offset+1e-6);
  const [floor,branch,,back,side]=packed;
  equal(floor.y+floor.l,side.y);
  equal(branch.y+branch.l,back.y);
});

test('compact permits extra target distance for a 14 cm seam, without bypassing configured limits',()=>{
 const box=(id,y,l,z,h,weight,parent)=>({id,palletIndex:0,x:46.92,y,z,w:150,l,h,weight,
  supportIds:parent?[parent]:[],stackable:true});
 const boxes=[box('base',8.5,195,0,55,180),box('rear',203.5,105.5,0,130,450),
   box('load',8.5,181,55,75,100,'base'),box('cap',8.5,44,130,22,6,'load')];
 const basis=balanceBasis({});
 const tight=slideForContact(boxes,0,false,basis,'compact');
 assert.equal(slideForContact(boxes,0,false,basis,'balance'),null);
 equal(tight[2].y+181,203.5);
 equal(tight[3].y,22.5);
 assert.deepEqual(shape(tight),shape(boxes));
 assert.ok(sideArea(tight,0)>sideArea(boxes,0));
 assert.ok(moments(tight,0,basis).offset>moments(boxes,0,basis).offset);
 const tare={tare:85,tareX:121.92,tareY:158.75,tareZ:2};
 const maxY=moments(boxes,0,balanceBasis({pmcBalance:tare})).center.y+.2;
 assert.equal(slideForContact(boxes,0,false,balanceBasis({pmcBalance:{...tare,maxY}}),'compact'),null);
 assert.equal(boxes[2].y,8.5);
});
