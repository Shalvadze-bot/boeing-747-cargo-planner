import test from 'node:test';
import assert from 'node:assert/strict';
import * as cache from '../src/persistence/local-cache.mjs';
import {canonicalHash} from '../src/profiles/profile-hash.mjs';
import {preserveRaw,readArchive} from '../src/persistence/archive.mjs';
import {MemoryStorage} from './compatibility/fixtures/build.mjs';

const journal='cargo-cache-transaction-v1',air='cargo-demo-a330-v1',pmc='cargo-pmc-v1',hist='cargo-optimization-history-v1';
const {CACHE_PROJECT:project,CACHE_SESSION:session}=cache;
const full=(id,n=250000)=>({[air]:JSON.stringify({plan:{KMR:'PAL-02'},locked:['M01','M15'],id,data:'ü'.repeat(n)}),
  [hist]:JSON.stringify({version:1,aircraft:[id]}),[pmc]:' {"extra":"'+id+'"} ',
  [session]:'session-'+id,[project]:id,'cargo-cloud-owner-id':'sites'});
function backup(){
  const map=new Map();
  async function save(raw,projectId){
    const copy={version:1,kind:'cache',projectId,raw};
    const key=canonicalHash(JSON.stringify(copy));map.set(key,copy);return key;
  }
  return {map,save,load:async key=>map.get(key)};
}
const bytes=o=>Object.entries(o).reduce((n,[k,v])=>n+k.length+v.length,0);
function quota(store,free) {
  const set=store.setItem.bind(store),limit=bytes(store.dump())+free,attempts=[];
  store.setItem=(k,v)=>{
    if(k===journal)attempts.push(JSON.parse(v));
    if(bytes({...store.dump(),[k]:v})>limit)throw new DOMException(k+' exceeded the quota','QuotaExceededError');
    set(k,v);
  };
  return attempts;
}

test('cloud open at quota reuses verified immutable backup without duplicating the working copy',async()=>{
  const before=full('A'),after=full('B'),store=new MemoryStorage(before),db=backup();
  const attempts=quota(store,700);
  await cache.replaceCloudCache(store,after,db.save);
  assert.deepEqual(store.dump(),after);
  assert.deepEqual(attempts.map(a=>a.version),[1,2]);
  assert.ok(JSON.stringify(attempts.at(-1)).length<500);
  assert.equal(db.map.size,1);
  const prior=Object.fromEntries(JSON.parse([...db.map.values()][0].raw));
  assert.equal(prior[air],before[air]);assert.equal(prior[hist],before[hist]);assert.equal(prior[pmc],before[pmc]);
});

test('an interrupted small journal restores exact pre-switch bytes, including removed and new keys',async()=>{
  const before=full('A',12000),db=backup(),after=full('B',11800);
  before['cargo-demo-v1']='exact old';
  after['cargo-demo-recovery-v1']='new recovery';
  const makeCrash=async()=>{
    const store=new MemoryStorage(before);
    quota(store,720);
    const remove=store.removeItem.bind(store);
    let crash;
    store.removeItem=k=>{if(k===journal)crash=store.dump();remove(k);};
    await cache.replaceCloudCache(store,after,db.save);
    assert.equal(JSON.parse(crash[journal]).version,2);
    return new MemoryStorage(crash);
  };
  const interrupted=await makeCrash();
  assert.throws(()=>cache.assertCacheReady(interrupted));
  assert.throws(()=>cache.recoverCache(interrupted));
  await cache.recoverCloudCache(interrupted,db.load);
  assert.deepEqual(interrupted.dump(),before);
  const restart=await makeCrash();
  const set=restart.setItem.bind(restart);
  restart.setItem=(k,v)=>{if(k===air)throw Error('second interruption');set(k,v);};
  await assert.rejects(cache.recoverCloudCache(restart,db.load));
  assert.ok(restart.getItem(journal));
  restart.setItem=set;
  await cache.recoverCloudCache(restart,db.load);
  assert.deepEqual(restart.dump(),before);

  for(const mode of ['none','badRaw','badProject','badHeader','stale','changedMarker']){
    const damaged=await makeCrash();
    if(mode==='badHeader'){
      const marker=JSON.parse(damaged.getItem(journal));marker.meta[1]='another session';
      damaged.setItem(journal,JSON.stringify(marker));
    }
    const original=damaged.dump();
    await assert.rejects(cache.recoverCloudCache(damaged,async key=>{
      const r=await db.load(key);
      if(mode==='none')return;
      if(mode==='badRaw')return {...r,raw:JSON.stringify([[air,'different']])};
      if(mode==='badProject')return {...r,projectId:'X'};
      if(mode==='stale'){damaged.setItem(air,'newer');original[air]='newer';}
      if(mode==='changedMarker'){damaged.setItem(journal,'{}');original[journal]='{}';}
      return r;
    }));
    assert.deepEqual(damaged.dump(),original);
  }
});

