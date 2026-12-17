import test from 'node:test';
import assert from 'node:assert/strict';
import {PMC} from '../src/pmc-engine.mjs';
import {TC_MCZ_RECORDED} from '../src/profiles/profile-registry.mjs';
import {demo,demoOptions} from './hub-fixtures/examples.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {inspectPlan} from '../src/packing/next/inspect.mjs';
import {studyAircraft,positions} from '../src/packing/next/aircraft.mjs';
import {evaluateAircraftPmc} from '../src/p03/aircraft-gateway.mjs';
import {placementHash} from '../src/p03/candidate-gateway.mjs';
const {rows,config}=demo('ucak'),plan=solveStudy(rows,config).result;
const demoInputs=demoOptions('ucak',plan).aircraft;
const manifest=m=>new Map([0,1].map(i=>[i,{...m}]));
const run=(options={})=>studyAircraft(plan,{...demoInputs,...options});
const eq=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' != '+b);

test('P15 pinned position catalog is complete, all 22 limits checked, rear contour is never inferred',()=>{
  assert.equal(positions.length,22);
  assert.equal(new Set(positions.map(p=>p.id)).size,22);
  assert.deepEqual(positions.map(p=>[p.id,p.cap]),TC_MCZ_RECORDED.positions.map(p=>[p.id,p.grossLimitKg.value]));
  assert.equal(positions.filter(p=>p.sbs).length,18);
  const output=run();
  assert.deepEqual(output.unavailableContours,['PP','RR','SS','TT']);
  for(const item of output.matrix) {
    assert.equal(item.checks.length,22);
    for(const id of output.unavailableContours)
      assert(item.checks.find(p=>p.position===id).reasons.includes('CONTOUR_UNKNOWN'));
  }
  const rear=run({locked:positions.filter(p=>p.sbs).map(p=>p.id)});
  assert.equal(rear.proposals.length,0);assert.equal(rear.waiting.length,2);
  assert.equal(rear.operationalStatus,'UNKNOWN');
});
test('P15 only the allowed synthetic PMC rotates by 180 degrees. P03 checks exact slot and source coordinates',()=>{
  const before=structuredClone(plan);
  const result=run({includeViews:true});
  assert.equal(result.status,'SIMULATION');assert.equal(result.operationalApproved,false);
  assert.equal(result.physicalRotationPermission,'UNKNOWN');
  assert.equal(result.aircraftGeometry,'UNKNOWN');
  assert.equal(result.dynamicPath,'UNKNOWN');
  assert.equal(result.balance.totalGrossKg,3200);assert.equal(result.balance.side,0);
  assert.deepEqual(result.assignments.map(p=>p.rotation).sort((a,b)=>a-b),[0,180]);
  assert.equal(new Set(result.assignments.map(p=>p.position)).size,2);
  for(const p of result.assignments){
    assert.equal(p.geometry,'PASS');assert(p.marginMm>=-1e-6);
    const base=plan.placements.find(b=>b.palletIndex===p.index);
    const b=p.view.placements[0];
    assert.equal(b.id,base.id);
    const localY=base.y-p.index*PMC.length;
    eq(b.x,p.rotation?PMC.width-base.x-base.w:base.x);
    eq(b.y,p.rotation?PMC.length-localY-base.l:localY);
    for(const k of ['w','l','h','z'])eq(b[k],base[k]);
    assert.equal(p.view.mirrored,p.position.endsWith('L'));
    const slot=positions.find(s=>s.id===p.position).slot;
    const proof=evaluateAircraftPmc({pmc:{index:p.index,source:{rows,configuration:config,result:plan}}},
      slot,{rotation:p.rotation,rotationPermission:'allowed'});
    assert.equal(proof.permitted,true);
    assert.equal(p.transformedHash,placementHash(proof.assignment.placements));
    assert.equal(p.sourceHash,proof.assignment.sourcePlacementHash);
  }
  assert.deepEqual(plan,before);
});
test('P15 global and individual PMC permissions remain independent of piece-level yaw and default to unknown',()=>{
  assert.equal(rows[0].allowRotation,false);
  for(const rotationPermission of ['prohibited','unknown']){
    const r=run({rotationPermission});
    assert(r.proposals.every(p=>p.rotation===0&&p.position.endsWith('R')));
    assert.equal(r.assignments.length,0);assert.equal(r.balance.simulated,'OUTSIDE_SCHEMATIC');
  }
  const input=manifest({grossKg:1600});input.get(0).rotationPermission='prohibited';
  const r=run({manifest:input});
  assert.equal(r.assignments.find(p=>p.index===0).rotation,0);
  assert.equal(r.assignments.find(p=>p.index===1).rotation,180);
  const edited=structuredClone(rows);edited[0].weight=1511;
  const changed=solveStudy(edited,config).result;
  assert.deepEqual(demoOptions('ucak',changed),{});
  const review=inspectPlan(changed);
  assert.equal(review.notice,undefined);
  assert(review.aircraft.proposals.every(p=>p.rotation===0&&p.grossKg==null));
  assert.throws(()=>run({rotationPermission:'yes'}));
});
test('P15 declared gross, known lower bounds, component sum, slot caps and incomplete tare',()=>{
  const partial=studyAircraft(plan);
  assert.equal(partial.assignments.length,0);
  assert.equal(partial.balance.totalGrossKg,null);
  assert.equal(partial.balance.lowerBoundKg,3020);
  assert.equal(partial.balance.basis,'KNOWN_MASS_ESTIMATE');
  const inputs=manifest({tareKg:80,epsKg:6,auxiliaryKg:4});
  const summed=run({manifest:inputs});
  assert(summed.assignments.every(p=>p.grossKg===1600&&p.massBasis==='SUM_OF_INPUTS'));
  const unknown=run({manifest:manifest({tareKg:80})});
  assert.equal(unknown.balance.totalGrossKg,null);
  assert.equal(unknown.assignments.length,0);
  for(const grossKg of [2000,2000.001,4321,4321.01]){
    const heavy=run({manifest:manifest({grossKg})});
    for(const m of heavy.matrix)for(const p of m.checks)assert.equal(p.reasons.includes('GROSS_LIMIT'),p.limitKg<grossKg);
    for(const p of heavy.proposals)assert(p.limitKg>=grossKg);
    if(grossKg>4321)assert.equal(heavy.proposals.length,0);
  }
  assert.throws(()=>run({manifest:manifest({grossKg:1509})}));
  assert.throws(()=>run({manifest:manifest({grossKg:1601,tareKg:90,epsKg:0,auxiliaryKg:0})}));
  assert.throws(()=>run({manifest:manifest({epsKg:-1})}));
  assert.throws(()=>run({manifest:new Map([[5,{grossKg:1}]])}));
  const tarePlan=solveStudy(rows,{...config,pmcBalance:{tare:90}}).result;
  assert.throws(()=>studyAircraft(tarePlan,{manifest:manifest({tareKg:60})}));
});
test('P15 existing, locked (including empty) and reserved positions stay unavailable without mutation',()=>{
  const constraints={existing:[{position:'ABL',id:'old',grossKg:250,lock:true}],locked:['ABL','HJL'],reserved:['MPR']};
  const snapshot=structuredClone(constraints);
  const r=run(constraints);
  assert.equal(r.assignments.length,2);
  assert.equal(r.balance.totalGrossKg,3450);
  assert.deepEqual(r.existing,constraints.existing);
  assert(r.proposals.every(p=>!['ABL','HJL','MPR'].includes(p.position)));
  assert.deepEqual(constraints,snapshot);
  assert.equal(run({...constraints,reserved:['ABL']}).reason,'RESERVED_CONFLICT');
  assert.equal(run({existing:[...constraints.existing,{position:'ABL',id:'new',grossKg:1}]}).reason,'EXISTING_CONFLICT');
  assert.equal(run({existing:[{position:'ABL',id:'old',grossKg:2001}]}).reason,'EXISTING_CONFLICT');
  assert.throws(()=>run({locked:['ABC']}));
  assert.throws(()=>run({beam:129}));
});
test('P15 clearance samples can block a route, but cannot establish a dynamic path',()=>{
  const pass={clearWidthCm:PMC.width,clearLengthCm:PMC.length,clearHeightCm:185};
  const paths=new Map(positions.map(p=>[p.id,[pass,{...pass}]]));
  const ok=run({paths});
  assert.equal(ok.dynamicPath,'UNKNOWN');
  assert(ok.assignments.length===2&&ok.assignments.every(p=>p.route==='STATIC_CLEARANCES_ONLY'));
  for(const change of [{blocked:true},{clearWidthCm:243},{clearLengthCm:317},{clearHeightCm:184}]){
    const id=ok.proposals[0].position;
    const r=run({paths:new Map([[id,[pass,{...pass,...change}]]])});
    assert(!r.proposals.some(p=>p.position===id));
    for(const item of r.matrix)assert(item.checks.find(c=>c.position===id).reasons.includes('PATH'));
  }
  assert.throws(()=>run({paths:new Map([['ABL',[{}]]])}));
});
test('P15 combined weight constraints include existing loads and the input W&B envelope remains separate',()=>{
  const ids=positions.map(p=>p.id);
  const envelope={initialKg:1000,initialMomentKgM:10000,minM:9,maxM:11,armsM:new Map(ids.map(id=>[id,10]))};
  const ok=run({combined:[{positions:ids,maxKg:3200}],envelope});
  assert.equal(ok.assignments.length,2);
  assert.equal(ok.combined,'WITHIN_INPUT');assert.equal(ok.balance.envelope,'WITHIN_INPUT');
  eq(ok.balance.cgM,10);
  assert.equal(ok.actualWeightBalance,'UNKNOWN');
  const short=run({existing:[{position:'ABL',id:'old',grossKg:250}],combined:[{positions:ids,maxKg:3449}]});
  assert(short.proposals.length<=1);
  assert(short.balance.lowerBoundKg<=3449);
  assert.equal(run({envelope:{...envelope,minM:2,maxM:4}}).assignments.length,0);
  const absent=run({envelope:{...envelope,armsM:new Map()}});
  assert.equal(absent.balance.envelope,'UNKNOWN');assert.equal(absent.assignments.length,0);
  assert.throws(()=>run({combined:[{positions:['ABR','ABR'],maxKg:3000}]}));
  assert.throws(()=>run({envelope:{...envelope,minM:12}}));
});
test('P15 incomplete, stale, tampered, long or conflicting sources never produce a new assignment',()=>{
  const x=demo('dar-alan'),partial=solveStudy(x.rows,x.config).result;
  assert.equal(studyAircraft(partial).status,'HOLD');
  for(const breakPlan of [
    p=>{p.config.longCargo=true;},p=>{p.placements[0].weight=1;},p=>{p.pallets[0].items[0].weight=1;},
    p=>{p.geometryProfile.hash='bad';},p=>{p.validationOrigin.resultConfiguration.mirrored=true;},
    p=>{p.placements.pop();},p=>{p.config.allowOverhang=true;},p=>{p.placements[0].h=500;}
  ]) {
    const bad=JSON.parse(JSON.stringify(plan));breakPlan(bad);
    const r=studyAircraft(bad,demoInputs);
    assert.equal(r.status,'HOLD');assert.deepEqual(r.assignments,[]);
  }
  assert.throws(()=>solveStudy([],{},{incumbent:plan}));
});
test('P15 deterministic tie breaking, mirrored source and provisional missing mass',()=>{
  const a=run(),b=run();
  assert.deepEqual(a,b);
  const mirrored=solveStudy(rows,{...config,mirrored:true}).result;
  const r=studyAircraft(mirrored,demoInputs);
  assert.equal(r.assignments.length,2);
  assert(r.assignments.every(p=>p.position.endsWith('R')===(p.rotation===180)));
  const blank=solveStudy(rows.map(q=>({...q,weight:null})),config).result;
  const unverified=studyAircraft(blank);
  assert.equal(unverified.balance.totalGrossKg,null);assert.equal(unverified.balance.center,null);
  assert.equal(unverified.assignments.length,0);
});
