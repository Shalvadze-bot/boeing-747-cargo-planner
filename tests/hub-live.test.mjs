import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario,sampleNames} from './hub-fixtures/scenarios.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {evaluateCandidate} from '../src/p03/candidate-gateway.mjs';
import {makePmcSnapshot,expandPmcSnapshot} from '../src/plan-history.mjs';
import {simulateTransfer} from '../src/packing/next/transfer.mjs';
import {inspectAircraft} from '../src/persistence/inspect-record.mjs';
import {preparePmcTransfer} from '../src/pmc-aircraft.mjs';
let response;
const before=globalThis.self;
globalThis.self={postMessage:x=>{response=structuredClone(x);}};
await import('../src/pmc-worker.mjs?live');
test.after(()=>{if(before===undefined)delete globalThis.self;else globalThis.self=before;});
function run(data){
  response=null;
  const original=structuredClone(data);
  self.onmessage({data});
  assert.deepEqual(data,original);assert.ok(response);
  return response;
}
test('New motor and explicit upright override differ, previous engine remains selectable',()=>{
  const s=demo('mor');
  const newer=run({...s,engine:'p04'});
  assert.equal(newer.result.engineVersion,'pmc-p15-r1');
  assert.equal(newer.result.placements.length,5);
  assert.ok(newer.result.placements.every(b=>b.h===65));
  const upright=run({...demo('mor-dik'),engine:'p04'});
  assert.ok(upright.result.placements.every(b=>b.h===180));
  const older=run({...s,engine:'v59'});
  assert.equal(older.result.engineVersion,'pmc-v59-standard-r1');
  assert.equal(newer.evaluation.validationReport.operationalApproved,false);
});
test('Legacy inputs without face permission do not acquire permission on load',()=>{
  const s=demo('mor');delete s.rows[0].orientationMode;
  const reloaded=run(s);
  assert.ok(reloaded.result.placements.length>0);
  assert.ok(reloaded.result.placements.every(b=>b.orientationFace==='upright'));
  assert.equal(reloaded.result.engineVersion,'pmc-p04-r1');
});
test('One destination per PMC unless mixed shipping is explicitly allowed',()=>{
  const {rows,config}=scenario('karma');
  const blocked=run({rows,config,engine:'p04'});
  assert.ok(blocked.error);assert.ok(!blocked.result);
  const mixed={...config,allowMixedDestinations:true};
  const a=run({rows,config:mixed,engine:'p04'});
  assert.equal(a.overview.shipments.mixed,1);
  assert.equal(a.result.placements.length,2);
  assert.equal(a.result.pallets.length,1);
  assert.ok(run({rows,config:mixed,engine:'v59'}).error);
  assert.ok(run({rows,config:mixed,strategy:'heavy_first'}).error);
  assert.throws(()=>preparePmcTransfer(a.result,rows,config));
});
test('AWB and physical coordinates survive storage, assignments and locks remain intact',()=>{
  const {rows,config}=scenario('destinasyon');
  config.allowMixedDestinations=true;
  const {result,overview}=run({rows,config,engine:'p04'});
  assert.deepEqual(overview.shipments.pallets.map(p=>p.destinations.length),[1,1]);
  const opened=expandPmcSnapshot(JSON.parse(JSON.stringify(makePmcSnapshot(result,rows,config))));
  assert.deepEqual(opened.placements,result.placements);
  assert.equal(opened.overview,undefined);
  assert.ok(evaluateCandidate({originalRows:rows,currentConfiguration:config,result:opened,action:'restore'}).permitted);
  const input={result:opened,originalRows:rows,currentConfiguration:config,weights:[620,620],cargo:[],locked:[],plan:{}};
  const first=simulateTransfer(input);
  assert.equal(first.waiting.length,0);
  const locked=Object.keys(first.plan);
  const previous=structuredClone(first);
  assert.ok(inspectAircraft({...first,locked}));
  assert.throws(()=>simulateTransfer({...input,plan:first.plan,cargo:first.cargo,locked}));
  assert.deepEqual(first,previous);
  assert.throws(()=>simulateTransfer({...input,weights:[10,620]}));
});
test('No flight simulation writes a result or silently drops cargo',()=>{
  for(const [key] of sampleNames){
    const data=run({reviewOnly:scenario(key)});
    assert.equal(data.error,undefined,key);
    assert.equal(data.operationalApproved,false);assert.equal(data.applied,false);
    assert.equal(data.transferAllowed,false);assert.equal(data.result,undefined);
    if(key==='kapasite'){
      assert.equal(data.complete,false);
      assert.ok(data.plans.length>0&&data.plans.every(p=>p.requiresOffloadApproval));
    }
  }
});
test('Long cargo takes the reserved-frame path and never transfers as a standard PMC',()=>{
  const {result}=run({...demo('uzun'),engine:'p04'});
  assert.equal(result.positionModel,'P14_RESERVED_ORIGINS');
  assert.throws(()=>preparePmcTransfer(result));
});
test('four requested objectives match their own validated geometry for grouped and ordinary cargo',()=>{
  for(const input of [demo('kutular'),scenario('destinasyon')]){
    const {rows,config}=input;
    for(const goal of ['recommended','compact','balance','count']){
      const {result,overview,evaluation}=run({rows,config,engine:'p04',goal});
      assert.ok(evaluation.permitted);
      assert.equal(overview.goal,goal);
      assert.equal(result.pallets.length,overview.goals[goal].pmcs);
      assert.equal(result.placements.length,overview.goals[goal].placed);
      assert.equal(Math.max(...result.placements.map(b=>b.z+b.h)),overview.goals[goal].height);
      assert.equal(evaluation.validationReport.operationalApproved,false);
      assert.ok(!overview.shipments?.held.length);
      const again=run({rows,config,engine:'p04',goal});
      assert.deepEqual(again.result.placements,result.placements);
    }
  }
});
test('unavailable objective never silently falls back to another plan or omits an AWB',()=>{
  const input=demo('mor');
  input.rows[0].weight='';
  for (const request of [
    {...input,engine:'p04',goal:'balance'},
    {...input,engine:'p04',goal:'unknown'},
    {...input,engine:'v59',goal:'count'},
    {...demo('uzun'),engine:'p04',goal:'compact'},
    {...scenario('karma'),engine:'p04',goal:'compact'},
  ]){
    const {result,error}=run(request);
    assert.ok(error);assert.equal(result,undefined);
  }
});
test('the lower box controls support permission, regardless of the upper row permission',()=>{
  for(const engine of ['v59','p04'])for(const base of [true,false])for(const upper of [true,false]){
    const common={height:40,allowRotation:false,orientationMode:'upright'};
    const rows=[{...common,id:'a',name:'Taban',width:210,length:290,quantity:1,weight:180,stackable:base},
      {...common,id:'b',name:'Kutu',width:90,length:90,quantity:2,weight:8,stackable:upper}];
    const {result}=run({rows,config:demo('kutular').config,engine});
    assert.equal(result.placements.length,3);
    assert.equal(result.placements.filter(b=>b.z>0).length,base?2:0);
    assert.equal(result.pallets.length,base?1:2);
  }
});
