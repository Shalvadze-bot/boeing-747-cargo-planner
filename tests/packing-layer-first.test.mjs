import test from 'node:test';
import assert from 'node:assert/strict';
import {SAMPLE_CARGO,DEFAULT_CONFIG,supportCoverage} from '../src/pmc-engine.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';

const sample=()=>SAMPLE_CARGO.map(r=>({...r,orientationMode:'all'}));
function checkLayers(run){
  const {result:r,evaluation:e}=run;
  assert.equal(e.simulationGeometryStatus,'PASS');
  assert.equal(e.validationReport.operationalApproved,false);
  assert.deepEqual(mechanics(r).violations,[]);
  assert.equal(r.pallets.length,1);
  assert.equal(r.unplaced.length,0);
  assert.equal(new Set(r.placements.map(p=>p.id)).size,20);
  const floor=r.placements.filter(p=>p.z===0);
  const upper=r.placements.filter(p=>p.z>0);
  assert.equal(floor.length,10);
  assert.equal(upper.length,10);
  assert.equal(floor.filter(p=>p.rowId==='c'&&!p.stackable).length,2);
  assert.equal(upper.filter(p=>p.rowId==='b').length,6);
  for(const p of upper){
    const supports=floor.filter(b=>b.stackable&&b.h===p.z);
    assert.ok(p.supportIds.length&&p.supportIds.every(id=>supports.some(b=>b.id===id)));
    assert.equal(supportCoverage(p,supports).fullySupported,true);
  }
  assert.equal(Math.max(...r.placements.map(b=>b.z+b.h)),140);
}

test('standard placement worker chooses two supported layers with non-bearing broad boxes',async()=>{
  const rows=sample(),config=DEFAULT_CONFIG;
  const old=solveStudy(rows,config,{layerFirst:false}).diagnostics.next.goals.recommended;
  assert.equal(old.maxLayer,5);
  assert.equal(old.height,240);
  let response;
  const before=globalThis.self;
  try{
    globalThis.self={postMessage:v=>{response=v;}};
    await import('../src/pmc-worker.mjs');
    self.onmessage({data:{rows,config,engine:'p04'}});
  }finally{
    if(before===undefined)delete globalThis.self;
    else globalThis.self=before;
  }
  checkLayers(response);
  const now=response.overview.goals.recommended;
  assert.equal(response.overview.layers,2);
  assert.equal(now.inversions,0);
  assert.ok(now.floorCoveragePct>old.floorCoveragePct);
  assert.ok(now.meanHeight<old.meanHeight);
  assert.ok(now.worstOffset<0.01);
});

test('the opposite contour and a reordered manifest preserve the layer result',()=>{
  const run=solveStudy(sample().reverse(),{...DEFAULT_CONFIG,mirrored:true,maxPallets:1});
  checkLayers(run);
});

test('layer candidates respect individual face restrictions and work limits',()=>{
  const rows=sample();
  rows[2].pieceOrientations={1:'upright'};
  const work=320000;
  const checked=[];
  const run=solveStudy(rows,DEFAULT_CONFIG,{work,onVerified:c=>checked.push(c)});
  assert.ok(run.diagnostics.next.counters.work<=work);
  assert.ok(checked.some(c=>c.id.startsWith('foundation-v68-')));
  for(const {result} of checked){
    const fixed=result.placements.find(b=>b.id==='c:1');
    if(fixed)assert.equal(fixed.h,180);
    assert.ok(result.placements.every(b=>b.supportIds.every(id=>!id.startsWith('c:'))));
  }
});
