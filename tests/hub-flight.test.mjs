import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario,sampleNames,lowerExample} from './hub-fixtures/scenarios.mjs';
import {planShipments,replayProposal} from '../src/packing/hub/plan.mjs';
import {compileFlight,fitsLower} from '../src/packing/hub/capacity.mjs';
import {shipmentManifest,verifyShipmentPlan} from '../src/packing/hub/manifest.mjs';
import {PMC} from '../src/pmc-engine.mjs';
const run=s=>planShipments(s.rows,s.config,s.options);
const replay=(s,p)=>replayProposal(s.rows,s.config,s.options,p);
const EPS=1e-8;
test('all demonstration proposals independently replay, accounting for every piece and kg',()=>{
  for(const [key] of sampleNames){
    const s=scenario(key),original=structuredClone(s),r=run(s);
    assert(!r.operationalApproved&&!r.transferAllowed&&!r.applied);
    assert.deepEqual(s,original);
    if(key==='yetersiz')assert.equal(r.plans.length,0);else assert(r.plans.length>0,key);
    for(const p of r.plans){
      const {delivered:x,withheld:y}=p.shipments;
      assert.equal(x.count+y.count,r.totals.count);assert.equal(x.netKg+y.netKg,r.totals.netKg);
      assert(Math.abs(x.volumeM3+y.volumeM3-r.totals.volumeM3)<EPS);
      const checked=replay(s,p);
      assert.equal(checked.ok,true,key);
      if(p.flight){
        assert.equal(checked.assignments.length,p.metrics.pmcs);
        assert(checked.legs.every(x=>x.balance.ok));
        assert.equal(checked.scope.physicalRotationPermission,'UNKNOWN');
        assert(checked.utilization.net<=1+EPS&&checked.utilization.volume<=1+EPS);
      }
    }
  }
});
test('all four goals go through whole-flight validation and can disagree',()=>{
  const s=scenario('kapasite'),r=run(s);
  assert.notEqual(r.goals.count,r.goals.recommended);
  for(const k of ['recommended','compact','balance','count']){
    const p=r.plans.find(x=>x.id===r.goals[k]);
    assert(p&&p.flight.assignments.every(a=>a.geometry==='P03_PASS'));
    assert(p.requiresOffloadApproval);assert.equal(replay(s,p).ok,true);
  }
});
test('repacking can use two positions to solve a rejected single-sided plan',()=>{
  const s=scenario('yeniden'),r=run(s);
  assert.equal(r.diagnostics.reference.pallets,1);
  assert(r.diagnostics.rejected.FLIGHT_BALANCE>0);
  assert.equal(r.plans[0].metrics.pmcs,2);assert.equal(r.complete,true);
  assert.equal(r.plans[0].flight.legs[0].balance.side,0);
  s.config.maxPallets=1;
  assert.equal(run(s).status,'NO_COMPLETE_PLAN');
});
test('flight net, volume, gross and deck caps each block independently and exact equality passes',()=>{
  const s=scenario('tek-awb'),f=s.options.flight;
  f.limits.volumeM3=14.504;
  const r=run(s);assert.equal(r.complete,true);
  assert.deepEqual(r.plans[0].flight.total,{netKg:3020,grossKg:3260,volumeM3:14.504});
  for(const key of ['netKg','volumeM3','grossKg']){
    const n=structuredClone(s);n.options.flight.limits[key]-=.001;
    assert.equal(run(n).complete,false);
  }
  f.decks={main:{grossKg:3259}};assert.equal(run(s).complete,false);
  f.decks.main.grossKg=3260;assert(run(s).complete);
  f.combined=[{positions:['JKL','JKR'],limits:{netKg:3019}}];
  f.available=['JKL','JKR'];assert.equal(run(s).complete,false);
  f.combined[0].limits.netKg=3020;assert(run(s).complete);
});
test('per-ULD tare, helper and EPS are counted once and excluded from cargo volume',()=>{
  const s=scenario('tek-awb'),f=s.options.flight;
  delete f.tareKg;assert.equal(run(s).reason,'EQUIPMENT_MASS_REQUIRED');
  f.useReferenceTare=true;const estimated=run(s);
  assert.equal(estimated.plans[0].flight.assignments[0].equipment.source,'FIELD_ESTIMATE');
  f.tareKg=98;f.auxiliaryKg=3;f.epsKg=2;f.equipment=[{index:1,tareKg:110,auxiliaryKg:0,epsKg:1}];
  const p=run(s).plans[0].flight;
  assert.equal(p.total.netKg,3020);assert.equal(p.total.volumeM3,14.504);
  assert.equal(p.total.grossKg,3020+98+3+2+110+1);
  assert.equal(p.assignments[1].equipment.source,'PER_PALLET');
  s.config.pmcBalance={tare:119};assert.equal(run(s).reason,'CONFLICTING_TARE');
});
test('recorded caps cannot be raised, input constraints, obstacles and rotation bans are respected',()=>{
  const s=scenario('tek-awb'),f=s.options.flight;
  f.available=['JKL','JKR'];
  assert.deepEqual(run(s).plans[0].flight.assignments.map(c=>c.rotation).sort(),[0,180]);
  f.rotation='prohibited';assert(!run(s).complete);
  f.rotation='simulate';
  f.positions=[{id:'JKL',rotation:'prohibited'}];assert(!run(s).complete);
  f.positions=[{id:'JKL',limit:{grossKg:1629}}];assert(!run(s).complete);
  f.positions=[{id:'JKL',limit:{volumeM3:7.25}}];assert(!run(s).complete);
  f.positions=[{id:'JKL',path:{widthCm:250,lengthCm:320,heightCm:184}}];assert(!run(s).complete);
  f.positions[0].path.heightCm=190;assert(run(s).complete);
  f.positions[0].path.blocked=true;assert(!run(s).complete);
  f.positions=[{id:'JKL',limit:{grossKg:99000}}];
  f.available=['PP','RR','SS','TT'];assert(!run(s).complete);
  const m=shipmentManifest(s.rows,s.config);const context=compileFlight(m,f);
  assert.equal(context.slots.get('JKL').limit.grossKg,4321);assert.equal(context.open.length,0);
});
test('existing cargo, locked positions and reserved slots cannot be reused or forgotten in totals',()=>{
  const s=scenario('tek-awb'),f=s.options.flight;
  f.available=['FHL','FHR','JKL','JKR','KMR'];
  f.existing=[{id:'kept',position:'L05',grossKg:170,netKg:50,volumeM3:0.3}];
  f.locked=['L05','FHL'];f.reserved=['KMR'];
  assert(!run(s).complete);
  f.limits={netKg:3070,grossKg:3430,volumeM3:14.804};
  const before=structuredClone(f),r=run(s);
  assert(r.complete);const p=r.plans[0].flight;
  assert.equal(p.total.grossKg,3430);assert.equal(p.total.netKg,3070);
  assert.equal(p.legs[0].decks.lower.grossKg,170);
  assert(p.assignments.every(a=>![...f.locked,...f.reserved].includes(a.position)));
  assert.deepEqual(f,before);
  f.reserved.push('L05');assert.equal(run(s).reason,'EXISTING_CONFLICT');
});
test('both decks are searched together using supplied geometry and one joint AWB',()=>{
  const s=scenario('iki-guverte'),r=run(s),p=r.plans[0];
  assert(r.complete);assert.equal(p.shipments.loaded.length,1);
  assert.equal(p.flight.assignments.filter(a=>a.deck==='lower').length,1);
  assert.equal(p.flight.legs[0].decks.main.grossKg,1440);
  assert.equal(p.flight.legs[0].decks.lower.grossKg,470);
  assert.equal(p.flight.total.netKg,1550);assert.equal(p.flight.total.grossKg,1910);
  assert.equal(p.flight.scope.lower,'SUPPLIED_SIMULATION');
  s.options.flight.positions=[];const none=run(s);
  assert.equal(none.complete,false);assert.equal(none.flightScope.lower,'AWAITING_PROFILE');
  s.options.flight.positions=[lowerExample()];s.options.flight.locked=['L05'];assert(!run(s).complete);
});
test('missing lower insets/path/profile, invalid outlines or incompatible configurations never become defaults',()=>{
  for(const key of ['insetsCm','path','configuration','contourCm','limit']){
    const s=scenario('iki-guverte');delete s.options.flight.positions[0][key];
    assert.equal(run(s).reason,'LOWER_PROFILE_INCOMPLETE',key);
  }
  const s=scenario('iki-guverte'),f=s.options.flight;
  f.positions[0].contourCm[2][0]=20;assert.equal(run(s).reason,'LOWER_CONTOUR');
  f.positions=[lowerExample(),{...lowerExample('L04'),configuration:'TEST-TWO'}];
  assert.equal(run(s).reason,'MUTUALLY_EXCLUSIVE_LAYOUTS');
});
test('lower contour checks the interior of a footprint, local y, four edges and rigid rotation',()=>{
  const p=lowerExample(),deck={index:2,items:[{x:10,y:2*PMC.length+10,z:0,w:80,l:90,h:65}]};
  assert(fitsLower(deck,p,0));p.contourCm=[[0,100],[50,60],[100,100],[PMC.width,100]];
  assert(!fitsLower(deck,p,0));assert(fitsLower(deck,p,180));
  p.insetsCm.back=18;assert(!fitsLower(deck,p,180));
});
test('two-stop flight gives the first unloading point access and checks each remaining leg',()=>{
  const s=scenario('iki-durak'),r=run(s),p=r.plans[0],f=s.options.flight;
  assert(r.complete);
  assert.deepEqual(p.flight.legs.map(l=>l.total.netKg),[2000,1000]);
  assert.deepEqual(p.flight.legs.map(l=>l.balance.side),[0,0]);
  assert.deepEqual(p.flight.assignments.filter(a=>a.firstStop===0).map(a=>a.position).sort(),['FHL','FHR']);
  const swapped=structuredClone(p);
  for(const a of swapped.flight.assignments)a.position=a.position.replace(/^FH/,'TEMP').replace(/^KM/,'FH').replace(/^TEMP/,'KM');
  assert(!replay(s,swapped).ok);
  f.positions=[];s.options.maxSubsets=0;assert(!run(s).complete);
  s.options.stops=['IST','IST'];assert.equal(run(s).reason,'DUPLICATE_STOP');
  s.options.stops=['IST'];assert.equal(run(s).reason,'DESTINATION_NOT_ON_ROUTE');
});
test('unloading a support before the piece it carries is rejected',()=>{
  const s=scenario('karma');
  s.rows.forEach(x=>{x.stackable=true;x.width=190;x.length=230;x.height=50;});
  const p=run(s).plans[0].plan;
  const lower=p.placements.find(x=>x.z===0);
  const early=s.rows.find(r=>r.id===lower.rowId).destination;
  const late=s.rows.find(r=>r.id!==lower.rowId).destination;
  const m=shipmentManifest(s.rows,s.config,{stops:[early,late]});
  assert.throws(()=>verifyShipmentPlan(m,p,[],s.options),/BLOCKED_SUPPORT/);
  const r=run({...s,options:{...s.options,stops:[early,late]}});
  assert(r.complete);assert.notEqual(r.plans[0].plan.placements.find(x=>x.z===0).id,lower.id);
});
test('input moment envelope must be complete and within limits on the final and subsequent legs',()=>{
  const s=scenario('iki-durak'),f=s.options.flight;
  s.options.maxSubsets=0;
  f.envelope={initialKg:100,initialMomentKgM:0,minM:-1,maxM:1,armsM:{FHL:-5,FHR:-5,KML:5,KMR:5}};
  const failed=run(s);assert(!failed.complete);assert(failed.diagnostics.rejected.LATER_LEG_BALANCE>0);
  f.envelope.maxM=5;assert(run(s).complete);
  delete f.envelope.armsM.FHR;assert(!run(s).complete);
});
test('replay rejects changed load, target, rotation, flight limit, moment, claim mass and forged data',()=>{
  const s=scenario('tek-awb'),p=run(s).plans[0];
  for(const edit of [
    p=>p.plan.placements[0].x=-2,p=>p.flight.assignments[0].grossKg++,
    p=>p.flight.assignments[0].rotation=45,p=>p.flight.assignments[0].targetHash='fake',
    p=>p.flight.legs[0].balance.center=0,p=>p.shipments.delivered.netKg++,
    p=>p.flight.total.netKg++,p=>p.flight.utilization.volume=.01,p=>p.flight.assignments[0].equipment.epsKg++,
    p=>p.metrics.top++,p=>p.flight.operationalApproved=true,p=>p.simulationOnly=false,p=>p.shipments.held=['AWB-A'],
    p=>p.plan.pallets[0].items[0]={...p.plan.pallets[0].items[0],z:99},p=>p.flight.assignments=[null],
  ]){
    const q=structuredClone(p);edit(q);
    assert.equal(replay(s,q).ok,false);
  }
  const changed=structuredClone(s);
  changed.options.flight.limits.netKg=3019;
  assert(!replay(changed,p).ok);
  s.options.flight.locked=[p.flight.assignments[0].position];
  assert(!replay(s,p).ok);
});
test('unknown model, malformed controls and missing weight do not silently enter flight search',()=>{
  for(const [bad,reason] of [[{model:'other'},'MODEL_PROFILE_REQUIRED'],[{rotation:'yes'},'ROTATION_RULE'],
    [{limits:{netKg:3000}},'FLIGHT_LIMITS_REQUIRED'],[{available:['XYZ']},'UNKNOWN_POSITION'],
    [{locked:['JKR','JKR']},'UNKNOWN_LOCK'],[{positions:[{id:'MISSING'}]},'UNKNOWN_OR_DUPLICATE_POSITION']]){
    const s=scenario('tek-awb');Object.assign(s.options.flight,bad);assert.equal(run(s).reason,reason);
  }
});