test('archive-backed recovery stays independent of IndexedDB and preserves unrelated local data',async()=>{
  const before=full('X',4600),after=full('Y',4400),store=new MemoryStorage({...before,unrelated:'private'});
  const raw=JSON.stringify(cache.CACHE_KEYS.filter(k=>[air,pmc,hist].includes(k)).map(k=>[k,before[k]]));
  preserveRaw(store,'cache',raw);
  const original=store.dump(),archive=readArchive(store);
  const attempts=quota(store,800);
  const remove=store.removeItem.bind(store);
  let snapshot;
  store.removeItem=k=>{if(k===journal)snapshot=store.dump();remove(k);};
  let calls=0;
  await cache.replaceCloudCache(store,after,async()=>{calls++;});
  assert.equal(calls,0);assert.equal(attempts.at(-1).store,'archive');
  assert.deepEqual(readArchive(store),archive);
  const crash=new MemoryStorage(snapshot);
  await cache.recoverCloudCache(crash,async()=>{throw Error('offline');});
  assert.deepEqual(crash.dump(),original);
});

test('no room for a marker or for final data never loses the previous plan, history or locks',async()=>{
  for(const free of [0,800,24000]){
    const before=full('X',11500),after=full('Y',60000),store=new MemoryStorage(before);
    quota(store,free);
    await assert.rejects(cache.replaceCloudCache(store,after,backup().save),{name:'QuotaExceededError'});
    assert.deepEqual(store.dump(),before);
  }
});
test('failure midway through the compact replacement restores all keys without needing another database read',async()=>{
  const before=full('A',12000),after=full('B',11900);
  for(const failure of [session,project,pmc,hist,'remove']){
    const store=new MemoryStorage(before);
    quota(store,750);
    const set=store.setItem.bind(store),remove=store.removeItem.bind(store);
    let fail=true;
    store.setItem=(k,v)=>{if(k===failure&&fail){fail=false;throw Error('interruption');}set(k,v);};
    store.removeItem=k=>{if(k===journal&&failure==='remove'&&fail){fail=false;throw Error('interruption');}remove(k);};
    await assert.rejects(cache.replaceCloudCache(store,after,backup().save),/interruption/);
    assert.equal(fail,false);assert.deepEqual(store.dump(),before);
  }
});
test('ordinary v1 interrupted sessions remain recoverable and a non-quota error is never retried',async()=>{
  const before=full('A',5000),store=new MemoryStorage(before);
  store.setItem(journal,JSON.stringify({version:1,before:[[session,before[session]]],after:[],committed:false}));
  store.setItem(session,'partial');
  await cache.recoverCloudCache(store);
  assert.deepEqual(store.dump(),before);
  const set=store.setItem.bind(store);
  let calls=0;
  store.setItem=(k,v)=>{if(k===journal){calls++;throw Error('blocked');}set(k,v);};
  await assert.rejects(cache.replaceCloudCache(store,full('B'),backup().save),/blocked/);
  assert.equal(calls,1);assert.deepEqual(store.dump(),before);
});
test('when the ordinary marker fits but denies the final growth, rollback precedes the compact retry',async()=>{
  const before=full('A',6000),after=full('B',10800),store=new MemoryStorage(before);
  const attempts=quota(store,7900);
  await cache.replaceCloudCache(store,after,backup().save);
  assert.deepEqual(store.dump(),after);
  assert.deepEqual(attempts.map(x=>x.version),[1,2]);
});
