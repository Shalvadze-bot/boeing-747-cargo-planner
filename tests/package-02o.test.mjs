import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {MemoryStorage,historyAtSize} from './compatibility/fixtures/build.mjs';
import {writeHistory,readHistory,PLAN_HISTORY_KEY} from '../src/plan-history.mjs';
import {CACHE_PROJECT} from '../src/persistence/local-cache.mjs';
import {CLOUD_HISTORY_BYTES,MAX_UPLOAD_BYTES,PART_BYTES,SINGLE_BYTES,byteSize,submitPlan,digest} from '../src/persistence/multipart.mjs';
import {savePilot,resume} from '../src/persistence/pilot.mjs';
import {receivePart} from '../worker/receive-part.mjs';

const project=randomUUID();
const bodyAt=n=>({payload:'x'.repeat(n-byteSize({payload:''}))});
const env={SUPABASE_URL:'https://example.invalid',CARGO_WORKER_TOKEN:'dummy'};
const collect=async value=>{
  const parts=[];
  const response=await submitPlan(async(path,{body,method})=>{
    assert.equal(method,'POST');
    assert.equal(path,'');
    if(!body.upload)return body;
    const {index,batch}=body.upload;
    assert.ok(byteSize(body)<SINGLE_BYTES);
    parts.push(body.upload);
    return index<0?'saved':{accepted:index,batch};
  },'','POST',value);
  return {response,parts};
};

test('02-O small requests stay intact and larger ones split on byte boundaries',async()=>{
  for(const n of [SINGLE_BYTES-1,SINGLE_BYTES,SINGLE_BYTES+1,1999999,2000000,2000001,MAX_UPLOAD_BYTES]){
    const value=bodyAt(n),{response,parts}=await collect(value);
    if(n<=SINGLE_BYTES){assert.deepEqual(response,value);assert.equal(parts.length,0);continue;}
    assert.equal(response,'saved');
    const last=parts.pop();
    assert.equal(last.index,-1);
    assert.equal(parts.length,Math.ceil(n/PART_BYTES));
    const data=Buffer.concat(parts.map((part,i)=>{
      assert.equal(part.index,i);assert.equal(part.bytes,n);
      assert.equal(part.batch,last.batch);assert.equal(part.sha,last.sha);
      return Buffer.from(part.data,'base64');
    }));
    assert.equal(await digest(data),last.sha);
    assert.deepEqual(JSON.parse(data.toString()),value);
  }
  await assert.rejects(collect(bodyAt(MAX_UPLOAD_BYTES+1)),e=>e.status===413);
});

test('02-O Unicode survives a multibyte split and the Worker verifies all bytes',async t=>{
  const value={payload:{note:'x'.repeat(PART_BYTES-22)+'🚚Ç中'.repeat(120000)}};
  const {parts}=await collect(value);
  const final=parts.pop();
  const raw=Buffer.concat(parts.map(p=>Buffer.from(p.data,'base64'))).toString();
  assert.deepEqual(JSON.parse(raw),value);
  let response=raw;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.pathname,'/functions/v1/cargo-upload');
    const input=JSON.parse(options.body);
    assert.equal(input.site_owner,'owner');
    assert.equal(input.project_id,null);
    return Response.json({raw:response});
  });
  assert.deepEqual((await receivePart(final,env,'owner',null)).body,value);
  response=raw.replace('x','y');
  assert.equal((await receivePart(final,env,'owner',null)).status,502);
});

test('02-O invalid or mismatched requests cannot be finalized',async t=>{
  const {parts}=await collect(bodyAt(900000));
  const first=parts[0],last=parts.at(-1);
  const f=t.mock.method(globalThis,'fetch',async()=>Response.json({raw:'{}'}));
  for(const change of [{data:''},{batch:'x'},{sha:'bad'},{index:-2},{index:2},{bytes:MAX_UPLOAD_BYTES+1}]){
    assert.equal((await receivePart({...first,...change},env,'owner',project)).status,400);
  }
  assert.equal(f.mock.callCount(),0);
  assert.equal((await receivePart(last,env,'owner',project)).status,502);
  let calls=0;
  await assert.rejects(submitPlan(async()=>{calls++;return {accepted:0,batch:'other'}},'','POST',bodyAt(900000)));
  assert.equal(calls,1);
});

test('02-O large bound history round-trips with previous local format and strict upper bound',()=>{
  const storage=new MemoryStorage({[CACHE_PROJECT]:project});
  for(const n of [819999,820000,820001,921196,CLOUD_HISTORY_BYTES-1,CLOUD_HISTORY_BYTES]){
    const h=historyAtSize(n);
    writeHistory(()=>h,storage);
    assert.equal(Buffer.byteLength(storage.getItem(PLAN_HISTORY_KEY)),n);
    assert.deepEqual(readHistory(storage),h);
  }
  const before=storage.dump();
  assert.throws(()=>writeHistory(()=>historyAtSize(CLOUD_HISTORY_BYTES+1),storage),/sığmadı/);
  assert.deepEqual(storage.dump(),before);
});

test('02-O interrupted upload keeps durable original request ID and retries safely',async()=>{
  const local=new MemoryStorage(),base={version:1,pmc:null,aircraft:null,recovery:[]};
  const state={id:project,pilot:{rev:0,stamp:'0|first'},basePayload:base};
  const updated={...base,recovery:[{text:'x'.repeat(2100000)}]};
  let interrupted=false,finals=0,batch;
  const request=async(p,{method,body}={})=>{
    if(!method)return {payload:updated};
    if(!batch)batch=body.upload.batch;
    assert.equal(body.upload.batch,batch);
    if(body.upload.index===1&&!interrupted){interrupted=true;throw Error('offline');}
    if(body.upload.index>=0)return {batch,accepted:body.upload.index};
    finals++;
    return {updated_at:'next',receipt:{requestId:batch,project,rev:1,stamp:'1|next'}};
  };
  await assert.rejects(savePilot(state,updated,[],local,request,()=>{}),/offline/);
  assert.equal(finals,0);assert.equal(Object.keys(local.dump()).length,1);
  assert.deepEqual(await resume({...state,can_edit:true},local,request),{payload:updated});
  assert.equal(finals,1);assert.deepEqual(local.dump(),{});
});

test('02-O session change blocks the next part, including commit',async()=>{
  let calls=0;
  await assert.rejects(submitPlan(async(p,{body})=>{
    calls++;return {batch:body.upload.batch,accepted:body.upload.index};
  },'','POST',bodyAt(900000),()=>{if(calls===2)throw Error('stale')}),/stale/);
  assert.equal(calls,2);
});
