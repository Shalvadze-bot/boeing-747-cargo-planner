import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../src/profiles/profile-hash.mjs';
import {matchesCargo,snapshotRows} from '../src/persistence/cargo-identity.mjs';
import {commitPlanPair,recoverCache,assertCacheReady} from '../src/persistence/local-cache.mjs';
import {openCloudRecord,storeCloudRecord} from '../src/persistence/cloud-record.mjs';
import {readHistory,writeHistory,currentHistoryToken,aircraftSnapshot,makePmcSnapshot,
  cargoKey,PLAN_HISTORY_KEY as historyKey} from '../src/plan-history.mjs';
import {AIRCRAFT_STORE as aircraftKey,prepareAircraftState} from '../src/demo-recovery.mjs';
import {initialCargo,initialPlan,slots} from '../src/engine.mjs';
import {MemoryStorage,rows,config,bytes} from './compatibility/fixtures/build.mjs';

const pmcKey='cargo-pmc-v1';
const journal='cargo-cache-transaction-v1';
const legacy=JSON.stringify(rows);
const key=cargoKey(rows);

test('01-D digest covers JSON data including order, extensions and orientation',()=>{
  assert.equal(key,'cargo-v2:sha256:'+createHash('sha256').update(canonicalJson(rows)).digest('hex'));
  const reordered=[Object.fromEntries(Object.entries(rows[0]).reverse())];
  for (const identity of [legacy,key]) {
    assert.ok(matchesCargo(identity,reordered));
    for (const change of [{weight:0},{width:90},{orientationMode:'all'},{pieceOrientations:{1:'side'}},{vendor:{id:1}}])
      assert.equal(matchesCargo(identity,[{...rows[0],...change}]),false);
  }
  assert.notEqual(cargoKey([1,2]),cargoKey([2,1]));
  for (const bad of [undefined,'[','{}','cargo-v3:sha256:'+key.slice(-64),key+'x'])
    assert.equal(matchesCargo(bad,rows),false);
});

test('01-D retains exactly one PMC manifest and rejects missing or contradictory evidence',()=>{
  const result={placements:[],pallets:[],validationOrigin:{rows}};
  const saved=makePmcSnapshot(result,rows,config);
  assert.equal(saved.manifest,undefined);
  assert.deepEqual(snapshotRows(saved),rows);
  assert.deepEqual(snapshotRows({cargoKey:legacy}),rows);
  const fallback=makePmcSnapshot({...result,validationOrigin:null},rows,config);
  assert.deepEqual(snapshotRows(fallback),rows);
  assert.throws(()=>snapshotRows({cargoKey:key}));
  assert.throws(()=>makePmcSnapshot(result,[],config));
  const corrupt=structuredClone(saved);
  corrupt.result.validationOrigin.rows[0].weight++;
  assert.throws(()=>snapshotRows(corrupt));
});

test('01-D saves a 921196-byte aircraft input within the existing history cap',()=>{
  const cargo=[{id:'A',name:'Yük',weight:3,l:4,w:5,h:6,source:''}];
  cargo[0].source='x'.repeat(921196-bytes(cargo));
  assert.equal(bytes(cargo),921196);
  const snap=aircraftSnapshot(cargo,{M01:'A'},['M01','M02'],'main','A');
  const store=new MemoryStorage();
  const add=s=>h=>({...h,aircraft:[s]});
  assert.throws(()=>writeHistory(add({...snap,cargoKey:JSON.stringify(cargo)}),store),/sığmadı/);
  assert.equal(store.writes,0);
  writeHistory(add(snap),store);
  assert.ok(bytes(store.getItem(historyKey))<512);
  assert.deepEqual(readHistory(store).aircraft,[snap]);
  assert.ok(matchesCargo(snap.cargoKey,cargo));
});

