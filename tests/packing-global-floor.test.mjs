import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
import {generate} from './hub-fixtures/probe.mjs';

// Synthetic partial plan: one oversize piece and two loaded decks.
const rows=[...generate(32).rows,...generate(41).rows.map(p=>({...p,id:'x'+p.id})),
  {id:'big',name:'Oversize',quantity:1,width:450,length:450,height:450,weight:22,
   allowRotation:false,stackable:false,orientationMode:'upright'}];
const identities=boxes=>boxes.map(p=>p.id).sort();
test('global floor finds space for upper cargo even when another piece cannot be placed',()=>{
  const a=solveStudy(rows,{}, {globalFloor:false});
  const b=solveStudy(rows,{});
  assert.equal(b.evaluation.permitted,true);
  assert.equal(b.evaluation.simulationGeometryStatus,'PASS');
  assert.equal(b.evaluation.validationReport.operationalApproved,false);
  assert.deepEqual(mechanics(b.result,{rows}).violations,[]);
  assert.deepEqual(identities(a.result.placements),identities(b.result.placements));
  assert.deepEqual(identities(b.result.unplaced),['big:1']);
  assert.equal(b.result.pallets.length,2);
  assert.ok(b.diagnostics.next.globalFloor.moved>=2);
  assert.ok(b.diagnostics.next.globalFloor.work<=86000);
  assert.ok(floorQuality(b.result).floorCoveragePct>floorQuality(a.result).floorCoveragePct);
  const old=new Map(a.result.placements.map(b=>[b.id,b]));
  assert.ok(b.result.placements.some(b=>b.z===0&&old.get(b.id).z>0));
  for(const key of ['worstOffset','meanOffset','meanHeight','height','inversions'])
    assert.ok(b.diagnostics.next.goals.recommended[key]<=a.diagnostics.next.goals.recommended[key]+1e-6,key);
});
test('explicit work limits and locked plans skip cross-pallet changes',()=>{
  const base=solveStudy(rows,{}, {globalFloor:false}).result;
  const piece=base.placements.find(p=>p.z>0);
  const replay=solveStudy(rows,{}, {incumbent:base,lockedIds:[piece.id]});
  assert.equal(replay.diagnostics.next.globalFloor.work,0);
  assert.deepEqual(replay.result.placements.find(p=>p.id===piece.id),piece);
  const limited=solveStudy(rows,{}, {work:5000});
  assert.equal(limited.diagnostics.next.globalFloor.work,0);
  assert.ok(limited.diagnostics.next.counters.work<=5000);
});
