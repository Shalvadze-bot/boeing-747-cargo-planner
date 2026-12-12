import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_PROJECT,CACHE_SESSION,replaceCloudCache,replaceCache,recoverCache} from '../src/persistence/local-cache.mjs';
import {saveBackup,readBackup} from '../src/persistence/cache-backups.mjs';
import {readArchive,persistArchive,ARCHIVE_INDEX} from '../src/persistence/archive.mjs';
import {MemoryStorage} from './compatibility/fixtures/build.mjs';

const aircraft='cargo-demo-a330-v1',history='cargo-optimization-history-v1',journal='cargo-cache-transaction-v1';
const plan=id=>({[CACHE_PROJECT]:id,[CACHE_SESSION]:'session-'+id,'cargo-cloud-owner-id':'sites',
  [aircraft]:JSON.stringify({plan:{KMR:'PAL-02'},locked:['M09','M12'],custom:id}),
  [history]:'{"version":1,"pmc":[],"aircraft":[],"extra":true}','cargo-pmc-v1':' {"version":1} '});
const old=plan('A'),next=plan('B');
const offline=async()=>{throw new Error('unavailable');};

test('02-N saves exact old bytes and project before changing the active list, including clear',async()=>{
  const s=new MemoryStorage(old);
  const archive={id:'hist',kind:'history-snapshot',raw:'{"at":"old"}',projectId:'A'};
  persistArchive(s,[archive]);
  const index=s.getItem(ARCHIVE_INDEX);
  const calls=[];
  const save=async(raw,id)=>{
    calls.push(id);
    assert.equal(s.getItem(CACHE_PROJECT),id);
    assert.equal(s.getItem(journal),null);
    const records=Object.fromEntries(JSON.parse(raw));
    for(const k of [aircraft,history,'cargo-pmc-v1'])assert.equal(records[k],plan(id)[k]);
  };
  await replaceCloudCache(s,next,save);
  assert.deepEqual(readArchive(s),[archive]);
  assert.equal(s.getItem(ARCHIVE_INDEX),index);
  assert.equal(s.getItem(aircraft),next[aircraft]);
  await replaceCloudCache(s,{},save);
  assert.deepEqual(calls,['A','B']);
  assert.equal(s.getItem(aircraft),null);
  assert.deepEqual(readArchive(s),[archive]);
});

test('02-N same-list reopen at quota rotates one key without allocating a journal',async()=>{
  const s=new MemoryStorage(old),set=s.setItem.bind(s);
  s.setItem=(k,v)=>{assert.equal(k,CACHE_SESSION);set(k,v)};
  await replaceCloudCache(s,{...old,[CACHE_SESSION]:'session-B'},offline);
  assert.equal(s.writes,1);
  assert.equal(s.getItem(aircraft),old[aircraft]);
});

test('02-N one backup only, interrupted database operations fall back to verified V57 storage',async()=>{
  const s=new MemoryStorage(old);
  await replaceCloudCache(s,next,offline);
  const before=readArchive(s);
  assert.equal(before.length,1);
  assert.equal(Object.fromEntries(JSON.parse(before[0].raw))[aircraft],old[aircraft]);
  replaceCache(s,old);
  let calls=0;
  await replaceCloudCache(s,next,async()=>{calls++});
  assert.equal(calls,0);
  assert.equal(readArchive(s).length,2);
});

test('02-N both stores full or unreadable never replaces the open plan',async()=>{
  const s=new MemoryStorage(old);
  s.fail=true;
  await assert.rejects(replaceCloudCache(s,next,offline));
  assert.deepEqual(s.dump(),old);
  s.fail=false;
  s.setItem(ARCHIVE_INDEX,'{');
  await assert.rejects(replaceCloudCache(s,next,async()=>{}));
  assert.equal(s.getItem(aircraft),old[aircraft]);
});

test('02-N stale tab changes during verified backup or fallback stop the switch',async()=>{
  for(const failure of [false,true])for(const key of [CACHE_SESSION,aircraft,history,journal]){
    const s=new MemoryStorage(old);
    await assert.rejects(replaceCloudCache(s,next,async()=>{
      s.setItem(key,'newer');
      if(failure)throw Error('full');
    }));
    assert.deepEqual(s.dump(),{...old,[key]:'newer'});
  }
});

test('02-N journal interruptions recover the exact previous list even with an independent backup',async()=>{
  for(const key of [journal,CACHE_SESSION,CACHE_PROJECT,aircraft,'remove']){
    const s=new MemoryStorage(old),set=s.setItem.bind(s),remove=s.removeItem.bind(s);
    s.setItem=(k,v)=>{if(k===key){s.setItem=set;throw Error('full')}set(k,v)};
    s.removeItem=k=>{if(key==='remove')throw Error('interrupted');remove(k)};
    await assert.rejects(replaceCloudCache(s,next,async()=>{}));
    s.removeItem=remove;
    recoverCache(s);
    assert.deepEqual(s.dump(),old);
  }
});

test('02-N blocked IndexedDB and changed readback are rejected',async()=>{
  const blocked={open(){const request={};queueMicrotask(()=>request.onblocked());return request;}};
  await assert.rejects(saveBackup('[]','A',blocked));
  const db={transaction(){
    const request={result:'changed'};
    const tx={objectStore:()=>({get:()=>request})};
    queueMicrotask(()=>tx.oncomplete());
    return tx;
  }};
  await assert.rejects(readBackup(db,'0'.repeat(64)));
});

test('02-N repeated large switches keep localStorage bounded and permit V57 readback',async()=>{
  const large=id=>({...plan(String(id)),[aircraft]:JSON.stringify({id,locked:['M09','M12'],data:'X'.repeat(250000)})});
  const store=new MemoryStorage(large(0)),backups=new Map(),set=store.setItem.bind(store);
  store.setItem=(k,v)=>{
    if(JSON.stringify({...store.dump(),[k]:v}).length>550000)throw Error('quota');
    set(k,v);
  };
  for(let i=1;i<=12;i++)await replaceCloudCache(store,large(i),async(raw,id)=>backups.set(Number(id),raw));
  assert.deepEqual(store.dump(),large(12));
  assert.equal(backups.size,12);
  for(let i=0;i<12;i++)assert.equal(Object.fromEntries(JSON.parse(backups.get(i)))[aircraft],large(i)[aircraft]);
});
