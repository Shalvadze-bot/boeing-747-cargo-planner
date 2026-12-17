import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';
import { runPacking, DEFAULT_CONFIG, SAMPLE_CARGO, PMC, orientations, supportCoverage } from '../src/pmc-engine.mjs';
import { runLongCargo } from '../src/pmc-long-cargo.mjs';
import { preparePmcTransfer, importPmcPallets } from '../src/pmc-aircraft.mjs';
import { validatePmcCandidate } from '../src/pmc-candidate-validation.mjs';
import { normalizePmcInput } from '../src/pmc-search-strategies.mjs';
import { stampPlannerResult } from '../src/p03/planner-validation.mjs';
import { evaluateCandidate } from '../src/p03/candidate-gateway.mjs';
import { acceptedAircraftAssignment } from '../src/p03/aircraft-gateway.mjs';
import { slots, violations } from '../src/engine.mjs';
import { optimizePmc, P04_VERSION } from '../src/packing/p04/optimizer.mjs';
import { subtract } from '../src/packing/p04/search.mjs';
import { measureLayout, balanceBasis, slenderness } from '../src/packing/p04/stability.mjs';
import { makePmcSnapshot,expandPmcSnapshot } from '../src/plan-history.mjs';
import { storeCloudRecord,openCloudRecord } from '../src/persistence/cloud-record.mjs';
import { createPmcWorkbook } from '../src/pmc-workbook.mjs';

const make=(id,extra={})=>({id,name:id,width:200,length:280,height:40,quantity:1,weight:10,
  stackable:true,allowRotation:false,...extra});
const demo=(overrides={})=>SAMPLE_CARGO.map(r=>r.id==='c'?{...r,...overrides}:{...r});
const purple=r=>r.placements.filter(p=>p.rowId==='c');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,String(a)+' != '+b);
function plan(rows,config=DEFAULT_CONFIG) {
  const original=structuredClone({rows,config});
  const {result,evaluation,diagnostics,error}=optimizePmc(rows,config);
  assert.deepEqual({rows,config},original);
  assert.equal(error,undefined);
  assert.equal(result.engineVersion,P04_VERSION);
  assert.equal(evaluation.permitted,true);
  assert.equal(evaluation.simulationGeometryStatus,'PASS');
  assert.equal(evaluation.freshnessStatus,'CURRENT');
  assert.equal(evaluation.validationReport.operationalApproved,false);
  assert.equal(evaluation.validationReport.operationalStatus,'UNKNOWN');
  assert.equal(validatePmcCandidate(normalizePmcInput(rows,config).rows,result.config,result).valid,true);
  assert.ok(diagnostics.attempts.some(a=>a.accepted&&a.id===diagnostics.goals.recommended));
  assert.ok(!('diagnostics' in result));
  return result;
}

