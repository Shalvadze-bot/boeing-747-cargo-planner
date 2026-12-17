import test from 'node:test';
import assert from 'node:assert/strict';
import {positions} from '../src/packing/next/aircraft.mjs';
import {inspectAircraft} from '../src/persistence/inspect-record.mjs';
import {acceptedAircraftAssignment} from '../src/p03/aircraft-gateway.mjs';
import {slots,place,violations,stats,initialCargo,initialPlan} from '../src/engine.mjs';
import {makePmcSnapshot,expandPmcSnapshot} from '../src/plan-history.mjs';
import {aircraftPlanExport} from '../src/features/aircraft/aircraft-export.mjs';
import {openCloudRecord,storeCloudRecord} from '../src/persistence/cloud-record.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {transferExercise,simulateTransfer,sampleAircraftInputs} from './hub-fixtures/transfer.mjs';

const {rows,config}=demo('ucak'),result=solveStudy(rows,config).result;
function input(){return {cargo:[],plan:{},locked:[],weights:[1600,1600],result:structuredClone(result),originalRows:rows,currentConfiguration:config};}
const existing=(id,weight)=>({id,name:id,weight,h:80,w:100,l:100,priority:1});
test('P15 actual local transfer rechecks stamps, records self-contained assignments and prevents duplicate import',()=>{
  const a=input(),before=structuredClone(a);
  const r=transferExercise(a);
  assert.equal(r.added.length,2);assert.equal(r.waiting.length,0);
  assert.deepEqual(violations(r.plan,r.cargo,true),[]);assert(inspectAircraft(r));assert.deepEqual(a,before);
  for(const [slot,id] of Object.entries(r.plan)){
    const p=r.added.find(p=>p.id===id);
    const item=slots.find(s=>s.id===slot);
    const proof=acceptedAircraftAssignment(p,item);
    assert(proof.permitted);
    assert.equal(proof.assignment.targetPositionId,item.label);
    assert.equal(proof.assignment.actualPhysicalRotationPermission,'UNKNOWN');
    const bad=structuredClone(p);bad.pmc.assignments[slot].placements[0].x++;
    assert(!acceptedAircraftAssignment(bad,item).permitted);
  }
  assert.throws(()=>transferExercise({...a,plan:r.plan,cargo:r.cargo}));
  const out=aircraftPlanExport(r);
  assert.equal(out.operationalStatus,'UNKNOWN');
  const lock=[Object.keys(r.plan)[0]];
  const aircraft={cargo:r.cargo,plan:r.plan,locked:lock};
  const snap=makePmcSnapshot(result,rows,config);
  const payload={version:1,aircraft,pmc:{version:1,rows,config},recovery:[],
    optimizationHistory:{version:1,currentPmc:snap,aircraft:[],pmc:[]}};
  const serialized=JSON.stringify(storeCloudRecord(null,payload,[])); // Pure in-memory codec. No I/O.
  const restored=openCloudRecord(JSON.parse(serialized)).payload;
  assert.deepEqual(restored.aircraft,JSON.parse(JSON.stringify(aircraft)));
  assert(inspectAircraft(restored.aircraft));
  assert.deepEqual(expandPmcSnapshot(restored.optimizationHistory.currentPmc).placements,result.placements);
});
test('P15 any change to the demo disables the assumed rotation. A proposal is never counted as an assignment',()=>{
  assert.deepEqual(sampleAircraftInputs(result),[1600,1600]);
  const a=input();a.weights[1]++;
  assert.equal(sampleAircraftInputs(a.result,a.weights),null);
  const edited=transferExercise(a);
  assert.equal(edited.report.proposals.length,2);
  assert.equal(edited.report.assignments.length,0);
  assert.deepEqual(edited.plan,{});
  assert.equal(edited.waiting.length,2);
  assert.equal(edited.report.waiting.length,2);
  assert(edited.report.proposals.every(p=>p.rotation===0));
  const changed=solveStudy(rows.map(r=>({...r,name:'Farklı'})),config);
  assert.equal(sampleAircraftInputs(changed.result),null);
  assert.throws(()=>simulateTransfer({...input(),originalRows:rows.map(r=>({...r,width:140}))}));
});
test('P15 existing placements on both decks, occupied and empty locks and reserved cells survive transfer exactly',()=>{
  const a=input();
  a.cargo=[existing('PAL-03',100),existing('PAL-05',50)];
  a.plan={M01:'PAL-03',L02:'PAL-05'};a.locked=['M01','L02','M11'];
  const before=structuredClone(a);
  const r=simulateTransfer(a,{rotationPermission:'allowed',reserved:['MPR']});
  assert.equal(Object.keys(r.plan).length,4);
  assert.equal(r.plan.M01,'PAL-03');assert.equal(r.plan.L02,'PAL-05');
  assert.equal(r.plan.M11,undefined);assert.equal(r.plan.M18,undefined);
  assert.deepEqual(r.locked,before.locked);
  assert.equal(r.report.balance.totalGrossKg,3350);
  const s=stats(r.plan,r.cargo);
  assert(Math.abs(s.center-r.report.balance.center)<1e-9);
  assert.equal(s.side,r.report.balance.side);
  assert.deepEqual(a,before);
  for(const p of r.added)assert.equal(p.pmc.assignments.M18,undefined);
  const overload={...a,cargo:[existing('PAL-03',2001),a.cargo[1]]};
  assert.throws(()=>simulateTransfer(overload));assert.deepEqual(a,before);
});
test('P15 the 6000 kg legacy demo ceiling cannot override recorded per-position limits, even on a manual move',()=>{
  for(const kg of [2000,2001,4321,4322]){
    const a=input();a.weights=[kg,kg];
    const r=simulateTransfer(a,{rotationPermission:'allowed'});
    for(const pos of positions)for(const p of r.added) {
      if(!pos.sbs||kg>pos.cap){
        assert.equal(p.pmc.assignments[pos.slot.id],undefined);
        assert(place({},r.cargo,p.id,pos.slot.id).error);
      }
    }
    if(kg>4321){assert.equal(r.waiting.length,2);assert.deepEqual(r.plan,{});}
  }
});
test('P15 incomplete lists, stale geometry and invalid locks cannot overwrite an existing plan',()=>{
  const s=demo('dar-alan'),partial=solveStudy(s.rows,s.config).result;
  assert.throws(()=>transferExercise({...input(),originalRows:s.rows,currentConfiguration:s.config,
    result:partial,weights:[1400]}));
  const a=input();a.locked=['missing'];
  assert.throws(()=>transferExercise(a));
  const b=input();b.result.placements[0].h++;
  assert.throws(()=>transferExercise(b));
});

test('a saved historical demo conflict is reported without moving or reweighting its cargo',()=>{
  const a={...input(),cargo:structuredClone(initialCargo),plan:{...initialPlan}};
  const before=structuredClone(a);
  assert.throws(()=>simulateTransfer(a),/EFL.*4200.*3825/);
  assert.deepEqual(a,before);
});
