import test from 'node:test';
import assert from 'node:assert/strict';
import {AIRCRAFT_STORE,readAircraftState,saveAircraftState} from '../src/demo-recovery.mjs';
import {PLAN_HISTORY_KEY,readHistory,writeHistory,expandPmcSnapshot} from '../src/plan-history.mjs';
import {readArchive,persistArchive,assertToken,ARCHIVE_INDEX} from '../src/persistence/archive.mjs';
import {CACHE_KEYS,CACHE_SESSION,replaceCache,recoverCache,assertCacheSession,readJson} from '../src/persistence/local-cache.mjs';
import {withLocalWriteLock} from '../src/persistence/write-lock.mjs';
import {initialCargo,initialPlan} from '../src/engine.mjs';
const memory=(entries={})=>{const map=new Map(Object.entries(entries));return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};};
const history=()=>({version:1,pmc:[],aircraft:[],currentPmc:null});
const state=()=>({cargo:structuredClone(initialCargo),plan:{...initialPlan},locked:['M07']});

test('01A invalid aircraft opens with exact historic positions and locks; autosave refuses replacement',()=>{
 const data=state();data.plan.UNKNOWN=data.cargo[0].id;data.locked.push('UNKNOWN');data.extra={source:'legacy'};
 const raw=JSON.stringify(data,null,2),s=memory({[AIRCRAFT_STORE]:raw});
 const loaded=readAircraftState(s);assert.equal(loaded.readOnly,true);assert.deepEqual(loaded.plan,data.plan);assert.deepEqual(loaded.locked,data.locked);
 assert.throws(()=>saveAircraftState(s,{cargo:data.cargo,plan:{},locked:[]},raw),/üzerine yazılamaz/);assert.equal(s.getItem(AIRCRAFT_STORE),raw);
});
test('01A corrupt aircraft is preserved and never replaced with demos',()=>{
 const s=memory({[AIRCRAFT_STORE]:'{corrupt'}),r=readAircraftState(s);
 assert.equal(r.readOnly,true);assert.deepEqual(r.cargo,[]);assert.equal(r.originalRaw,'{corrupt');assert.equal(s.getItem(AIRCRAFT_STORE),'{corrupt');
});
test('01A valid aircraft save/reload preserves coordinates, locks and unknown extension fields',()=>{
 const data={...state(),future:{units:'mm',note:'保留'}},raw=JSON.stringify(data),s=memory({[AIRCRAFT_STORE]:raw});
 const loaded=readAircraftState(s);assert.equal(loaded.readOnly,undefined);
 saveAircraftState(s,{...loaded,locked:['M07','M03']},raw);
 assert.deepEqual(readAircraftState(s).future,data.future);assert.deepEqual(readAircraftState(s).plan,data.plan);
 assert.deepEqual(readAircraftState(s).locked,['M07','M03']);
});
test('01A corrupt or future history refuses overwrite and archives exact original bytes',()=>{
 for(const raw of ['{broken','{"version":99,"keep":"原"}']){
  const s=memory({[PLAN_HISTORY_KEY]:raw});assert.deepEqual(readHistory(s),history());
  assert.throws(()=>writeHistory(()=>history(),s));assert.equal(s.getItem(PLAN_HISTORY_KEY),raw);assert.equal(readArchive(s)[0].raw,raw);
 }
});
test('01A fourth and later history records are retained in immutable archive',()=>{
 const entries=Array.from({length:5},(_,i)=>({at:String(i),plan:{M01:'P'+i}}));
 const s=memory({[PLAN_HISTORY_KEY]:JSON.stringify({...history(),aircraft:entries})});
 const next=writeHistory(h=>({...h,aircraft:[{at:'new'},...h.aircraft]}),s);
 assert.equal(next.aircraft.length,3);
 const archived=readArchive(s).map(r=>JSON.parse(r.raw));for(const e of entries.slice(2))assert.ok(archived.some(r=>r.at===e.at));
});
test('01A a displaced current PMC snapshot is recoverable',()=>{
 const old={at:'original',result:{placements:[{x:8.5,y:8.5,z:0}],geometryProfile:{id:'old',revision:7}}};
 const s=memory({[PLAN_HISTORY_KEY]:JSON.stringify({...history(),currentPmc:old})});
 writeHistory(h=>({...h,currentPmc:{at:'new'}}),s);assert.deepEqual(JSON.parse(readArchive(s)[0].raw),old);
});
test('01A oversized history refuses save without deleting previous history or other keys',()=>{
 const raw=JSON.stringify(history()),s=memory({[PLAN_HISTORY_KEY]:raw,other:'keep'}),before=[...s.map];
 assert.throws(()=>writeHistory(h=>({...h,currentPmc:{data:'x'.repeat(921196)}}),s),/sığmadı/);assert.deepEqual([...s.map],before);
});
test('01A archive quota prevents history eviction, keeping previous history intact',()=>{
 const raw=JSON.stringify({...history(),aircraft:[{at:1},{at:2},{at:3}]}),s=memory({[PLAN_HISTORY_KEY]:raw});
 s.setItem=()=>{throw Error('quota');};assert.throws(()=>writeHistory(h=>({...h,aircraft:[{at:4},...h.aircraft]}),s),/quota/);assert.equal(s.getItem(PLAN_HISTORY_KEY),raw);
});
test('01A stale history token cannot remove another tab history',()=>{
 const s=memory({[PLAN_HISTORY_KEY]:JSON.stringify(history())}),token=s.getItem(PLAN_HISTORY_KEY);
 s.setItem(PLAN_HISTORY_KEY,JSON.stringify({...history(),aircraft:[{at:'new'}]}));const before=[...s.map];
 assert.throws(()=>writeHistory(h=>({...h,aircraft:[]}),s,token),e=>e.code==='STALE');assert.deepEqual([...s.map],before);
});
test('01A history update receives an isolated copy',()=>{
 const original={...history(),currentPmc:{result:{placements:[{id:'a',x:1}],pallets:[{items:['a']}]}}};
 const snap=original.currentPmc,expanded=expandPmcSnapshot(snap);expanded.placements[0].x=2;assert.equal(snap.result.placements[0].x,1);
});
test('01A cache switching preserves previous raw records separately from bounded history',()=>{
 const old=' {"version":99,"keep":true} ',s=memory({'cargo-pmc-v1':old,unrelated:'KEEP'});
 replaceCache(s,{'cargo-pmc-v1':'{"version":1}',[CACHE_SESSION]:'new'});
 assert.equal(s.getItem('unrelated'),'KEEP');assert.equal(JSON.parse(readArchive(s)[0].raw)[0][1],old);
 assert.throws(()=>assertCacheSession(s,'old'),e=>e.code==='STALE');
});
test('01A interrupted cache hydration rolls back every key, including locks and history',()=>{
 const original={ [AIRCRAFT_STORE]:JSON.stringify(state()),'cargo-pmc-v1':'{"old":true}',[PLAN_HISTORY_KEY]:JSON.stringify(history()),[CACHE_SESSION]:'old'};
 for(let failAt=1;failAt<=13;failAt++){
  const s=memory(original),set=s.setItem,del=s.removeItem;let n=0;
  s.setItem=(k,v)=>{if(++n===failAt)throw Error('interrupted');return set(k,v);};
  s.removeItem=k=>{if(++n===failAt)throw Error('interrupted');return del(k);};
  let failed=false;try{replaceCache(s,{[AIRCRAFT_STORE]:'{"new":true}',[CACHE_SESSION]:'new'});}catch{failed=true;}
  s.setItem=set;s.removeItem=del;recoverCache(s);
  // A committed transaction whose cleanup failed is allowed to be wholly new.
  if(failed&&s.getItem(CACHE_SESSION)==='old')for(const k of CACHE_KEYS)assert.equal(s.getItem(k),original[k]??null);
  else {assert.equal(s.getItem(CACHE_SESSION),'new');assert.equal(s.getItem(AIRCRAFT_STORE),'{"new":true}');}
 }
});
test('01A malformed cache record blocks payload serialization instead of becoming null',()=>{
 const s=memory({'cargo-pmc-v1':'{broken'});assert.throws(()=>readJson(s,'cargo-pmc-v1'),/Özgün|özgün/);assert.equal(s.getItem('cargo-pmc-v1'),'{broken');
});
test('01A staged archive writes are invisible after simulated interruption',()=>{
 const s=memory();persistArchive(s,[{id:'first',kind:'aircraft',raw:'ORIGINAL'}]);
 const set=s.setItem;s.setItem=(k,v)=>{if(k===ARCHIVE_INDEX)throw Error('crash');set(k,v);};
 assert.throws(()=>persistArchive(s,[{id:'second',kind:'aircraft',raw:'NEW'}]));assert.deepEqual(readArchive(s),[{id:'first',kind:'aircraft',raw:'ORIGINAL'}]);
});
test('01A exclusive browser lock serializes two tabs; stale second writer is rejected',async()=>{
 const old=globalThis.window;let pending=Promise.resolve();globalThis.window={navigator:{locks:{request:(_n,_o,fn)=>{const p=pending.then(fn);pending=p.catch(()=>{});return p;}}}};
 try{const s=memory({x:'old'}),out=await Promise.allSettled([withLocalWriteLock(()=>{assertToken(s,'x','old');s.setItem('x','first');}),withLocalWriteLock(()=>{assertToken(s,'x','old');s.setItem('x','second');})]);
 assert.equal(out[0].status,'fulfilled');assert.equal(out[1].reason.code,'STALE');assert.equal(s.getItem('x'),'first');}finally{globalThis.window=old;}
});
test('01A unavailable exclusive lock fails without writing',async()=>{
 const old=globalThis.window;globalThis.window={navigator:{}};try{await assert.rejects(withLocalWriteLock(()=>assert.fail('write')),/kilidi/);}finally{globalThis.window=old;}
});

test('01A malformed aircraft rows cannot crash rendering and exact original remains recoverable',()=>{
 const raw=JSON.stringify({cargo:[{id:'unknown'}],plan:{M01:'unknown'},locked:['M01']}),s=memory({[AIRCRAFT_STORE]:raw});
 const r=readAircraftState(s);assert.equal(r.readOnly,true);assert.deepEqual(r.cargo,[]);assert.equal(r.originalRaw,raw);assert.deepEqual(r.plan,{M01:'unknown'});
});
