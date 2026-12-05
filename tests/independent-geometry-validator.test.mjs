import assert from 'node:assert/strict';
import test from 'node:test';
import { validateGeometryPlan, researchCandidateEligible } from '../src/geometry/validate-plan.mjs';
import { minimumRoofHeight } from '../src/geometry/pmc-geometry.mjs';
import { TC_MCZ_CONDITIONAL, TC_MCZ_RECORDED, profileRef } from '../src/profiles/aircraft-profiles.mjs';
import { DEFAULT_CONFIG, runPacking } from '../src/pmc-engine.mjs';
import { runLongCargo } from '../src/pmc-long-cargo.mjs';
import { preparePmcTransfer } from '../src/pmc-aircraft.mjs';
import { reviewPmcResult } from '../src/pmc-ai-validation.mjs';
import { expandPmcSnapshot, makePmcSnapshot } from '../src/plan-history.mjs';

const ref=profileRef(TC_MCZ_CONDITIONAL);
const config={...DEFAULT_CONFIG,geometryProfile:ref};
const row=(id='a',changes={})=>({id,length:100,width:50,height:100,quantity:1,weight:50,
  orientationMode:'upright',allowRotation:false,stackable:false,...changes});
const box=(source,changes={})=>({id:source.id+':1',rowId:source.id,palletIndex:0,
  x:8.5,y:8.5,z:0,w:source.width,l:source.length,h:source.height,orientationFace:'upright',...changes});
function result(placements, unplaced=[], cfg=config) {
  return {config:cfg,geometryProfile:cfg.geometryProfile,placements,unplaced,
    pallets:[...new Set(placements.map(box=>box.palletIndex))].map(index=>({index,items:placements.filter(box=>box.palletIndex===index)})),
    summary:{requestedCount:999,placedCount:999,palletCount:999},operationalApproved:true};
}
const review=(rows,placements,{cfg=config,unplaced=[],...options}={})=>
  validateGeometryPlan({rows,config:cfg,result:result(placements,unplaced,cfg),fresh:true,...options});
const status=(r,key)=>r.checks[key].status;
const issue=(r,key,code)=>r.checks[key].issues.some(issue=>issue.code===code);

