import {assertToken,preserveRaw,storageError,writeVerified} from './archive.mjs';
export const CACHE_PROJECT='cargo-cache-project-v1';
export const CACHE_SESSION='cargo-cache-session-v1';
const JOURNAL='cargo-cache-transaction-v1';
export const CACHE_KEYS=['cargo-demo-a330-v1','cargo-demo-v1','cargo-pmc-v1','cargo-demo-recovery-v1','cargo-cloud-owner-id','cargo-optimization-history-v1',CACHE_SESSION,CACHE_PROJECT];
const setRaw=(s,k,v)=>{if(v===null)s.removeItem(k);else writeVerified(s,k,v);};
export function recoverCache(storage){
  const raw=storage.getItem(JOURNAL);if(raw===null)return;
  const journal=JSON.parse(raw);
  if(journal?.version!==1||!Array.isArray(journal.before)||!Array.isArray(journal.after))throw storageError('Yarım kalan kayıt okunamıyor.');
  const entries=journal.committed?journal.after:journal.before;
  for(const [k,v] of entries){if(!CACHE_KEYS.includes(k))throw storageError('Kayıt anahtarı tanınmıyor.');setRaw(storage,k,v);}
  storage.removeItem(JOURNAL);
}
export function assertCacheReady(storage){if(storage.getItem(JOURNAL)!==null)throw storageError('Önceki kayıt tamamlanamadı. Sayfayı yenileyin.');}
export function replaceCache(storage,values){
  recoverCache(storage);
  const before=CACHE_KEYS.map(k=>[k,storage.getItem(k)]);
  // Same-plan reopen usually changes only the session. Do not duplicate
  // unchanged cargo, locks or history in either the archive or the journal.
  const changes=before.map(([key,old])=>({key,old,next:values[key]??null}))
    .filter(({old,next})=>old!==next);
  if(!changes.length)return;
  const isPlan=k=>k!=='cargo-cloud-owner-id'&&k!==CACHE_SESSION&&k!==CACHE_PROJECT;
  if(changes.some(({key})=>isPlan(key)||key===CACHE_PROJECT||key==='cargo-cloud-owner-id')){
    const records=before.filter(([k,v])=>v!==null&&isPlan(k));
    if(records.length)preserveRaw(storage,'cache',JSON.stringify(records));
  }
  // Match commitPlanPair and retain v1 crash recovery for older releases.
  const delta=({old,next})=>(next?.length??0)-(old?.length??0);
  changes.sort((a,b)=>delta(a)-delta(b));
  const undo=changes.map(({key,old})=>[key,old]).reverse();
  const journal=JSON.stringify({version:1,before:undo,after:[],committed:false});
  writeVerified(storage,JOURNAL,journal);
  try {
    for(const {key,next} of changes)setRaw(storage,key,next);
    storage.removeItem(JOURNAL);
    assertCacheReady(storage);
  }catch(error){
    try{recoverCache(storage);}catch{/* Journal blocks readers until recovery succeeds. */}
    throw error;
  }
}
export function cacheSession(storage){assertCacheReady(storage);return storage.getItem(CACHE_SESSION);}
export function assertCacheSession(storage,expected){assertCacheReady(storage);assertToken(storage,CACHE_SESSION,expected);}
export function readJson(storage,key){
  assertCacheReady(storage);
  const raw=storage.getItem(key);if(raw===null)return null;
  try{return JSON.parse(raw);}catch{throw storageError('Kayıt okunamıyor; özgün veri korundu.');}
}

// Caller holds the same origin-wide lock as cloud hydration. Keep the v1 undo
// journal readable by older builds. Removing it is the commit point.
export function commitPlanPair(storage,history,active) {
  assertCacheReady(storage);
  if (history.key!=='cargo-optimization-history-v1' ||
      !['cargo-demo-a330-v1','cargo-pmc-v1'].includes(active.key))
    throw storageError('Kayıt anahtarı tanınmıyor.');
  const changes=[history,active].filter(({key,expectedRaw,raw})=>{
    assertToken(storage,key,expectedRaw);
    if (typeof raw!=='string') throw storageError('Kayıt içeriği okunamadı.');
    return raw!==expectedRaw;
  });
  if (!changes.length) return;
  // Shrink before growing, undo in reverse order, even under quota pressure.
  const delta = item => item.raw.length - (item.expectedRaw?.length ?? 0);
  changes.sort((a,b)=>delta(a)-delta(b));
  const before=changes.map(({key,expectedRaw})=>[key,expectedRaw]).reverse();
  const journal=JSON.stringify({version:1,before,after:[],committed:false});
  try { writeVerified(storage,JOURNAL,journal); }
  catch (error) {
    // No plan keys have been touched yet, even if journal readback failed.
    if (storage.getItem(JOURNAL)!==null) storage.removeItem(JOURNAL);
    throw error;
  }
  try {
    for (const {key,raw} of changes) writeVerified(storage,key,raw);
    storage.removeItem(JOURNAL);
    assertCacheReady(storage);
  } catch (error) {
    try { recoverCache(storage); } catch { /* Leave the journal for startup recovery. */ }
    throw error;
  }
}
