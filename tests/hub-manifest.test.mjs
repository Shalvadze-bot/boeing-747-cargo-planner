import test from 'node:test';
import assert from 'node:assert/strict';
import {shipmentManifest,verifyShipmentPlan,waybillId} from '../src/packing/hub/manifest.mjs';
import {removalChoices} from '../src/packing/hub/options.mjs';
import {planShipments,replayProposal} from '../src/packing/hub/plan.mjs';
import {scenario} from './hub-fixtures/scenarios.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';

const run=s=>planShipments(s.rows,s.config,s.options);
const replay=(s,p)=>replayProposal(s.rows,s.config,s.options,p);
test('AWB identities retain zeros and normalise only known formats',()=>{
  assert.equal(waybillId(' 012-00000012 '),'01200000012');
  assert.notEqual(waybillId('A-B'),waybillId('AB'));
  for(const v of [null,'',0,12,'---','A B','x\n1','a'.repeat(65)])
    assert.throws(()=>waybillId(v),/AWB_REQUIRED/);
});
test('row and group validation rejects inconsistent manifests without changing the input',()=>{
  for(const [mutate,code] of [
    [r=>delete r[0].awb,'AWB_REQUIRED'],[r=>delete r[0].destination,'DESTINATION_REQUIRED'],
    [r=>r[0].destination='Q','DESTINATION_REQUIRED'],[r=>r[0].awb=r[1].awb,'AWB_DESTINATION_CONFLICT'],
    [r=>r[0].awbPieces=2,'AWB_COUNT_MISMATCH'],[r=>r[0].quantity=0,'INVALID_MANIFEST'],
    [r=>r[0].id=r[1].id,'INVALID_MANIFEST'],[r=>r[0].maxStackLoadKg=-1,'STACK_LIMIT'],
    [r=>r[0].cargoType='special','SPECIAL_REVIEW'],[r=>r[0].weight=false,'INVALID_NUMBER'],
    [r=>delete r[0].id,'ROW_ID'],[r=>r[0].stackable='on','INVALID_MANIFEST'],
  ]){
    const s=scenario('destinasyon');mutate(s.rows);
    const saved=structuredClone(s);const r=run(s);
    assert.equal(r.status,'NEEDS_INPUT');assert.equal(r.reason,code);
    assert.deepEqual(s,saved);assert.equal(r.selected,null);
  }
  const s=scenario('iki-guverte');s.rows[0].awbPieces=4;
  assert.equal(run(s).reason,'AWB_COUNT_CONFLICT');
});
test('unspecified stack and turn flags grant no additional permission or assumed waybills',()=>{
  const s=scenario('destinasyon');
  delete s.rows[0].stackable;delete s.rows[0].allowRotation;delete s.rows[0].awbPieces;
  const m=shipmentManifest(s.rows,s.config);
  assert.equal(m.coverage,'INPUT_ROWS_ONLY');
  assert.equal(m.rows[0].stackable,false);assert.equal(m.rows[0].allowRotation,false);
  assert.equal(m.totals.netKg,1000);assert.equal(m.groups.size,4);
  const absent=s.rows.map(({awb,...other})=>other);
  assert.equal(planShipments(absent,s.config).reason,'AWB_REQUIRED');
  assert.equal(solveStudy(absent,s.config).evaluation.permitted,true);
});
test('whole AWB may span two PMCs, but never half-ship under a one-PMC limit',()=>{
  const s=scenario('tek-awb'),r=run(s);
  assert.equal(r.complete,true);assert.equal(r.plans[0].shipments.extraPallets,1);
  assert.deepEqual(r.plans[0].shipments.loaded,['AWB-A']);assert.equal(r.plans[0].flight.assignments.length,2);
  assert.equal(replay(s,r.plans[0]).ok,true);
  const blocked=scenario('yetersiz'),hold=run(blocked);
  assert.equal(hold.diagnostics.reference.pieces,1);
  assert.equal(hold.status,'NO_COMPLETE_PLAN');assert.deepEqual(hold.plans,[]);
  assert.equal(hold.selected,null);
});
test('same customer, same destination, distinct waybills remain independent',()=>{
  const s=scenario('iki-awb');s.rows.forEach(row=>{row.customer='one';row.destination='IST';});
  const r=run(s);
  assert.equal(r.status,'REVIEW_OPTIONS');assert.equal(r.alternatives.length,6);
  assert.equal(r.selected,null);assert.equal(r.applied,false);assert.equal(r.transferAllowed,false);
  for(const p of r.plans){
    assert.equal(p.shipments.loaded.length,2);assert.equal(p.shipments.held.length,2);
    assert.equal(new Set([...p.shipments.loaded,...p.shipments.held]).size,4);
    assert.equal(replay(s,p).ok,true);
    assert.equal(p.shipments.delivered.count+p.shipments.withheld.count,4);
  }
});
test('same-destination grouping is preferred and cannot be a reason to strand cargo',()=>{
  const s=scenario('destinasyon'),r=run(s),p=r.plans[0];
  assert.equal(p.shipments.mixed,0);assert.equal(p.metrics.pmcs,2);
  assert.deepEqual(p.shipments.pallets.map(x=>x.destinations.length),[1,1]);
  const prev=solveStudy(s.rows,s.config).result;
  assert.equal(verifyShipmentPlan(shipmentManifest(s.rows,s.config),prev,[],s.options).mixed,2);
  const k=scenario('karma'),allowed=run(k);
  assert.equal(allowed.complete,true);assert.equal(allowed.plans[0].shipments.mixed,1);
  k.options.allowMixedDestinations=false;
  const strict=run(k);
  assert.equal(strict.complete,false);assert.equal(strict.selected,null);
  assert.ok(strict.plans.every(c=>!c.shipments.mixed));
});
test('independent partition check rejects tampering, duplicates, data loss, stale mass and partial flight',()=>{
  const s=scenario('tek-awb'),m=shipmentManifest(s.rows,s.config),p=run(s).plans[0];
  for(const action of [
    x=>x.placements.pop(),x=>x.placements[1].id=x.placements[0].id,
    x=>x.pallets[0].items.push({...x.pallets[1].items[0]}),
    x=>x.placements[1].weight++,x=>x.placements[0].rowId='different',x=>x.pallets.reverse()[0].index=9,
  ]){
    const draft=structuredClone(p.plan);action(draft);
    assert.throws(()=>verifyShipmentPlan(m,draft));
  }
  for(const held of [['unknown'],['AWB-A'],['AWB-A','AWB-A']])assert.throws(()=>verifyShipmentPlan(m,p.plan,held));
  for(const assignments of [[],p.flight.assignments.slice(0,1),[p.flight.assignments[0],p.flight.assignments[0]]])
    assert.throws(()=>verifyShipmentPlan(m,p.plan,[],{assignments}),/INCOMPLETE_AIRCRAFT/);
  s.rows[0].weight+=1;assert.equal(replay(s,p).ok,false);
});
test('offload options keep input, constraints, and existing source copies immutable',()=>{
  const s=scenario('kapasite'),origin=structuredClone(s),r=run(s);
  assert.deepEqual(s,origin);
  assert.equal(r.alternatives.length,3);
  assert.equal(r.selected,null);assert.equal(r.requiresDecision,true);
  const a=r.plans.find(x=>x.id===r.goals.recommended),b=r.plans.find(x=>x.id===r.goals.count);
  assert.equal(a.shipments.delivered.netKg,1770);assert.equal(a.shipments.delivered.count,3);
  assert.equal(b.shipments.delivered.netKg,1750);assert.equal(b.shipments.delivered.count,6);
  assert(r.plans.every(p=>p.shipments.held.length===1&&p.requiresOffloadApproval));
  assert(Object.values(r.goals).every(id=>r.plans.some(p=>p.id===id)));
  for(const p of r.plans)assert.equal(replay(s,p).ok,true);
  const changed=structuredClone(s);
  changed.rows[0].width+=1;
  assert.equal(replay(changed,a).ok,false);
});
test('unknown mass is not zero or an assumed balance result',()=>{
  const s=scenario('tek-awb');
  s.rows[0].weight=null;
  assert.equal(run(s).reason,'PIECE_MASS_REQUIRED');
  s.options={};
  const report=run(s);
  assert.equal(report.status,'PALLET_SIMULATION');assert.equal(report.goals.balance,null);
  assert.equal(report.plans[0].shipments.delivered.netKg,null);
  assert.equal(report.plans[0].metrics.worstOffset,null);
});
test('locked shipments and their positions survive a change in flight capacity',()=>{
  const s=scenario('destinasyon');const original=run(s).plans[0].plan;
  const before=structuredClone(original);
  s.options.incumbent=original;s.options.lockedIds=['A:1'];
  s.options.flight.limits.netKg=500;
  const report=run(s);
  assert.equal(report.alternatives.length,3);
  for(const p of report.plans){
    assert(!p.shipments.held.includes('AWB-A'));
    assert.deepEqual(p.plan.placements.find(b=>b.id==='A:1'),original.placements.find(b=>b.id==='A:1'));
    assert(replay(s,p).ok);
  }
  assert.deepEqual(before,original);
  s.options.lockedIds=['MISSING'];assert.equal(run(s).reason,'LOCK_MISSING');
  s.options.lockedIds=['A:1'];s.rows[0].width--;assert.equal(run(s).reason,'STALE_LOCK_SOURCE');
  delete s.options.incumbent;assert.equal(run(s).reason,'LOCK_SOURCE_REQUIRED');
});
test('a locked upper piece protects every AWB in its support chain',()=>{
  const s=scenario('karma');s.rows[1].destination='IST';
  s.rows.forEach(r=>{r.width=190;r.length=230;r.height=40;r.stackable=true;});
  const initial=run(s).plans[0].plan,upper=initial.placements.find(b=>b.z>0);
  assert(upper);
  s.options.incumbent=initial;s.options.lockedIds=[upper.id];
  s.options.flight={limits:{netKg:260,volumeM3:20},tareKg:120,epsKg:0,auxiliaryKg:0};
  const r=run(s);
  assert.equal(r.status,'NO_COMPLETE_PLAN');assert.deepEqual(r.plans,[]);
});
test('large subset search is bounded, deterministic and excludes locked groups',()=>{
  const template=scenario('destinasyon').rows[0];
  const rows=Array.from({length:24},(_,i)=>({...template,id:'t'+i,awb:'A'+i}));
  const m=shipmentManifest(rows);
  const run=()=>removalChoices(m,new Set(['A0']),null,9);
  const a=run();assert.deepEqual(a,run());assert(a.bounded);assert.equal(a.options.length,9);
  assert(a.options.every(g=>!g.includes('A0')));
});
