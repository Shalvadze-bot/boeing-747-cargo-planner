import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotBridge,readSections} from '../worker/pilot/bridge.mjs';
import {delta} from '../src/persistence/incremental.mjs';
import {storeCloudRecord,openCloudRecord} from '../src/persistence/cloud-record.mjs';

const id='00000000-0000-4000-8000-000000000005';
const payload={version:1,pmc:null,aircraft:null,recovery:[],optimizationHistory:{version:1,pmc:[],aircraft:[]}};
const entry={at:'previous',locked:['L1'],plan:{R1:'one'}};
const {archive}=openCloudRecord(storeCloudRecord(null,payload,[entry]));
const info={id,enabled:true,rev:0,updated_at:'a',can_edit:true};
function load(mode,sections,overrides={}){
  return {sectionMode:mode,sections,legacy:false,...info,...overrides};
}
test('02-J opens ordinary records without requesting archive or exposing internal fields',async()=>{
  let request;
  const gateway=async(op,q)=>{
    request=[op,q];
    return Response.json(load('plan',{payload}));
  };
  const result=await pilotBridge({id,split:true,gateway});
  assert.deepEqual(request,['pilot_read',{readMode:'plan'}]);
  assert.deepEqual(result,{status:200,data:{id,updated_at:'a',can_edit:true,payload,pilot:{rev:0,stamp:'0|a'}}});
});
test('02-J write merges a delta with the independent history and produces a V53 restore copy',async()=>{
  const next={...payload,recovery:[{raw:'preserve'}]};
  const body=delta({payload,rev:0,stamp:'0|a'},next);
  const calls=[];
  const gateway=async(op,q)=>{
    calls.push([op,q]);
    if(op==='pilot_read')return Response.json(load('edit',{payload,archive}));
    return Response.json({updated_at:'b',receipt:{project:id,requestId:body.requestId,rev:1,updated_at:'b',stamp:'1|b'}});
  };
  const result=await pilotBridge({id,split:true,gateway,body,writing:true});
  assert.equal(result.status,200);
  assert.equal(calls[0][1].readMode,'edit');
  assert.equal(calls[1][0],'pilot_write');
  const copy=openCloudRecord(calls[1][1].stored);
  assert.deepEqual(copy.payload,next);
  assert.deepEqual(copy.archive,archive);
});
test('02-K archive is requested separately and limited to owners',async()=>{
  let request;
  const get=can_edit=>pilotBridge({id,split:true,archive:true,gateway:async(op,q)=>{
    request=q;
    return Response.json(load('archive',{archive},{can_edit}));
  }});
  assert.deepEqual((await get(true)).data,{id,updated_at:'a',archive});
  assert.deepEqual(request,{readMode:'archive'});
  assert.equal((await get(false)).status,403);
});
test('02-K incomplete, damaged and mixed projections fail closed',()=>{
  assert.throws(()=>readSections(load('edit',{payload}),'edit'));
  assert.throws(()=>readSections(load('archive',{archive:[{...archive[0],value:{}}]}),'archive'));
  assert.throws(()=>readSections(load('plan',{payload,archive}),'plan'));
  assert.throws(()=>readSections(load('plan',{payload}),'edit'));
});
test('02-K first change to legacy data retains the entire original in the archive',()=>{
  const {previous}=readSections(load('edit',{payload,archive:[]},{legacy:true}),'edit');
  const restored=openCloudRecord(storeCloudRecord(previous,{...payload,recovery:[{}]}));
  assert.equal(restored.archive[0].kind,'legacy-payload');
  assert.deepEqual(restored.archive[0].value,payload);
});
test('02-J rollback leaves the V53 protocol unchanged',async()=>{
  const original=storeCloudRecord(null,payload,[entry]);
  let request;
  const result=await pilotBridge({id,archive:true,gateway:async(op,q)=>{
    request=q;return Response.json({...info,payload:original});
  }});
  assert.deepEqual(request,{});
  assert.deepEqual(result.data.archive,archive);
});
