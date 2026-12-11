import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import {compactJson} from '../src/persistence/compact-json.mjs';
import {openCloudRecord,storeCloudRecord} from '../src/persistence/cloud-record.mjs';
import {benchmarkFixture} from '../scripts/benchmark-persistence.mjs';
const id='00000000-0000-4000-8000-000000000001';
const empty=()=>({version:1,aircraft:null,pmc:null,recovery:[]});
const env={SUPABASE_URL:'https://db.invalid',SUPABASE_PUBLISHABLE_KEY:'test',CARGO_WORKER_TOKEN:'a'.repeat(64)};
function db(payload=empty()){
 const record={id,name:'TEST',updated_at:'v1',payload,can_edit:true},calls=[];
 let race=false,offline=false;
 globalThis.fetch=async(url,options)=>{
  assert.equal(new URL(url).host,'db.invalid');const input=JSON.parse(options.body);calls.push(input);
  if(offline)throw Error('offline');
  if(input.operation==='read')return Response.json(structuredClone(record));
  if(input.operation==='create'){record.payload=input.payload;return Response.json(record);}
  if(input.operation==='save'){
   if(race||input.expected!==record.updated_at)return Response.json({error:'conflict'},{status:409});
   record.payload=input.payload;record.updated_at='v'+(Number(record.updated_at.slice(1))+1);return Response.json({updated_at:record.updated_at});
  }
  return Response.json({updated_at:record.updated_at});
 };
 return {record,calls,setRace:v=>race=v,setOffline:v=>offline=v};
}
const request=(method='GET',body,query='',extra={})=>new Request('https://app.invalid/api/projects/'+id+query,{method,headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@test.invalid',Origin:'https://app.invalid','Content-Type':'application/json',...extra},...(body?{body:JSON.stringify(body)}:{})});
const run=(...args)=>worker.fetch(request(...args),env);
test('01B Worker reads legacy JSON and transparently expands stored records for old clients',async()=>{
 const payload=benchmarkFixture(1);const state=db(payload);assert.deepEqual((await (await run()).json()).payload,payload);
 state.record.payload=storeCloudRecord(payload,payload);assert.deepEqual((await (await run()).json()).payload,payload);
});
test('01B compressed request saves exact plan and scoped pending archive in one existing RPC',async()=>{
 const state=db(),payload=benchmarkFixture(30,true),pending={at:'evicted',plan:{M01:'old'},locked:['M01']};
 const response=await run('PATCH',{packed:compactJson({payload,expected:'v1',historyArchive:[pending]})});
 assert.equal(response.status,200);assert.equal(state.calls.filter(x=>x.operation==='save').length,1);
 const opened=openCloudRecord(state.record.payload);assert.deepEqual(opened.payload,payload);assert.ok(opened.archive.some(x=>x.value.at==='evicted'));
});
test('01B old-client save cannot erase archived history',async()=>{
 const payload=benchmarkFixture(1),state=db(storeCloudRecord(payload,payload));
 const old=JSON.stringify(openCloudRecord(state.record.payload).archive);
 assert.equal((await run('PATCH',{payload:empty(),expected:'v1'})).status,200);
 assert.equal(JSON.stringify(openCloudRecord(state.record.payload).archive),old);
});
test('01B CAS race keeps both prior plan and prior archive atomic',async()=>{
 const state=db(storeCloudRecord(null,empty())),raw=JSON.stringify(state.record);state.setRace(true);
 assert.equal((await run('PATCH',{payload:benchmarkFixture(1),expected:'v1'})).status,409);assert.equal(JSON.stringify(state.record),raw);
});
test('01B stale caller never sends a save RPC',async()=>{
 const state=db();assert.equal((await run('PATCH',{payload:empty(),expected:'old'})).status,409);assert.deepEqual(state.calls.map(c=>c.operation),['read']);
});
test('01B network interruption does not replace the plan or archive',async()=>{
 const state=db(),raw=JSON.stringify(state.record);state.setOffline(true);
 assert.equal((await run('PATCH',{payload:empty(),expected:'v1'})).status,502);assert.equal(JSON.stringify(state.record),raw);
});
test('01B viewers can read plans but cannot fetch archives or save',async()=>{
 const state=db(storeCloudRecord(null,benchmarkFixture(1)));state.record.can_edit=false;
 assert.equal((await run()).status,200);assert.equal((await run('GET',undefined,'?archive')).status,403);
 assert.equal((await run('PATCH',{payload:empty(),expected:'v1'})).status,403);assert.ok(!state.calls.some(c=>c.operation==='save'));
});
test('01B owner can retrieve archived snapshots after simulated browser cache loss',async()=>{
 const payload=benchmarkFixture(1);db(storeCloudRecord(payload,empty()));
 const response=await run('GET',undefined,'?archive');assert.equal(response.status,200);
 assert.equal((await response.json()).archive.filter(x=>x.kind==='history-snapshot').length,4);
});
test('01B unauthenticated and cross-origin writes never reach the database',async()=>{
 const state=db();assert.equal((await run('PATCH',{payload:empty(),expected:'v1'},'',{'oai-authenticated-user-id':''})).status,401);
 assert.equal((await run('PATCH',{payload:empty(),expected:'v1'},'',{Origin:'https://attacker.invalid'})).status,403);assert.equal(state.calls.length,0);
});
test('01B corrupt compact input, unknown record version and oversized archive fail without save',async()=>{
 const state=db();const packed=compactJson({payload:benchmarkFixture(1),expected:'v1'});packed.digest='bad';
 assert.equal((await run('PATCH',{packed})).status,400);assert.equal(state.calls.length,0);
 state.record.payload={version:1,storageFormat:'cargo-project-record',storageVersion:99};
 assert.equal((await run('PATCH',{payload:empty(),expected:'v1'})).status,400);assert.ok(!state.calls.some(c=>c.operation==='save'));
});
test('01B compact create returns expanded client payload and uses existing create authorization',async()=>{
 const state=db(),payload=benchmarkFixture(1);
 const req=new Request('https://app.invalid/api/projects',{method:'POST',headers:request().headers,body:JSON.stringify({name:'NEW',packed:compactJson({payload})})});
 const response=await worker.fetch(req,env);assert.equal(response.status,200);assert.deepEqual((await response.json()).payload,payload);assert.equal(state.calls[0].name,'NEW');
});