test('P04 keeps ungranted face changes disabled, even with yaw enabled',()=>{
  const result=plan(demo());
  assert.equal(result.placements.length,20);
  assert.equal(result.pallets.length,1);
  assert.deepEqual(purple(result).map(b=>b.h),[180,180]);
  assert.ok(purple(result).every(p=>p.orientationFace==='upright'&&p.z===0));
});
test('P04 can choose different allowed faces to keep both heavy boxes on the floor',()=>{
  const rows=demo({orientationMode:'all'});
  const result=plan(rows);
  assert.equal(result.placements.length,20);
  assert.equal(result.pallets.length,1);
  assert.deepEqual(purple(result).map(b=>b.h).sort((a,b)=>a-b),[65,90]);
  assert.ok(purple(result).every(b=>b.z===0&&b.supportIds.length===0));
  const m=measureLayout(result,balanceBasis({}));
  assert.equal(m.inversions,0);
  assert.ok(m.meanOffset<measureLayout(runPacking(rows),balanceBasis({})).meanOffset);
  assert.equal(m.operationalApproved,false);
  assert.deepEqual(plan(rows),result);
});
test('P04 flattened permission at group level never overrides individual upright or yaw locks',()=>{
  const rows=[make('a',{quantity:3,orientationMode:'all',width:65,length:90,height:180,
    pieceOrientations:{1:'upright',2:'side-width',3:'side-length'},stackable:false})];
  const result=plan(rows);
  assert.equal(result.placements.length,3);
  for (const b of result.placements) {
    const orientationMode=rows[0].pieceOrientations[b.id.split(':')[1]];
    const possible=orientations({...rows[0],orientationMode});
    assert.ok(possible.some(([w,l,h,f])=>w===b.w&&l===b.l&&h===b.h&&f===b.orientationFace));
  }
  assert.equal(result.placements.find(b=>b.id==='a:1').h,180);
});
test('P04 individual grants can narrow or extend a row, unknown yaw never permits a turn',()=>{
  const rows=[make('a',{quantity:2,width:60,length:90,height:180,pieceOrientations:{2:'all'}})];
  const r=plan(rows);
  assert.equal(r.placements.find(b=>b.id==='a:1').h,180);
  assert.equal(r.placements.find(b=>b.id==='a:2').h,60);
  const unknown=optimizePmc([make('unknown',{width:250,length:60,allowRotation:undefined})]);
  assert.notEqual(unknown.evaluation?.permitted,true);
});
test('P04 maximal-space cut intersects every overlapping free rectangle',()=>{
  let free=subtract([{x0:0,y0:0,x1:100,y1:100}],{x:40,y:40,w:20,l:20});
  assert.equal(free.length,4);
  free=subtract(free,{x:0,y:0,w:30,l:30});
  assert.ok(free.every(r=>r.x0>=30 || r.y0>=30));
});
test('P04 support graph prevents a heavy piece on a light base when reversible',()=>{
  const r=plan([make('light',{weight:5,height:90}),make('heavy',{weight:45,height:20})]);
  assert.equal(r.pallets.length,1);
  assert.equal(r.placements.find(b=>b.id==='heavy:1').z,0);
  assert.deepEqual(r.placements.find(b=>b.id==='light:1').supportIds,['heavy:1']);
});
test('P04 multi-level numeric capacity includes indirect loads and equality',()=>{
  const r=plan([make('stack',{quantity:3,maxStackLoadKg:10})]);
  assert.equal(r.pallets.length,2);
  assert.equal(Math.max(...r.placements.map(p=>p.z)),40);
  const exact=plan([make('stack',{quantity:3,maxStackLoadKg:20})]);
  assert.equal(exact.pallets.length,1);
  assert.equal(Math.max(...exact.placements.map(p=>p.z)),80);
});
test('P04 missing weight on a rated support and explicit zero capacity prevent stacking',()=>{
  for (const extra of [{maxStackLoadKg:10,weight:null},{maxStackLoadKg:0},{stackable:false}]) {
    const r=plan([make('item',{quantity:3,...extra})]);
    assert.equal(r.pallets.length,3);
    assert.ok(r.placements.every(p=>p.z===0));
  }
});
test('P04 rigid group adjustments keep exact contact, including multiple supports',()=>{
  const rows=[make('base',{width:100,quantity:2,weight:40,height:50}),
    make('bridge',{height:12,stackable:false,weight:30})];
  const r=plan(rows,{maxPallets:1});
  assert.equal(r.placements.length,3);
  const b=r.placements.find(b=>b.rowId==='bridge');
  assert.equal(b.z,50);
  const contact=supportCoverage(b,r.placements);
  assert.ok(contact.fullySupported);
  assert.equal(contact.supportIds.length,2);
  const limited=plan([{...rows[0],maxStackLoadKg:25},rows[1]],{maxPallets:1});
  assert.ok(limited.placements.every(b=>!b.z));
  assert.equal(limited.unplaced.length,1);
});
test('P04 a hole in the support and prohibited top surfaces are not accepted',()=>{
  const base={x:0,y:0,w:50,l:40,z:0,h:10,stackable:true};
  const top={x:0,y:0,z:10,w:100,l:40,h:20};
  assert.equal(supportCoverage(top,[base,{...base,x:50.5}]).fullySupported,false);
  assert.equal(supportCoverage(top,[base,{...base,x:50,stackable:false}]).fullySupported,false);
  assert.ok(slenderness({w:180,l:90,h:65})<slenderness({w:65,l:90,h:180}));
});
test('P04 unknown mass does not get a fictional centre of gravity or a balance winner',()=>{
  const {diagnostics,result}=optimizePmc([make('empty',{weight:null})]);
  assert.equal(diagnostics.goals.balance,null);
  assert.equal(result.summary.unknownWeightCount,1);
  assert.equal(measureLayout(result,balanceBasis({})).decks[0].estimate,null);
});
test('P04 computed centres use pallet-local Y on later decks and explicit tare',()=>{
  const config={pmcBalance:{tare:10,tareX:121.92,tareY:158.75,tareZ:0,minX:121,maxX:123,minY:154,maxY:160,maxZ:11}};
  const r=plan([make('mass',{quantity:2,stackable:false})],config);
  for (const d of measureLayout(r,balanceBasis(config)).decks) {
    assert.equal(d.estimate.scope,'WITH_TARE');
    close(d.estimate.center.x,122);
    close(d.estimate.center.y,157);
    close(d.estimate.center.z,10);
  }
});
test('P04 explicit gross limit splits cargo; invalid limits and uncheckable constraints fail closed',()=>{
  const rows=[make('boxes',{quantity:3})];
  const r=plan(rows,{pmcBalance:{tare:10,maxGross:30}});
  assert.equal(r.pallets.length,2);
  for (const pmcBalance of [{maxGross:25},{tare:10,maxGross:15},{minX:20,maxX:1},{maxZ:-1},{tare:10,maxGross:'foo'}]) {
    const p=optimizePmc(rows,{pmcBalance});
    assert.ok(p.error);
    assert.equal(p.result,undefined);
  }
  assert.ok(optimizePmc([make('x',{maxStackLoadKg:-1})]).error);
});
test('P04 mirrored contours, capped pallet counts and unknown operational approval',()=>{
  const full=plan([make('box',{width:85,length:85,height:200})],{mirrored:true});
  assert.ok(full.placements[0].x>PMC.margin+10);
  const limited=plan([make('box',{quantity:3,stackable:false})],{maxPallets:1});
  assert.equal(limited.placements.length,1);
  assert.equal(limited.unplaced.length,2);
  assert.equal(limited.summary.requestedCount,3);
  assert.equal(optimizePmc([make('a',{width:0})]).evaluation.permitted,false);
});
test('P04 planner worker uses automatic search while long cargo and saved hints retain their dedicated paths',async()=>{
  let response;
  globalThis.self={postMessage:r=>{response=r;}};
  await import('../src/pmc-worker.mjs?p04');
  const run=data=>{response=null;self.onmessage({data});return response;};
  const rows=demo({orientationMode:'all'}),config=DEFAULT_CONFIG;
  const auto=run({rows,config});
  assert.deepEqual(auto.result,plan(rows,config));
  assert.equal('diagnostics' in auto,false);
  const replay=run({rows,config,strategy:'heavy_first'});
  assert.deepEqual(replay.result.placements,runPacking(rows,config,'heavy_first').placements);
  const longRows=[make('long',{width:75,length:330})],longConfig={...config,longCargo:true};
  const old=runLongCargo(longRows,longConfig);
  const prior=old.placements[0];
  const anchor={x:prior.x,y:prior.localY,w:prior.w,l:prior.l,h:prior.h,rotated:prior.rotated};
  const anchored={...longConfig,manualXAnchors:{[prior.id]:anchor}};
  const long=run({rows:longRows,config:anchored});
  assert.deepEqual(long.result.placements,runLongCargo(longRows,anchored).placements);
  assert.equal(long.evaluation.validationReport.operationalApproved,false);
});
test('P04 save, restore, old plan, spreadsheet and stale orientation gate',()=>{
  const rows=demo({orientationMode:'all'}),config={...DEFAULT_CONFIG};
  const old=makePmcSnapshot(stampPlannerResult(runPacking(rows,config),rows,config),rows,config);
  const pristine=structuredClone(old);
  const result=plan(rows,config);
  const snap=makePmcSnapshot(result,rows,config);
  const restored=expandPmcSnapshot(JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(restored.placements,result.placements);
  assert.equal(evaluateCandidate({originalRows:rows,result:restored,currentConfiguration:config,action:'restore'}).permitted,true);
  assert.deepEqual(old,pristine);
  assert.equal(expandPmcSnapshot(old).engineVersion,'pmc-curved-v36-r1');
  const sheets=unzipSync(createPmcWorkbook(restored));
  assert.ok(Object.keys(sheets).some(f=>f.startsWith('xl/worksheets/')));
  assert.ok(Object.values(sheets).some(file=>strFromU8(file).includes('UNKNOWN')));
  const denied=demo({orientationMode:'upright'});
  assert.throws(()=>createPmcWorkbook(restored,{originalRows:denied,currentConfiguration:config}));
  assert.throws(()=>preparePmcTransfer(restored,denied,config));
});
test('P04 balanced transfer, locked and occupied positions, compact cloud reload',()=>{
  const rows=[make('four',{quantity:4,weight:400,stackable:false})];
  const input={cargo:['oldL','oldR'].map(id=>({id,name:id,weight:500,l:300,w:240,h:150,priority:1})),
    plan:{M09:'oldL',M10:'oldR'},locked:['M09','M12'],result:plan(rows),weights:Array(4).fill(500)};
  const before=structuredClone(input);
  const next=importPmcPallets(input);
  assert.deepEqual(input,before);
  assert.equal(next.plan.M09,'oldL');assert.equal(next.plan.M10,'oldR');assert.equal(next.plan.M12,undefined);
  assert.equal(next.waiting.length,0);
  assert.deepEqual(violations(next.plan,next.cargo,true),[]);
  for (const [sid,id] of Object.entries(next.plan)) if (id.startsWith('PAL-')) {
    const item=next.cargo.find(c=>c.id===id);
    const a=acceptedAircraftAssignment(item,slots.find(s=>s.id===sid));
    assert.ok(a.permitted);
    assert.equal(a.assignment.actualPhysicalRotationPermission,'UNKNOWN');
  }
  const aircraft={plan:next.plan,cargo:next.cargo,locked:input.locked};
  const payload={version:1,aircraft,pmc:{version:1,rows,config:DEFAULT_CONFIG},recovery:[]};
  assert.deepEqual(openCloudRecord(JSON.parse(JSON.stringify(storeCloudRecord(null,payload,[])))).payload,payload);
});
test('P04 deterministic work cap completes 200 irregular, all-face pieces under the worker timeout',()=>{
  const script=`import {optimizePmc} from ${JSON.stringify(new URL('../src/packing/p04/optimizer.mjs',import.meta.url).href)};
    const rows=Array.from({length:100},(_,i)=>({id:'r'+i,width:10+(i*17)%30+i/101,length:10+(i*19)%40+i/103,
      height:10,quantity:2,stackable:true,allowRotation:true,weight:2,orientationMode:'all'}));
    const {result,evaluation,diagnostics}=optimizePmc(rows,{maxPallets:null});
    console.log(JSON.stringify([result.summary.placedCount,evaluation.permitted,diagnostics.referenceCapped]));`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:30000});
  assert.ifError(child.error);
  assert.equal(child.status,0,child.stderr);
  assert.deepEqual(JSON.parse(child.stdout),[200,true,true]);
});

