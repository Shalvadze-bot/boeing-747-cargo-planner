import assert from 'node:assert/strict';
import test from 'node:test';
import { runPacking } from '../src/pmc-engine.mjs';
import { runLongCargo } from '../src/pmc-long-cargo.mjs';
import { improvesPlan, validatePmcCandidate } from '../src/pmc-candidate-validation.mjs';
import { syntheticRows, syntheticConfig } from '../scripts/packing-fixture.mjs';
test('standard result remains deterministic; a gated strategy improves synthetic shipment', () => {
  const baseline = runPacking(syntheticRows,syntheticConfig);
  assert.deepEqual(baseline, runPacking(syntheticRows,syntheticConfig));
  const v1 = validatePmcCandidate(syntheticRows,syntheticConfig,baseline);
  const v2 = validatePmcCandidate(syntheticRows,syntheticConfig,runPacking(syntheticRows,syntheticConfig,'narrow_first'));
  assert.equal(v1.valid,true);
  assert.equal(v2.valid,true);
  assert.deepEqual([v1.stats.placed,v2.stats.placed,v1.stats.pmcs,v2.stats.pmcs],[8,9,2,2]);
  assert.ok(improvesPlan(v2,v1));
  assert.ok(!improvesPlan(v1,v1));
});

test('invalid coordinates, wrong orientation, and missing identities are rejected', () => {
  const create = () => structuredClone(runPacking(syntheticRows,syntheticConfig,'narrow_first'));
  const corrupt = [
    r => {r.placements[0].x=-30;},
    r => {r.placements[0].orientationFace='side-width';},
    r => {r.placements[0].z=10;},
    r => {const a=r.placements[0], b=r.placements.find((p,i)=>i>0&&p.palletIndex===a.palletIndex);
      for(const k of ['x','y','z'])b[k]=a[k];},
    r => {r.unplaced.pop();},
  ];
  for(const alter of corrupt) {
    const plan=create();
    alter(plan);
    assert.equal(validatePmcCandidate(syntheticRows,syntheticConfig,plan).valid,false);
  }
});

test('known max gross is enforced and long cargo manual anchors stay fixed', () => {
  const limits = {...syntheticConfig,pmcBalance:{maxGross:100}};
  assert.equal(validatePmcCandidate(syntheticRows,limits,runPacking(syntheticRows,syntheticConfig)).valid,false);
  const pieces=[{...syntheticRows[0],id:'anchor',quantity:1,width:70,length:120,height:90}];
  const long={...syntheticConfig,longCargo:true,manualXAnchors:{'anchor:1':{x:25,y:30,w:70,l:120,h:90,rotated:false}}};
  const candidate=runLongCargo(pieces,long,'small_first');
  assert.equal(validatePmcCandidate(pieces,long,candidate).valid,true);
  candidate.placements[0].x+=10;
  assert.equal(validatePmcCandidate(pieces,long,candidate).valid,false);
});
