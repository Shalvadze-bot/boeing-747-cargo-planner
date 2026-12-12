import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotBridge} from '../worker/pilot/bridge.mjs';
import {delta} from '../src/persistence/incremental.mjs';
import {collectSections,openCloudRecord} from '../src/persistence/cloud-record.mjs';
import worker from '../worker/index.js';

const id='00000000-0000-4000-8000-000000000012';
const empty={version:1,aircraft:null,pmc:null,recovery:[]};
const big={...empty,recovery:[{raw:'z'.repeat(1930000)}]};
const meta={id,updated_at:'a',can_edit:true,rev:0,enabled:true,legacy:false};
const env={SUPABASE_URL:'https://db.invalid',SUPABASE_PUBLISHABLE_KEY:'test',
  CARGO_WORKER_TOKEN:'abc',CARGO_SAVE_SCOPE:'all',CARGO_SPLIT_READS:'on',CARGO_NATIVE_WRITES:'on'};
function createRequest(){
  return new Request('https://app.invalid/api/projects',{method:'POST',headers:{
    Origin:'https://app.invalid','oai-authenticated-user-id':'test',
    'oai-authenticated-user-email':'test@example.invalid','Content-Type':'application/json'
  },body:JSON.stringify({name:'02L',payload:big})});
}
async function run({compatibility=false,read={},next=big}={}){
  const calls=[];
  const body=delta({payload:empty,rev:0,stamp:'0|a'},next,[{old:true}]);
  const gateway=async(op,input)=>{
    calls.push([op,input]);
    if(op==='pilot_read')return Response.json({...meta,sectionMode:input.readMode,
      sections:{payload:empty,...(compatibility?{archive:[]}:{} )},...read});
    return Response.json({updated_at:'b',receipt:{project:id,rev:1,requestId:body.requestId,stamp:'1|b',updated_at:'b'}});
  };
  const result=await pilotBridge({id,gateway,writing:true,split:true,native:!compatibility,compatibility,body});
  return {calls,result};
}
test('02L writes a plan above the old cap without resending an archive',async()=>{
  const {calls,result}=await run();
  assert.equal(result.status,200);
  assert.equal(calls[0][1].readMode,'append');
  const write=calls[1][1];
  assert.equal(write.writeMode,'append');
  assert.ok(!Object.hasOwn(write,'stored'));
  assert.deepEqual(write.sections.payload,big);
  assert.deepEqual(write.sections.archive.map(x=>x.value),[{old:true}]);
});
test('02L compatibility mode can write the same large plan',async()=>{
  const {calls,result}=await run({compatibility:true});
  assert.equal(result.status,200);
  assert.equal(calls[0][1].readMode,'edit');
  const doc=openCloudRecord(calls[1][1].stored);
  assert.deepEqual(doc.payload,big);
  assert.equal(doc.archive.length,1);
});
test('02L creates a project larger than 1.9 MB in one request',async t=>{
  let input;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    input=JSON.parse(options.body);
    return Response.json({...meta,payload:big});
  });
  const r=await worker.fetch(createRequest(),env);
  assert.equal(r.status,200);
  assert.equal(input.operation,'pilot_write');
  assert.equal(input.payload.writeMode,'create');
  assert.deepEqual(input.payload.sections,{payload:big,archive:[]});
  assert.deepEqual((await r.json()).pilot,{rev:0,stamp:'0|a'});
});
test('02L will not downgrade to a whole-record write on configuration mismatch',async()=>{
  const r=await worker.fetch(createRequest(),{...env,CARGO_SPLIT_READS:'off'});
  assert.equal(r.status,503);
});
test('02L checks edit rights, version and response format before writing',async()=>{
  for(const [read,status] of [[{can_edit:false},403],[{rev:1},409],[{sectionMode:'edit'},502]]){
    const {calls,result}=await run({read,next:empty});
    assert.equal(calls.length,1);
    assert.equal(result.status,status);
  }
});
test('02L preserves the first legacy plan and deduplicates history candidates',()=>{
  const snapshot={at:'previous',locked:['X'],plan:{X:'PAL'}};
  const doc=collectSections(empty,empty,[snapshot,snapshot]);
  assert.deepEqual(doc.archive.map(x=>x.kind),['legacy-payload','history-snapshot']);
  assert.deepEqual(doc.archive.map(x=>x.value),[empty,snapshot]);
});