test('01-D mixed cloud history keeps legacy snapshots and unknown fields untouched',()=>{
  const old={at:'old',cargoKey:legacy,plan:{M01:'X'},locked:['M01'],custom:[1]};
  const payload={version:1,aircraft:null,pmc:null,recovery:[],optimizationHistory:
    {version:1,pmc:[],currentPmc:null,aircraft:[old]}};
  const before=JSON.stringify(payload);
  const snapshot=aircraftSnapshot(rows,old.plan,old.locked,'main','X');
  const next=structuredClone(payload);
  next.optimizationHistory.aircraft.unshift(snapshot);
  const result=openCloudRecord(storeCloudRecord(payload,next));
  assert.deepEqual(result.payload,next);
  assert.equal(JSON.stringify(payload),before);
  assert.deepEqual(result.archive.find(e=>e.kind==='legacy-payload').value,payload);
  assert.ok(result.archive.some(e=>e.value.at==='old'));
});

test('01-D active aircraft and history commit together, preserving unknown fields and empty locks',()=>{
  const locked=[slots.find(s=>!initialPlan[s.id]).id];
  const original={cargo:initialCargo,plan:initialPlan,locked,custom:'keep'};
  const expectedRaw=JSON.stringify(original);
  const store=new MemoryStorage({[aircraftKey]:expectedRaw});
  const raw=prepareAircraftState(store,{cargo:initialCargo,plan:{},locked},expectedRaw);
  const previous=aircraftSnapshot(initialCargo,initialPlan,locked,'main','');
  writeHistory(h=>({...h,aircraft:[previous]}),store,null,{key:aircraftKey,expectedRaw,raw});
  assert.deepEqual(JSON.parse(store.getItem(aircraftKey)),{...original,plan:{}});
  assert.deepEqual(readHistory(store).aircraft,[previous]);
  assertCacheReady(store);
});

for (const key of [pmcKey,aircraftKey]) {
  test('01-D quota errors at each write and interrupted commit restore both values '+key,()=>{
    const start={[historyKey]:'old history',[key]:'old active'};
    for (const failure of [journal,historyKey,key,'cleanup','restart']) {
      const s=new MemoryStorage(start);
      const set=s.setItem.bind(s),remove=s.removeItem.bind(s);
      let failed=false;
      s.setItem=(k,v)=>{
        if (!failed && k===failure) {failed=true;throw Error('quota');}
        set(k,v);
      };
      s.removeItem=k=>{
        if (!failed && ['cleanup','restart'].includes(failure)) {
          failed=true;s.fail=failure==='restart';throw Error('interrupted');
        }
        remove(k);
      };
      assert.throws(()=>commitPlanPair(s,{key:historyKey,expectedRaw:start[historyKey],raw:'new history'},
        {key,expectedRaw:start[key],raw:'new active'}),/quota|interrupted/);
      if(failure==='restart'){
        assert.throws(()=>assertCacheReady(s));
        s.fail=false; recoverCache(s);
      }
      assert.deepEqual(s.dump(),start);
    }
  });
}

test('01-D concurrent updates are rejected for the same domain but preserve other-domain edits',()=>{
  const s=new MemoryStorage();
  writeHistory(h=>({...h,currentPmc:{cargoKey:legacy}}),s);
  const token=currentHistoryToken(s,null,'aircraft');
  assert.ok(token);
  assert.throws(()=>currentHistoryToken(s,null,'pmc'),{code:'STALE'});
  assert.throws(()=>writeHistory(h=>h,s,token,{key:aircraftKey,expectedRaw:'stale',raw:'new'}),{code:'STALE'});
  assert.equal(s.getItem(historyKey),token);
  assert.equal(s.getItem(aircraftKey),null);
});

test('01-D failed readback of the journal or either write leaves original bytes intact',()=>{
  for (const target of [journal,historyKey,aircraftKey]) {
    const start={[historyKey]:'previous',[aircraftKey]:'aircraft'};
    const s=new MemoryStorage(start),set=s.setItem.bind(s);
    let damaged=false;
    s.setItem=(k,v)=>{
      if (k===target && !damaged) { damaged=true;set(k,v+'?'); }
      else set(k,v);
    };
    assert.throws(()=>commitPlanPair(s,{key:historyKey,expectedRaw:start[historyKey],raw:'new history'},
      {key:aircraftKey,expectedRaw:start[aircraftKey],raw:'new plan'}),/doğrulanamadı/);
    assert.deepEqual(s.dump(),start);
  }
});
