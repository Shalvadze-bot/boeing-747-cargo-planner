import test from 'node:test';
import assert from 'node:assert/strict';
import {singleLayerBound} from './hub-fixtures/floor-bound.mjs';
import {bench} from './hub-fixtures/benchmark.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {PMC} from '../src/pmc-engine.mjs';
import {ACTIVE_PROFILE} from '../src/profiles/profile-registry.mjs';

function scenario(sizes,yaw=true,cap=1) {
  return {rows:sizes.map(([length,height],i)=>({id:'q'+i,name:'Q'+i,quantity:1,width:100,length,height,
    stackable:false,orientationMode:'upright',allowRotation:yaw,weight:1})),
    scope:'RESEARCH_SINGLE_LAYER',config:{maxPallets:cap}};
}
const five=[[120,140],[120,140],[120,140],[120,128],[120,128]];

test('P05 two-section single-layer certificate matches four fixed and five rotated placements',()=>{
  for(const yaw of [false,true])for(const mirrored of [false,true]) {
    const s=scenario(five,yaw);
    s.config.mirrored=mirrored;
    const {witness,record:{metrics:m,bound:b,processPeakRssBytes}}=bench(s,solveStudy);
    assert.equal(b.profile,ACTIVE_PROFILE.id);
    assert.equal(b.perPmc,yaw?5:4);
    assert.equal(b.maxPlacedAtCap,m.placed);
    assert.equal(b.minimumPmcs,yaw?1:2);
    assert.equal(m.minimumSupportFraction,1);
    assert.equal(m.staticModelViolations,0);
    assert.ok(m.minimumContourMm>=-1e-5);
    const cm3=s.rows.filter(r=>!witness.unplaced.includes(r.id+':1'))
      .reduce((n,r)=>n+r.width*r.length*r.height,0);
    assert.equal(m.cargoM3,cm3/1e6);
    assert.equal(m.installedEpsM3,0);
    assert.equal(b.operationalApproved,false);
    assert(processPeakRssBytes>0);
  }
});

test('P05 a width cut rejects a five-pack with 239 cm demand and only 200 cm supply',()=>{
  const oversize=scenario([[120,140],[120,140],[123,140],[120,128],[120,128]]);
  const b=singleLayerBound(oversize);
  const r=b.refinement;
  assert.deepEqual([r.refinement,r.demandCm,r.supplyCm],['PAIR_LENGTH_CUT',239,200]);
  assert.equal(b.maxPlacedAtCap,4);
  assert.equal(b.minimumPmcs,2);
  // Both outer boxes can now pair with the wider piece.
  for(const row of oversize.rows.slice(-2))row.height=110;
  assert.equal(singleLayerBound(oversize).maxPlacedAtCap,5);
});

test('P05 a tight bound requires the outer contour and never crosses into another scope',()=>{
  const s=scenario(five.map(([l])=>[l,140]));
  const b=singleLayerBound(s);
  assert.equal(b.refinement.qualifyingCount,0);
  assert.equal(b.maxPlacedAtCap,4);
  assert.equal(b.refinement.minimumPairWidthCm,220);
  assert(Math.abs(b.refinement.outerHeightAtPairCm-128.6384)<1e-5);
  for(const conf of [{allowOverhang:true},{longCargo:true},{maxPallets:0}])
    assert.equal(singleLayerBound({...s,config:conf}),null);
  for(const edits of [{orientationMode:'all'},{quantity:2},{allowRotation:null},{stackable:true},
    {pieceOrientations:{1:'side-width'}},{width:PMC.usableWidth/3},{length:NaN}])
    assert.equal(singleLayerBound({...s,rows:[{...s.rows[0],...edits},...s.rows.slice(1)]}),null);
  assert.equal(singleLayerBound({...s,scope:'3D'}),null);
});