test('P04 non-stackable repeated footprints can use fewer pallets in either contour',()=>{
  const rows=[make('parcel',{width:100,length:120,height:80,quantity:20,weight:80,stackable:false,allowRotation:true})];
  for (const mirrored of [false,true]) {
    const before=runPacking(rows,{mirrored});
    const after=plan(rows,{mirrored});
    assert.equal(after.placements.length,20);
    assert.equal(after.pallets.length,4);
    assert.ok(after.pallets.length<=before.pallets.length);
    assert.ok(after.placements.every(b=>b.z===0));
  }
});

test('P04 does not elevate a missing or prohibited whole-pallet rotation grant',()=>{
  const rows=[make('tower',{width:85,length:85,height:200,quantity:2,stackable:false})];
  const r=plan(rows);
  for (const rotationPermission of ['unknown','prohibited']) {
    const next=importPmcPallets({cargo:[],plan:{},locked:[],result:r,rotationPermission,
      weights:preparePmcTransfer(r).map(p=>p.knownWeight+100)});
    for (const item of next.added) for (const assignment of Object.values(item.pmc.assignments)) {
      assert.equal(assignment.rotationDegrees,0);
      assert.equal(assignment.actualPhysicalRotationPermission,'UNKNOWN');
    }
  }
});

test('P04 identical goals are deduplicated, capped candidates never surface an unfinished pass',()=>{
  const rows=[make('A',{width:40,length:50,weight:null})];
  const d=optimizePmc(rows).diagnostics;
  assert.equal(d.distinct,1);
  assert.equal(d.goals.balance,null);
  assert.equal(runPacking(rows,{},undefined,{left:0}),null);
  assert.equal(runPacking(rows).placements.length,1);
});

test('P04 original yaw, mirrored edge and unplaced count remain authoritative on numeric text input',()=>{
  const rows=[make('A',{width:'200',length:'280',height:'70',quantity:'2',weight:'85',stackable:false})];
  const r=plan(rows,{mirrored:true,maxPallets:'1'});
  assert.equal(r.summary.requestedCount,2);
  assert.equal(r.summary.placedCount,1);
  assert.equal(r.summary.unplacedCount,1);
  assert.equal(r.placements[0].orientationFace,'upright');
  assert.deepEqual(r.validationOrigin.rows,rows);
  const altered=structuredClone(r);
  altered.placements[0].x=0;
  assert.equal(evaluateCandidate({originalRows:rows,currentConfiguration:r.validationOrigin.configuration,
    result:altered,action:'transfer'}).permitted,false);
});
