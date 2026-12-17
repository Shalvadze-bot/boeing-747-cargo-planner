import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {foundationQuality,foundationBetter} from '../src/packing/next/foundation-quality.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {generate} from './hub-fixtures/probe.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';

test('wide foundation reduces raised footprint elevation with equal cargo and PMC count',()=>{
  const {rows,config}=generate(10);
  const a=solveStudy(rows,config,{foundation:false}),b=solveStudy(rows,config);
  assert.equal(b.evaluation.permitted,true);
  assert.equal(b.evaluation.validationReport.operationalApproved,false);
  assert.deepEqual(mechanics(b.result).violations,[]);
  assert.equal(b.result.placements.length,a.result.placements.length);
  assert.equal(b.result.pallets.length,a.result.pallets.length);
  assert.ok(b.diagnostics.next.winner.startsWith('foundation-'));
  assert.ok(floorQuality(b.result).floorCoveragePct>floorQuality(a.result).floorCoveragePct);
  assert.ok(foundationQuality(b.result).footprintElevationM2Cm<foundationQuality(a.result).footprintElevationM2Cm);
  assert.ok(foundationQuality(b.result).maxLayer<=foundationQuality(a.result).maxLayer);
  assert.ok(b.diagnostics.next.foundationCandidates.every(s=>s.work<=9600));
});

test('foundation still prioritises delivered pieces and preserves limits',()=>{
  const {rows,config}=generate(6);
  const a=solveStudy(rows,config,{foundation:false}),b=solveStudy(rows,config);
  assert.ok(b.result.placements.length>a.result.placements.length);
  assert.equal(b.evaluation.permitted,true);
  assert.deepEqual(mechanics(b.result).violations,[]);
  assert.ok(b.result.pallets.length<=a.result.pallets.length);
});

test('explicit work limits and rotation/stack prohibitions are unchanged',()=>{
  const {rows,config}=demo('mor-dik');
  const r=solveStudy(rows.map(x=>({...x,stackable:false})),config,{work:7000});
  assert.ok(r.diagnostics.next.counters.work<=7000);
  assert.ok(r.result.placements.every(b=>b.z===0&&b.h===180));
  assert.deepEqual(r.diagnostics.next.foundationCandidates,[]);
});

test('foundation comparison cannot prioritise visual shape over count or increased height',()=>{
  const original={metrics:{placed:5,pmcs:1,inversions:0,peak:1,top:100,meanOffset:0,worstOffset:0,meanHeight:20}};
  assert.equal(foundationBetter({metrics:{...original.metrics,placed:4}},original),false);
  assert.equal(foundationBetter({metrics:{...original.metrics,pmcs:2}},original),false);
  assert.equal(foundationBetter({metrics:{...original.metrics,top:101}},original),false);
});
