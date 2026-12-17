import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {unzipSync,strFromU8} from 'fflate';
import {runPacking,DEFAULT_CONFIG} from '../src/pmc-engine.mjs';
import {runLongCargo} from '../src/pmc-long-cargo.mjs';
import {stampPlannerResult,validatePlannerResult} from '../src/p03/planner-validation.mjs';
import {evaluateCandidate,acceptCandidate} from '../src/p03/candidate-gateway.mjs';
import {evaluateAircraftPmc,acceptedAircraftAssignment,aircraftPmcParts,SBS_SLOT_MAP} from '../src/p03/aircraft-gateway.mjs';
import {importPmcPallets,pmcBoxTransforms} from '../src/pmc-aircraft.mjs';
import {place,optimize,slots} from '../src/engine.mjs';
import {createPmcWorkbook} from '../src/pmc-workbook.mjs';
import {makePmcSnapshot,expandPmcSnapshot} from '../src/plan-history.mjs';
const rows=[{id:'A',width:85,length:85,height:200,quantity:1,weight:100,stackable:true,allowRotation:false,orientationMode:'upright'}];
const config={...DEFAULT_CONFIG,maxPallets:2};
const fresh=()=>stampPlannerResult(runPacking(rows,config),rows,config);
const gate=(result,action='accept-standard',extra={})=>evaluateCandidate({originalRows:rows,result,currentConfiguration:config,action,...extra});
const invalid=()=>{const p=fresh();p.placements[0].z=100;return p;};
const transfer=(extra={})=>importPmcPallets({cargo:[],plan:{},locked:[],result:fresh(),weights:[200],...extra});
const slot=id=>slots.find(s=>s.id===id);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

