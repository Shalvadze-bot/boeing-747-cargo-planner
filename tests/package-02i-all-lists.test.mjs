import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import {encode,decode} from '../worker/pilot/codec.mjs';
import {cargoDigest} from '../src/persistence/cargo-identity.mjs';

const id='00000000-0000-4000-8000-000000000002';
const env={SUPABASE_URL:'https://db.invalid',SUPABASE_PUBLISHABLE_KEY:'test',
  CARGO_WORKER_TOKEN:'x',CARGO_SAVE_SCOPE:'all',CARGO_PILOT_PROJECT:id.replace(/2$/,'1')};
const payload={version:1,pmc:null,aircraft:null,recovery:[]};
const record={id,updated_at:'insert',can_edit:true,payload};
async function request(t,config,response,body){
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push(JSON.parse(options.body).operation);
    return Response.json(response);
  });
  const req=new Request('https://app.invalid/api/projects'+(body?'':'/'+id),{
    method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
    headers:{'Content-Type':'application/json',Origin:'https://app.invalid',
      'oai-authenticated-user-id':'test','oai-authenticated-user-email':'test@example.invalid'}
  });
  const result=await worker.fetch(req,config);
  assert.equal(result.status,200);
  return {data:await result.json(),calls};
}
test('02I enables ordinary existing projects from revision zero',async t=>{
  const {calls,data}=await request(t,env,{...record,rev:0,enabled:true});
  assert.deepEqual(calls,['pilot_read']);
  assert.deepEqual(data.pilot,{rev:0,stamp:'0|insert'});
  assert.deepEqual(data.payload,payload);
});
test('02I starts new projects in the same session',async t=>{
  const {calls,data}=await request(t,env,record,{name:'new',payload});
  assert.deepEqual(calls,['create']);
  assert.deepEqual(data.pilot,{rev:0,stamp:'0|insert'});
});
test('02I viewers do not receive an edit marker',async t=>{
  const {data}=await request(t,env,{...record,can_edit:false,rev:0,enabled:false});
  assert.equal(data.pilot,undefined);
  assert.equal(data.can_edit,false);
});
test('02I legacy switch also disables the pilot without modifying data',async t=>{
  const {data,calls}=await request(t,{...env,CARGO_SAVE_SCOPE:'legacy',CARGO_PILOT_PROJECT:id},record);
  assert.deepEqual(calls,['read']);
  assert.deepEqual(data,record);
});
test('02I drafts retain the previous plan separately until repacking',()=>{
  const rows=[{id:'K01',length:110,width:80,height:70,quantity:1,weight:''}];
  const currentPmc={cargoKey:cargoDigest(rows),manifest:rows,config:{},result:{placements:[],pallets:[]}};
  for(const width of ['','75']){
    const draft={...payload,pmc:{version:1,rows:[{...rows[0],width}],config:{}},
      optimizationHistory:{version:1,currentPmc,pmc:[],aircraft:[]}};
    const encoded=encode(draft,id,1);
    assert.equal(encoded.pieces.length,width===''?0:1);
    assert.equal(encoded.placements.length,0);
    assert.deepEqual(decode(encoded,id,1).stored,draft);
    const stale=structuredClone(draft);
    stale.optimizationHistory.currentPmc.manifest[0].length=120;
    assert.throws(()=>encode(stale,id,1),/manifest mismatch/);
  }
});
