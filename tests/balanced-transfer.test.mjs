import test from 'node:test';
import assert from 'node:assert/strict';
import {balanceIncomingPallets} from '../src/balanced-transfer.mjs';
import {slots,stats,violations} from '../src/engine.mjs';
import {importPmcPallets,preparePmcTransfer} from '../src/pmc-aircraft.mjs';
import {runPacking,DEFAULT_CONFIG} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {acceptedAircraftAssignment} from '../src/p03/aircraft-gateway.mjs';
import {openCloudRecord,storeCloudRecord} from '../src/persistence/cloud-record.mjs';
import {inspectAircraft} from '../src/persistence/inspect-record.mjs';
import {AIRCRAFT_STORE,readAircraftState,saveAircraftState} from '../src/demo-recovery.mjs';

const item=(id,weight=1000)=>({id,name:id,weight,l:300,w:240,h:200,priority:1});
const only=(...ids)=>slots.filter(s=>!ids.includes(s.id)).map(s=>s.id);
const rows=[{id:'SYNTHETIC',name:'Test',length:280,width:220,height:50,quantity:4,weight:400,stackable:false,allowRotation:true}];
const result=stampPlannerResult(runPacking(rows,DEFAULT_CONFIG),rows,DEFAULT_CONFIG);
const weights=preparePmcTransfer(result).map(p=>p.knownWeight+100);

test('fresh transfer balances all four PMC pallets with independently valid assignments',()=>{
 const input={cargo:[],plan:{},locked:[],result,weights},before=JSON.stringify(input);
 const next=importPmcPallets(input);
 assert.equal(next.added.length,4);assert.equal(next.waiting.length,0);assert.equal(next.balanced,true);
 assert.deepEqual(violations(next.plan,next.cargo,true),[]);assert.equal(JSON.stringify(input),before);
 assert.equal(new Set(Object.values(next.plan)).size,4);
 for(const [sid,id] of Object.entries(next.plan)){
   const c=next.cargo.find(c=>c.id===id);
   assert.equal(acceptedAircraftAssignment(c,slots.find(s=>s.id===sid)).permitted,true);
   assert.equal(c.pmc.assignments[sid].rotationDegrees,0);
 }
 assert.deepEqual(importPmcPallets(input),next);
});

test('existing placed and waiting cargo and occupied/empty locks remain unchanged',()=>{
 const existing=[item('OLD-L'),item('OLD-R'),item('OLD-WAIT')],plan={M09:'OLD-L',M10:'OLD-R'};
 const locked=['M09','M12'],input={cargo:existing,plan,locked,result,weights},before=JSON.stringify(input);
 const next=importPmcPallets(input);
 assert.equal(JSON.stringify(input),before);assert.deepEqual(next.cargo.slice(0,3),existing);
 assert.equal(next.plan.M09,'OLD-L');assert.equal(next.plan.M10,'OLD-R');assert.equal(next.plan.M12,undefined);
 assert.ok(!Object.values(next.plan).includes('OLD-WAIT'));assert.deepEqual(violations(next.plan,next.cargo),[]);
 assert.equal(next.waiting.length,0);
});

test('a temporarily unbalanced prefix can become a balanced full batch',()=>{
 const cargo=[item('A'),item('B')];const r=balanceIncomingPallets({cargo,added:cargo,plan:{},locked:only('M09','M10')});
 assert.equal(r.waiting.length,0);assert.deepEqual(violations(r.plan,cargo),[]);
});

test('partial placement retains every pallet, with explicit waiting reasons',()=>{
 const cargo=[item('A'),item('B'),item('C')];
 const r=balanceIncomingPallets({cargo,added:cargo,plan:{},locked:only('M09','M10','M11')});
 assert.equal(Object.keys(r.plan).length,2);assert.equal(r.waiting.length,1);
 assert.match(r.waitingReasons[r.waiting[0].id],/bu aramada/);assert.deepEqual(violations(r.plan,cargo),[]);
 assert.equal(new Set([...Object.values(r.plan),...r.waiting.map(c=>c.id)]).size,3);
});

test('no feasible balanced placement leaves all incoming cargo waiting',()=>{
 const cargo=[item('A')];const r=balanceIncomingPallets({cargo,added:cargo,plan:{},locked:only('M09')});
 assert.deepEqual(r.plan,{});assert.deepEqual(r.waiting,cargo);assert.deepEqual(violations(r.plan,cargo),[]);
});

test('an unbalanced existing plan is repaired only by adding, never moving old pallets',()=>{
 const cargo=[item('OLD'),item('NEW')],plan={M09:'OLD'};
 const r=balanceIncomingPallets({cargo,added:[cargo[1]],plan,locked:only('M10')});
 assert.deepEqual(r.plan,{M09:'OLD',M10:'NEW'});assert.equal(r.balanced,true);
 const insufficient=[cargo[0],item('NEW',100)];
 const failed=balanceIncomingPallets({cargo:insufficient,added:[insufficient[1]],plan,locked:only('M10')});
 assert.deepEqual(failed.plan,plan);assert.equal(failed.balanced,false);assert.equal(failed.waiting.length,1);
 assert.ok(violations(failed.plan,insufficient).length);
});