const workerHandlers=new Map();
async function workerRun(module,data){
 let response;globalThis.self={postMessage:value=>{response=value;}};
 if(!workerHandlers.has(module)){await import(new URL('../src/'+module+'?p031',import.meta.url));workerHandlers.set(module,globalThis.self.onmessage);}
 workerHandlers.get(module)({data});return response;
}
test('P03.1-T01 standard worker cannot accept a known edge violation despite producer output',async()=>{
 // Real standard overhang fixture: legacy producer permits raised edge intrusion;
 // P03 standard policy requires clearance at every elevation.
 const originalRows=[{...rows[0],id:'base',width:200,length:300.5,height:100},{...rows[0],id:'top',width:200,length:340,height:10}];
 const c={...config,allowOverhang:true,maxOverhangCm:50,minOverhangHeightCm:100};
 const output=await workerRun('pmc-worker.mjs',{rows:originalRows,config:c});
 assert.equal(output.result.errors.length,0);assert.equal(output.result.placements.length,2);assert.equal(output.evaluation.simulationGeometryStatus,'FAIL');assert.equal(output.evaluation.permitted,false);
});
test('P03.1-T02 local validation worker rejects an invalid baseline alternative',async()=>{
 const output=await workerRun('plan-check-worker.mjs',{rows,config,baseline:invalid()});
 assert.equal(output.validation.valid,false);assert.equal(output.evaluation.permitted,false);
 const longRows=[{...rows[0],width:40,length:350,height:25}],c={...config,longCargo:true};
 const research=await workerRun('plan-check-worker.mjs',{rows:longRows,config:c});
 assert.equal(research.evaluation.actionDisposition,'RESEARCH_UNVERIFIED');assert.equal(research.validation.valid,true);
 assert.equal(research.evaluation.validationReport.operationalStatus,'UNKNOWN');
});
test('P03.1-T04 actual automatic import blocks the wrong side',()=>{
 const counterweight={id:'BALANCE',name:'Balance',weight:200,l:100,w:80,h:100,priority:2};
 const next=transfer({cargo:[counterweight],plan:{M09:'BALANCE'},locked:['M09']});
 const position=Object.keys(next.plan).find(sid=>next.plan[sid]===next.added[0].id);
 assert.ok(position);assert.equal(slot(position).side,1);assert.equal(next.waiting.length,0);
 assert.equal(next.plan.M09,'BALANCE');
 for(const [id,label] of Object.entries(SBS_SLOT_MAP))assert.equal(acceptedAircraftAssignment(next.added[0],slot(id)).permitted,label.endsWith('R'));
});
test('P03.1-T05 actual manual assignment blocks the wrong side',()=>{
 const next=transfer();assert.ok(place(next.plan,next.cargo,next.added[0].id,'M01').error);
 assert.ok(place(next.plan,next.cargo,next.added[0].id,'M04').plan);
});
test('P03.1-T06 explicit simulated rotation is recorded and source stays immutable',()=>{
 const source=fresh(),before=structuredClone(source);
 const counterweight={id:'BALANCE',name:'Balance',weight:200,l:100,w:80,h:100,priority:2};
 const next=transfer({result:source,rotationPermission:'allowed',cargo:[counterweight],plan:{M10:'BALANCE'},locked:['M10']});
 assert.deepEqual(source,before);
 const position=Object.keys(next.plan).find(sid=>next.plan[sid]===next.added[0].id);
 assert.ok(position);assert.equal(slot(position).side,0);assert.equal(next.added[0].pmc.assignments[position].rotationDegrees,180);
 const record=next.added[0].pmc.assignments.M01;assert.equal(record.rotationDegrees,180);
 close(record.placements[0].x,1503.4);close(record.placements[0].y,2240);close(record.signedMargin,436);
 assert.equal(record.actualPhysicalRotationPermission,'UNKNOWN');assert.equal(record.targetPositionId,'ABL');
});
test('P03.1-T07 unknown and prohibited rotation cannot be accepted',()=>{
 const item=transfer().added[0];for(const rotationPermission of ['unknown','prohibited']){
 const result=evaluateAircraftPmc(item,slot('M01'),{rotation:180,rotationPermission});
 assert.equal(result.permitted,false);assert.equal(result.validationReport.targetReport.status,'PASS');}
});
test('P03.1-T08 no permitted open position leaves PMC waiting',()=>{
 const next=transfer({locked:slots.filter(s=>s.label.endsWith('R')).map(s=>s.id)});
 assert.equal(next.waiting.length,1);assert.equal(Object.keys(next.plan).length,0);assert.ok(next.waiting[0].pmc.waitingReasons.M01.length);close(next.waiting[0].pmc.targetAssessments.M01.signedMargin,-864.38);
});
test('P03.1-T09 actual aircraft optimizer cannot bypass target validation',()=>{
 const next=transfer(),counterweight={id:'BALANCE',weight:200,l:100,w:80,h:100,priority:2};
 const optimized=optimize([...next.cargo,counterweight],{M15:'BALANCE'},['M15']);
 assert.ok(optimized.plan);assert.equal(optimized.plan.M15,'BALANCE');
 const position=Object.keys(optimized.plan).find(sid=>optimized.plan[sid]===next.added[0].id);
 assert.ok(position,'optimizer must actually place the PMC');assert.equal(slot(position).side,1);
 assert.ok(optimize(next.cargo,{M01:next.added[0].id},['M01']).error);
});
test('P03.1-T10 renderer uses the recorded transformed coordinates at one scene scale',()=>{
 const next=transfer({rotationPermission:'allowed'}),item=next.added[0];
 const box=pmcBoxTransforms(item,{x:0,y:0,z:0,slot:slot('M01')})[0];
 close(box.position[0],(2240+425-1587.5)/1000);close(box.position[2],-(1503.4+425-1219.2)/1000);
 assert.deepEqual(box.size,[.85,2,.85]);
 for(const sid of ['M01','M02']){
  const target=slot(sid),rendered=pmcBoxTransforms(item,{x:target.station,y:0,z:target.lateral,slot:target})[0];
  assert.ok(Math.abs(rendered.position[2])<Math.abs(target.lateral),'high carton must be towards the centreline on '+target.label);
 }
 const detail=aircraftPmcParts(item,slot('M01'));close(detail.parts[0].x,150.34);close(detail.parts[0].y,224);assert.equal(detail.assignment.rotationDegrees,180);
 item.pmc.assignments.M01.placements[0].x++;
 assert.equal(acceptedAircraftAssignment(item,slot('M01')).permitted,false);
});
test('P03.1-T11 missing owner membership is FAIL',()=>{const p=fresh();p.pallets[0].items=[];assert.equal(gate(p).simulationGeometryStatus,'FAIL');});
test('P03.1-T12 duplicate membership is FAIL',()=>{const p=fresh();p.pallets[0].items.push(p.pallets[0].items[0]);assert.equal(gate(p).simulationGeometryStatus,'FAIL');});
test('P03.1-T13 contradictory representations are FAIL',()=>{const p=fresh();p.pallets[0].items=[{...p.placements[0],x:25}];assert.equal(gate(p).simulationGeometryStatus,'FAIL');});
test('P03.1-T14 historical profile cannot be silently upgraded',()=>{
 const p=fresh();delete p.geometryProfile;const snapshot=makePmcSnapshot(p,rows,config),copy=structuredClone(snapshot);
 assert.equal(gate(expandPmcSnapshot(snapshot),'restore').permitted,false);assert.deepEqual(snapshot,copy);
});
test('P03.1-T15 stale accepted export is blocked',()=>{
 const p=fresh(), changed=rows.map(r=>({...r,quantity:2}));
 assert.throws(()=>createPmcWorkbook(p,{originalRows:changed,currentConfiguration:config}),/Eski plan/);
 for(const change of [{height:201},{id:'NEW'},{stackable:false},{allowRotation:true},{orientationMode:'all'},{pieceOrientations:{1:'all'}}])assert.equal(gate(p,'export',{originalRows:rows.map(r=>({...r,...change}))}).freshnessStatus,'STALE');
 for(const change of [{mirrored:true},{maxPallets:3}])assert.equal(gate(p,'export',{currentConfiguration:{...config,...change}}).permitted,false);
});
test('P03.1-T16 invalid export carries a diagnostic classification',()=>{
 const zip=unzipSync(createPmcWorkbook(invalid(),{originalRows:rows,currentConfiguration:config}));
 const xml=strFromU8(zip['xl/worksheets/sheet1.xml']);assert.match(xml,/DIAGNOSTIC/);assert.match(xml,/UNKNOWN/);assert.doesNotMatch(xml,/Doğrulanmış yerel geometri simülasyonu/);
});
// P03.1-T17 is explicitly excluded by the owner's 2026-12-10 instruction.
// There is deliberately no passing/skip placeholder claiming auto-expansion was tested.
test('P03.1-T19 rear and lower targets remain UNKNOWN',()=>{
 const item=transfer().added[0];for(const id of ['M19','M20','M21','M22','L01']){
 const response=evaluateAircraftPmc(item,slot(id));assert.equal(response.permitted,false);assert.equal(response.validationReport.targetReport.status,'UNKNOWN');}
});
test('P03.1-T20 automatic import preserves locked existing positions',()=>{
 const original=transfer(),id=original.added[0].id;
 const next=transfer({cargo:original.cargo,plan:{M02:id},locked:['M02'],result:stampPlannerResult(runPacking(rows,{...config,mirrored:true}),rows,{...config,mirrored:true})});
 assert.equal(next.plan.M02,id);assert.deepEqual(original.plan,{});assert.equal(original.waiting.length,1);
});
test('P03.1-T21 Long Cargo known collision remains FAIL',()=>{
 const longRows=[{...rows[0],quantity:2,width:30,length:350,height:30}],c={...config,longCargo:true};
 const p=stampPlannerResult(runLongCargo(longRows,c),longRows,c);
 const first=p.placements[0],second={...first,id:'A:2'};p.placements=[first,second];
 p.pallets=p.pallets.map(d=>({...d,items:d.items.length?[first,second]:[]}));
 const report=validatePlannerResult(p,longRows).report;assert.ok(report);assert.equal(report.simulationGeometryStatus,'FAIL');assert.equal(report.checks[3].status,'FAIL');
});
test('P03.1-T22 standard adjacent occupancy is FAIL',()=>{
 const p=fresh();p.placements[0].touchedPallets=[0,1];p.pallets[0].items=[p.placements[0]];
 assert.equal(gate(p).simulationGeometryStatus,'FAIL');
});
test('P03.1-T23 geometry completeness and operational status remain separate',()=>{
 const partialRows=[{...rows[0],quantity:2,width:150,length:200,height:100,stackable:false}],c={...config,maxPallets:1};
 const p=stampPlannerResult(runPacking(partialRows,c),partialRows,c);
 const e=evaluateCandidate({originalRows:partialRows,result:p,currentConfiguration:c,action:'accept-standard'});
 assert.equal(e.permitted,true);assert.equal(e.completeness,'PARTIAL');assert.equal(e.actionDisposition,'PARTIAL_SIMULATION');assert.equal(e.validationReport.operationalStatus,'UNKNOWN');
});
test('P03.1-T24 local PASS cannot hide target FAIL',()=>{
 const r=gate(fresh(),'transfer',{targetPosition:{palletId:'P1',positionId:'ABL',rotation:0}});
 assert.equal(r.simulationGeometryStatus,'PASS');assert.equal(r.permitted,false);assert.equal(r.validationReport.targetReport.status,'FAIL');close(r.validationReport.targetReport.signedMargin,-864.38);
});
