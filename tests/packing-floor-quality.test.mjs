import test from 'node:test';
import assert from 'node:assert/strict';
import {PMC} from '../src/pmc-engine.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';

const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const box=(dx,dy,w,l,z=0,i=0)=>({x:PMC.margin+dx,y:PMC.margin+dy+i*PMC.length,z,w,l,h:10,palletIndex:i});

test('floor coverage excludes stacks and distinguishes equal area split into smaller gaps',()=>{
  const {usableWidth:w,usableLength:l}=PMC;
  const edge=box(0,0,w/4,l);
  const middle=box(3*w/8,0,w/4,l);
  const edgePlan=floorQuality({placements:[edge,{...edge,z:10}]});
  const middlePlan=floorQuality({placements:[middle]});
  close(edgePlan.floorCoveragePct,25);
  close(middlePlan.floorCoveragePct,25);
  close(edgePlan.largestFreeFloorM2,3*w*l/4/10000);
  close(middlePlan.largestFreeFloorM2,3*w*l/8/10000);
});

test('largest free rectangle may span several coordinate cells and deck indices are independent',()=>{
  const {usableWidth:w,usableLength:l}=PMC;
  const result=floorQuality({placements:[box(0,0,w/2,l/2),box(0,l/2,w/4,l/2),
    box(0,0,w,l,0,1)]});
  close(result.floorCoveragePct,68.75);
  close(result.largestFreeFloorM2,w*l/2/10000);
  assert.equal(floorQuality({placements:[],config:{}}),null);
  assert.equal(floorQuality({placements:[box(0,0,5,5)],config:{longCargo:true}}),null);
});

test('large floor metrics stay bounded and do not invent a free rectangle when omitted',()=>{
  const result=floorQuality({placements:Array.from({length:97},(_,i)=>box(i,0,1,1))});
  assert.equal(result.largestFreeFloorM2,null);
  assert.ok(result.floorCoveragePct>0);
});

test('ordinary goals report the independently validated selected floor measurement',()=>{
  const {rows,config}=demo('kutular');
  for(const goal of ['recommended','compact','balance','count']){
    const {result,evaluation,diagnostics}=solveStudy(rows,config,{goal});
    assert.equal(evaluation.permitted,true);
    assert.equal(evaluation.validationReport.operationalApproved,false);
    const m=diagnostics.next.goals[goal];
    const expected=floorQuality(result);
    close(m.floorCoveragePct,expected.floorCoveragePct);
    close(m.largestFreeFloorM2,expected.largestFreeFloorM2);
  }
});