test('invalid existing plans fail without mutation',()=>{
 const cargo=[item('OLD',7000),item('NEW')],plan={M09:'OLD'},before=JSON.stringify({cargo,plan});
 assert.throws(()=>balanceIncomingPallets({cargo,plan,added:[cargo[1]]}),/önceki plan korundu/);
 assert.equal(JSON.stringify({cargo,plan}),before);
});

test('weight, geometry and empty reservations cannot be bypassed for balance',()=>{
 const heavy=importPmcPallets({cargo:[],plan:{},result,weights:weights.map(()=>7000)});
 assert.deepEqual(heavy.plan,{});assert.equal(heavy.waiting.length,4);
 const good=importPmcPallets({cargo:[],plan:{},result,weights});
 const changed=structuredClone(good.cargo);changed.forEach(c=>{for(const a of Object.values(c.pmc.assignments))a.placements[0].x+=1;});
 const r=balanceIncomingPallets({cargo:changed,added:changed,plan:{}});
 assert.deepEqual(r.plan,{});assert.equal(r.waiting.length,4);
 const reserved=balanceIncomingPallets({cargo:good.cargo,added:good.cargo,plan:{},locked:slots.map(s=>s.id)});
 assert.deepEqual(reserved.plan,{});assert.equal(reserved.waiting.length,4);
});

test('combined front-zone and total limits remain hard limits',()=>{
 const cargo=Array.from({length:12},(_,i)=>item('C'+i,5000));
 const r=balanceIncomingPallets({cargo,added:cargo,plan:{}}),s=stats(r.plan,cargo);
 assert.ok(s.weight<=60000);assert.ok(s.zones.Ön<=22000);assert.ok(s.zones.Arka<=22000);
 assert.deepEqual(violations(r.plan,cargo),[]);assert.equal(Object.keys(r.plan).length+r.waiting.length,12);
});

test('balanced transfer survives local save/reload and compact cloud round trip',()=>{
 const next=importPmcPallets({cargo:[],plan:{},result,weights});
 const aircraft={cargo:next.cargo,plan:next.plan,locked:[Object.keys(next.plan)[0]]};
 assert.equal(inspectAircraft(aircraft),true);
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 saveAircraftState(storage,aircraft,null);const loaded=readAircraftState(storage);
 assert.deepEqual(loaded.plan,aircraft.plan);assert.deepEqual(loaded.locked,aircraft.locked);assert.equal(loaded.readOnly,undefined);
 const payload={version:1,aircraft,pmc:{version:1,rows,config:DEFAULT_CONFIG},recovery:[]};
 const restored=openCloudRecord(JSON.parse(JSON.stringify(storeCloudRecord(null,payload,[]))));
 assert.deepEqual(restored.payload,payload);assert.deepEqual(violations(restored.payload.aircraft.plan,aircraft.cargo),[]);
 assert.ok(storage.getItem(AIRCRAFT_STORE));
});

test('unknown pallet rotation permission is never inferred from a balance need',()=>{
 const tallRows=[{...rows[0],id:'TALL',quantity:2,width:85,length:85,height:200,stackable:false,allowRotation:false}];
 const packed=stampPlannerResult(runPacking(tallRows,DEFAULT_CONFIG),tallRows,DEFAULT_CONFIG);
 const next=importPmcPallets({cargo:[],plan:{},result:packed,weights:preparePmcTransfer(packed).map(p=>p.knownWeight+100)});
 assert.deepEqual(next.plan,{});assert.equal(next.waiting.length,next.added.length);
 for(const c of next.added)for(const a of Object.values(c.pmc.assignments))assert.equal(a.rotationDegrees,0);
});

test('small constrained searches match an exhaustive maximum-count oracle',()=>{
 const allowed=['M01','M02','M13','M14'],locked=only(...allowed);
 for(const weights of [[100,100,100],[100,200,300],[800,100,200],[100,1000,100],[250,400,600]]){
   const cargo=weights.map((w,i)=>item('P'+i,w));let maximum=0;
   const enumerate=(index,plan)=>{
     if(index===cargo.length){if(!violations(plan,cargo).length)maximum=Math.max(maximum,Object.keys(plan).length);return;}
     enumerate(index+1,plan);
     for(const sid of allowed)if(!plan[sid])enumerate(index+1,{...plan,[sid]:cargo[index].id});
   };
   enumerate(0,{});
   const next=balanceIncomingPallets({cargo,added:cargo,plan:{},locked});
   assert.equal(Object.keys(next.plan).length,maximum);assert.deepEqual(violations(next.plan,cargo),[]);
 }
});