test('valid single layer is conditional and recomputes counts rather than trusting approval flags',()=>{
  const a=row();
  const r=review([a],[box(a)]);
  for(const key of ['input','accounting','completeness','physicalPmc','footprint','researchContour','collision','support','freshness']) assert.equal(status(r,key),'PASS',key);
  for(const key of ['actualContour','mechanical','operational','positionWeight']) assert.equal(status(r,key),'UNKNOWN',key);
  assert.deepEqual(r.counts,{requested:1,placed:1,unplaced:0,held:0,missing:0,physicalPmcs:1});
  assert.equal(r.operationalApproved,false);
  assert.equal(r.verdict,'UNKNOWN');
});
test('exact 85 mm on four sides passes and 0.1 mm or 1 mm on each side fails',()=>{
  const a=row('a',{width:226.84,length:300.5,height:50});
  assert.equal(status(review([a],[box(a)]),'footprint'),'PASS');
  for (const delta of [.01,.1]) for (const [coordinate,sign] of [['x',1],['x',-1],['y',1],['y',-1]]) {
    const corrected=box(a,{[coordinate]:8.5+delta*sign});
    const r=review([a],[corrected]);
    assert.equal(status(r,'footprint'),'FAIL');
    assert.equal(r.verdict,'FAIL');
  }
});
test('upper-layer intrusion and standard adjacent overhang are independent violations',()=>{
  const a=row('a',{width:50,height:50,stackable:true});
  const b=row('b',{width:50,height:30});
  assert.equal(status(review([a,b],[box(a),box(b,{x:8.49,z:50})]),'footprint'),'FAIL');
  const r=review([a],[box(a,{y:230})]);
  assert.equal(status(r,'adjacency'),'FAIL');
  assert.equal(status(r,'operational'),'UNKNOWN');
  assert.equal(r.verdict,'FAIL');
});
test('exact package contact is permitted and positive overlap is recomputed',()=>{
  const a=row(), b=row('b');
  assert.equal(status(review([a,b],[box(a),box(b,{x:58.5})]),'collision'),'PASS');
  assert.equal(status(review([a,b],[box(a),box(b,{x:58.49})]),'collision'),'FAIL');
});
test('exact step-wall and roof contact passes, an occupied lower interval fails',()=>{
  const a=row('a',{width:95.34,height:243.8});
  const exact=review([a],[box(a)]);
  assert.equal(status(exact,'researchContour'),'PASS');
  assert.equal(exact.placements[0].roofMarginMm,0);
  const r=review([a],[box(a,{x:8.51})]);
  assert.equal(status(r,'researchContour'),'FAIL');
  assert.equal(r.placements[0].roofMarginMm,-138);
});
test('stepped interval crossing uses every occupied band, including interior local minima',()=>{
  const a=row('a',{width:200,height:180});
  assert.equal(status(review([a],[box(a)]),'researchContour'),'FAIL');
  const roof={type:'step',segments:[[0,250,2000],[250,700,1450],[700,1000,2000]]};
  assert.equal(minimumRoofHeight(roof,{x:100,y:85,w:800,l:30},1000),1450);
});
test('SBS position owns mirror mapping and prevents applying a second mirror',()=>{
  const a=row('a',{height:230});
  const x=183.5;
  for(const mirrored of [true,false]) {
    const cfg={...config,mirrored};
    assert.equal(status(review([a],[box(a,{x})],{cfg,positionAssignments:{0:{positionId:'ABL'}}}),'researchContour'),'PASS');
    assert.equal(status(review([a],[box(a,{x})],{cfg,positionAssignments:{0:{positionId:'ABR'}}}),'researchContour'),'FAIL');
  }
});
test('duplicate input, duplicate placements and phantom items are detected independently',()=>{
  const a=row(), ghost=row('x');
  const r=review([a,a],[box(a),box(a),box(ghost)]);
  assert.ok(issue(r,'input','DUPLICATE_INPUT_ID'));
  assert.ok(issue(r,'accounting','DUPLICATE'));
  assert.ok(issue(r,'accounting','PHANTOM'));
});
test('missing, unplaced and held pieces are distinct and incomplete plans cannot pass',()=>{
  const rows=[row(),row('b'),row('c',{orientationMode:undefined}),row('d')];
  const r=review(rows,[box(rows[0])],{unplaced:[{id:'b:1'},{id:'c:1',disposition:'HELD'}]});
  assert.deepEqual(r.counts,{requested:4,placed:1,unplaced:1,held:1,missing:1,physicalPmcs:1});
  assert.ok(issue(r,'accounting','MISSING'));
  assert.equal(status(r,'completeness'),'FAIL');
  assert.equal(researchCandidateEligible(r),false);
  assert.equal(status(review(rows.slice(2,3),[],{unplaced:[{id:'c:1',disposition:'HELD'}]}),'completeness'),'UNKNOWN');
});
test('unknown permission never grants yaw, tilt or stacking',()=>{
  const a=row('a',{orientationMode:undefined,allowRotation:undefined});
  const r=review([a],[box(a,{w:100,l:50})]);
  assert.equal(status(r,'orientation'),'UNKNOWN');
  assert.equal(researchCandidateEligible(r),false);
  const b=row();
  assert.equal(status(review([b],[box(b,{w:100,l:50})]),'orientation'),'FAIL');
  assert.equal(status(review([b],[box(b,{orientationFace:'side-width',w:100,h:50})]),'orientation'),'FAIL');
});
test('floating packages and completely off-PMC long packages fail support',()=>{
  const a=row();
  assert.equal(status(review([a],[box(a,{z:1})]),'support'),'FAIL');
  assert.equal(status(review([a],[box(a,{x:300})],{cfg:{...config,longCargo:true}}),'support'),'FAIL');
});
test('multiple coplanar packages support an upper piece without trusting cached claims',()=>{
  const a=row('a',{height:50,stackable:true}),b=row('b',{height:50,stackable:true});
  const c=row('c',{width:100,height:30});
  const r=review([a,b,c],[box(a),box(b,{x:58.5}),box(c,{z:50,supportIds:['phantom']})]);
  assert.equal(status(r,'support'),'PASS');
  assert.deepEqual(r.placements[2].support.supportIds,['a:1','b:1']);
  assert.equal(r.placements[2].support.bearingCapacity,'UNKNOWN');
});
test('support gaps are not filled by double-counting overlapping support rectangles',()=>{
  const a=row('a',{height:50,stackable:true}),b=row('b',{height:50,stackable:true});
  const c=row('c',{width:100,height:30});
  const r=review([a,b,c],[box(a),box(b,{x:50}),box(c,{z:50})]);
  assert.equal(status(r,'collision'),'FAIL');
  assert.equal(status(r,'support'),'FAIL');
  assert.equal(r.placements[2].support.coveredAreaMm2,915000);
  const gap=review([a,b,c],[box(a),box(b,{x:58.51}),box(c,{z:50})]);
  assert.equal(status(gap,'collision'),'PASS');
  assert.equal(status(gap,'support'),'FAIL');
  const uncertain=review([a,{...b,stackable:undefined},c],[box(a),box(b,{x:58.5}),box(c,{z:50})]);
  assert.equal(status(uncertain,'support'),'UNKNOWN');
});
test('source-recorded profile does not infer vertical datum, longitudinal contour or RR height',()=>{
  const a=row();
  const cfg={...config,geometryProfile:profileRef(TC_MCZ_RECORDED)};
  const r=review([a],[box(a)],{cfg,positionAssignments:{0:{positionId:'RR'}}});
  assert.equal(status(r,'researchContour'),'UNKNOWN');
  assert.equal(status(r,'actualContour'),'UNKNOWN');
  assert.ok(issue(r,'actualContour','RR_HEIGHT_CONFLICT'));
  assert.equal(TC_MCZ_RECORDED.frame.cargoSupportOffsetMm.value,null);
  assert.equal(TC_MCZ_RECORDED.contours.SBS.longitudinalApplicability.value,null);
});
test('special long mode remains conditional and cannot use the aircraft transfer',()=>{
  const a=row('long',{length:400,height:100});
  const cfg={...config,longCargo:true};
  const long=runLongCargo([a],cfg);
  const r=validateGeometryPlan({rows:[a],config:cfg,result:long,fresh:true});
  assert.equal(long.placements.length,1);
  assert.equal(status(r,'adjacency'),'UNKNOWN');
  assert.equal(status(r,'researchContour'),'UNKNOWN');
  assert.equal(status(r,'longScenario'),'UNKNOWN');
  assert.equal(r.operationalApproved,false);
  assert.throws(()=>preparePmcTransfer(long),/doğrulanmadı/);
});
test('gross weight includes tare and auxiliary materials; known lower limits still fail',()=>{
  const a=row('a',{weight:1900});
  const pass={positionId:'ABL',tareKg:75,auxiliaryKg:25};
  assert.equal(status(review([a],[box(a)],{positionAssignments:{0:pass}}),'positionWeight'),'PASS');
  assert.equal(status(review([a],[box(a)],{positionAssignments:{0:{...pass,tareKg:76}}}),'positionWeight'),'FAIL');
  assert.equal(status(review([a],[box(a)],{positionAssignments:{0:{...pass,tareKg:null}}}),'positionWeight'),'UNKNOWN');
  assert.equal(status(review([{...a,weight:2001}],[box(a)],{positionAssignments:{0:{positionId:'ABL'}}}),'positionWeight'),'FAIL');
});
test('profile revision and stale results block candidate application without fallback',()=>{
  const a=row();
  const bad={...config,geometryProfile:{id:ref.id,revision:42}};
  const wrong=review([a],[box(a)],{cfg:bad});
  assert.equal(status(wrong,'profile'),'FAIL');
  assert.equal(wrong.profile,null);
  const stale=review([a],[box(a)],{fresh:false});
  assert.equal(status(stale,'freshness'),'FAIL');
  assert.equal(researchCandidateEligible(stale),false);
  const unknown={...config,geometryProfile:null};
  assert.ok(runPacking([a],unknown).errors.length);
});
test('empty plans are not complete or approved',()=>{
  const r=review([],[]);
  assert.equal(status(r,'completeness'),'UNKNOWN');
  assert.equal(status(r,'collision'),'UNKNOWN');
  assert.equal(r.operationalApproved,false);
  assert.equal(researchCandidateEligible(r),false);
});
test('saved legacy plan round-trips with identical cm coordinates and no implicit profile rewrite',()=>{
  const rows=[row()];
  const legacy=runPacking(rows,DEFAULT_CONFIG);
  const snap=makePmcSnapshot({...legacy,geometryReview:{old:true}},rows,DEFAULT_CONFIG);
  const loaded=expandPmcSnapshot(JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(loaded,legacy);
  const r=reviewPmcResult(rows,DEFAULT_CONFIG,loaded);
  assert.equal(r.valid,true);
  assert.equal(r.geometryReview.profile.id,'legacy-zx11');
  assert.equal(r.geometryReview.operationalApproved,false);
});
test('deliberately corrupted dimensions, pallet index and revision cannot pass review',()=>{
  const a=row();
  const packed=runPacking([a],config);
  const corrupted=structuredClone(packed);
  corrupted.placements[0].h*=.5;
  assert.equal(status(reviewPmcResult([a],config,corrupted).geometryReview,'orientation'),'FAIL');
  const displaced=structuredClone(packed);
  displaced.placements[0].palletIndex=5;
  assert.equal(status(reviewPmcResult([a],config,displaced).geometryReview,'physicalPmc'),'FAIL');
  const relabelled={...packed,geometryProfile:{...ref,revision:3}};
  assert.equal(status(reviewPmcResult([a],config,relabelled).geometryReview,'profile'),'FAIL');
  assert.throws(()=>preparePmcTransfer(packed),/doğrulanmadı/);
});
test('100 × 100 × 250 cm long cargo visualization cannot claim contour clearance',()=>{
  const a=row('tall',{width:100,height:250});
  const conditional={...config,longCargo:true};
  const recorded={...conditional,geometryProfile:profileRef(TC_MCZ_RECORDED)};
  assert.equal(runLongCargo([a],conditional).summary.placedCount,0);
  assert.equal(status(review([a],[box(a)],{cfg:conditional}),'researchContour'),'FAIL');
  const preview=runLongCargo([a],recorded);
  assert.equal(preview.summary.placedCount,1);
  const r=validateGeometryPlan({rows:[a],config:recorded,result:preview,fresh:true});
  assert.equal(status(r,'researchContour'),'UNKNOWN');
  assert.equal(status(r,'actualContour'),'UNKNOWN');
  assert.equal(preview.placements[0].flightApproved,false);
  assert.equal(r.operationalApproved,false);
});

test('historical transfer rejects a conflicting secondary geometry list even without source input',()=>{
  const placed=runPacking([row()],DEFAULT_CONFIG);
  assert.doesNotThrow(()=>preparePmcTransfer(placed));
  const corrupt=structuredClone(placed);
  corrupt.pallets[0].items=[{...placed.placements[0],x:999}];
  assert.throws(()=>preparePmcTransfer(corrupt),/ana yerleşim kaydı/);
});
