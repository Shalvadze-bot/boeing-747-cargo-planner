import test from 'node:test';
import assert from 'node:assert/strict';
import {compactJson,expandJson,COMPACT_FORMAT} from '../src/persistence/compact-json.mjs';
import {storeCloudRecord,openCloudRecord} from '../src/persistence/cloud-record.mjs';
import {readHistory,writeHistory,PLAN_HISTORY_KEY} from '../src/plan-history.mjs';
import {CACHE_PROJECT} from '../src/persistence/local-cache.mjs';
import {readArchive} from '../src/persistence/archive.mjs';
import {benchmarkFixture,measurements} from '../scripts/benchmark-persistence.mjs';
const memory=(value={})=>{const map=new Map(Object.entries(value));return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};};
const empty=()=>({version:1,aircraft:null,pmc:null,recovery:[]});
const snapshot=i=>({at:String(i),plan:{M01:'cargo-'+i},locked:['M01'],profile:{id:'historic',revision:i}});
const history=i=>({version:1,pmc:[],aircraft:[snapshot(i)],currentPmc:null});
test('01B actual engine outputs at 1/10/30 PMC round-trip exactly with at least 60% history reduction',()=>{
 for(const r of measurements())assert.ok(r.historyReductionPercent>=60,JSON.stringify(r));
});
test('01B dictionary preserves unknown fields, Unicode, reference-like keys and object independence',()=>{
 const shared=JSON.parse('{"__proto__":{"keep":"原文"},"constructor":"retain","data":"'+'x'.repeat(200)+'"}');
 const source={one:shared,two:structuredClone(shared),nil:null,values:[false,true,0,-1.5,'ö','[0,1]'],unknown:{format:'future'}};
 const packed=compactJson(source);assert.equal(packed.format,COMPACT_FORMAT);
 const decoded=expandJson(packed);assert.deepEqual(decoded,source);decoded.one.data='changed';assert.equal(decoded.two.data,source.two.data);assert.equal({}.keep,undefined);
});
test('01B randomized nested JSON round-trips without aliasing or field loss',()=>{
 let seed=41;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
 for(let i=0;i<50;i++){const obj={n:rand(),s:'ş'+String(rand()).repeat(20),a:[null,rand()>0.5,{value:rand()}]};const input={x:obj,y:structuredClone(obj),future:{tag:i}};assert.deepEqual(expandJson(compactJson(input)),input);}
});
test('01B corrupt, cyclic, unknown-version and out-of-range dictionary references are rejected',()=>{
 const p=compactJson({a:'x'.repeat(1000),b:'x'.repeat(1000)});
 for(const mutate of [v=>v.digest='0'.repeat(64),v=>v.version=99,v=>v.root=[0,9999],v=>{v.root=[0,0];v.entries[0]=[0,0];},v=>v.bytes=8_000_001]){const x=structuredClone(p);mutate(x);assert.throws(()=>expandJson(x));}
});
test('01B local history retains three visible entries and rereads compact storage exactly',()=>{
 const payload=benchmarkFixture(30,true),s=memory({[PLAN_HISTORY_KEY]:JSON.stringify(payload.optimizationHistory),[CACHE_PROJECT]:'A'});
 const next=writeHistory(h=>({...h,pmc:[{...h.currentPmc,at:'new'},...h.pmc]}),s);
 assert.equal(next.pmc.length,3);assert.deepEqual(readHistory(s),next);assert.equal(JSON.parse(s.getItem(PLAN_HISTORY_KEY)).format,COMPACT_FORMAT);
 assert.ok(readArchive(s).every(r=>r.projectId==='A'));
});
test('01B stale compact history and corrupt dictionary cannot overwrite the stored original',()=>{
 const s=memory(),next=writeHistory(()=>benchmarkFixture(1).optimizationHistory,s),raw=s.getItem(PLAN_HISTORY_KEY);
 assert.throws(()=>writeHistory(h=>h,s,'stale'),e=>e.code==='STALE');assert.equal(s.getItem(PLAN_HISTORY_KEY),raw);
 const broken=JSON.parse(raw);broken.digest='broken';s.setItem(PLAN_HISTORY_KEY,JSON.stringify(broken));
 assert.throws(()=>writeHistory(()=>next,s));assert.equal(s.getItem(PLAN_HISTORY_KEY),JSON.stringify(broken));
});
test('01B formerly oversized repeated history fits without discarding snapshots',()=>{
 const snap={at:'now',data:'x'.repeat(300000)},h={version:1,aircraft:[],pmc:[snap,{...snap,at:'before'}, {...snap,at:'older'}],currentPmc:snap};
 const s=memory();writeHistory(()=>h,s);assert.equal(readHistory(s).pmc.length,3);assert.deepEqual(readHistory(s),h);assert.ok(s.getItem(PLAN_HISTORY_KEY).length<820000);
});
test('01B legacy payload is retained before conversion and remains exportable for rollback',()=>{
 const original={...empty(),optimizationHistory:history(1),future:{raw:'keep'}};
 const stored=storeCloudRecord(original,{...original,optimizationHistory:history(2)}),opened=openCloudRecord(stored);
 assert.deepEqual(opened.archive.find(x=>x.kind==='legacy-payload').value,original);
 assert.deepEqual(opened.payload.optimizationHistory,history(2));assert.deepEqual(original.optimizationHistory,history(1));
});
test('01B eight cloud saves retain all old snapshots without expanding the three visible slots',()=>{
 let stored={...empty(),optimizationHistory:history(0)};
 for(let i=1;i<=8;i++)stored=storeCloudRecord(stored,{...empty(),optimizationHistory:history(i)});
 const data=openCloudRecord(stored);assert.equal(data.archive.filter(x=>x.kind==='history-snapshot').length,9);
 assert.deepEqual(data.payload.optimizationHistory.aircraft,[snapshot(8)]);
 const repeat=storeCloudRecord(stored,data.payload);assert.deepEqual(repeat,stored);
});
test('01B pending locally evicted snapshots survive remote storage and fresh device reads',()=>{
 const source={...empty(),optimizationHistory:history(10)};
 const stored=JSON.parse(JSON.stringify(storeCloudRecord(source,source,[snapshot(4),snapshot(5)])));
 assert.ok(openCloudRecord(stored).archive.some(e=>e.value.at==='4'));
 assert.ok(openCloudRecord(stored).archive.some(e=>e.value.at==='5'));
});
test('01B tampered cloud archive IDs fail closed; the original document remains untouched',()=>{
 const stored=storeCloudRecord(null,{...empty(),optimizationHistory:history(1)});
 const document=expandJson(stored.document);document.archive[0].id='forged';stored.document=document;
 const original=JSON.stringify(stored);assert.throws(()=>storeCloudRecord(stored,empty()));assert.equal(JSON.stringify(stored),original);
});
test('01B archive capacity refusal preserves the prior plan',()=>{
 const stored=storeCloudRecord(null,empty()),before=JSON.stringify(stored);
 assert.throws(()=>storeCloudRecord(stored,empty(),[{at:'huge',data:'x'.repeat(8_000_001)}]),e=>e.status===413);
 assert.equal(JSON.stringify(stored),before);
});
