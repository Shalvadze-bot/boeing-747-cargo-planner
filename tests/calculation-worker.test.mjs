import assert from 'node:assert/strict';
import test from 'node:test';
import {startCalculationWorker} from '../src/profiles/calculation-worker.mjs';
import site from '../worker/index.js';

function fixture(){
 const instances=[],reports=[];
 const create=()=>{
  const worker={postMessage(message){this.request=message},terminate(){this.done=true}};
  instances.push(worker);
  return worker;
 };
 const api=startCalculationWorker(create,create,'pmc',{source:'database'});
 api.onmessage=e=>reports.push(e.data);
 api.onerror=()=>reports.push('error');
 api.postMessage({rows:[1]});
 return {api,instances,reports};
}
test('a missing worker retries once, preserving original data and ignoring late messages',()=>{
 const {api,instances,reports}=fixture();
 instances[0].onerror();
 assert.equal(instances.length,2);
 assert.equal(instances[0].done,true);
 assert.equal(instances[1].request.confirmStart,false);
 assert.deepEqual(instances[1].request.input,{rows:[1]});
 instances[0].onmessage({data:'stale'});
 instances[1].onmessage({data:'ok'});
 assert.deepEqual(reports,['ok']);
 api.terminate();
});
test('no retries after startup, cancellation or a profile rejection',()=>{
 for(const kind of ['error','cancel','reject']){
  const {api,instances,reports}=fixture();
  const w=instances[0];
  w.onmessage({data:{type:'cargo-worker-ready'}});
  if(kind==='cancel')api.terminate();
  if(kind==='reject')w.onmessage({data:{error:'PMC-02'}});
  else w.onerror();
  assert.deepEqual(reports,kind==='reject'?[{error:'PMC-02'}]:kind==='cancel'?[]:['error']);
  assert.equal(instances.length,1);
  api.terminate();
 }
});
test('old tabs only recover recognized missing calculation scripts',async()=>{
 for(const name of ['profile-worker-66dkIB3F','profile-worker-D5PNpeFA','profile-worker-CHRp3s48','other']){
  const response=await site.fetch(new Request('https://example.test/assets/'+name+'.js'),{ASSETS:{fetch:async req=>
   new Response('',{status:new URL(req.url).pathname==='/assets/cargo-calculation-v1.js'?200:404})}});
  assert.equal(response.status,name==='other'?404:200);
 }
});
