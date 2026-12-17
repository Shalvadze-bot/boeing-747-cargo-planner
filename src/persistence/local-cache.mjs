import {saveBackup,loadBackup} from './cache-backups.mjs';
import {canonicalHash} from '../profiles/profile-hash.mjs';
import {assertToken,preserveRaw,readArchive,storageError,writeVerified} from './archive.mjs';
export const CACHE_PROJECT='cargo-cache-project-v1';
export const CACHE_SESSION='cargo-cache-session-v1';
const JOURNAL='cargo-cache-transaction-v1';
export const CACHE_KEYS=['cargo-demo-a330-v1','cargo-demo-v1','cargo-pmc-v1','cargo-demo-recovery-v1','cargo-cloud-owner-id','cargo-optimization-history-v1',CACHE_SESSION,CACHE_PROJECT];
const setRaw=(s,k,v)=>{if(v===null)s.removeItem(k);else writeVerified(s,k,v);};
const headers=['cargo-cloud-owner-id',CACHE_SESSION,CACHE_PROJECT];
const isPlan=k=>CACHE_KEYS.includes(k)&&!headers.includes(k);
const invalidUndo=()=>storageError('Önceki yerel kopya doğrulanamadı. Yeni veri yazılmadı.');
export const atQuota=error=>error?.name==='QuotaExceededError';

// Restore shrinking keys first, even after a second interruption. Never
// discard the marker before verifying the exact previous state.
function restoreCopy(storage,before,marker){
  assertToken(storage,JOURNAL,marker);
  const delta=([k,v])=>(v?.length??0)-(storage.getItem(k)?.length??0);
  for(const [k,v] of [...before].sort((a,b)=>delta(a)-delta(b))){
    if(storage.getItem(k)!==v)setRaw(storage,k,v);
  }
  for(const [k,v] of before)assertToken(storage,k,v);
  storage.removeItem(JOURNAL);
  assertCacheReady(storage);
}

// Caller holds the origin-wide lock. Synchronous readers stay blocked by
// JOURNAL until recovery is complete, including if the backup is unavailable.
export async function recoverCloudCache(storage,load=loadBackup){
  const raw=storage.getItem(JOURNAL);
  if(raw===null)return;
  const j=JSON.parse(raw);
  if(j?.version!==2)return recoverCache(storage);
  if(!Array.isArray(j.meta)||j.meta.length!==headers.length||
    !j.meta.every(v=>v===null||typeof v==='string')||typeof j.key!=='string')throw invalidUndo();
  const observed=CACHE_KEYS.map(k=>[k,storage.getItem(k)]);
  const record=j.store==='archive'?readArchive(storage).find(r=>r.id===j.key):
    j.store==='db'?await load(j.key):null;
  if(record?.kind!=='cache'||typeof record.raw!=='string'||
    (j.store==='db'&&record.projectId!==j.meta[2]))throw invalidUndo();
  const entries=JSON.parse(record.raw);
  if(!Array.isArray(entries)||!entries.length||entries.length>CACHE_KEYS.length-headers.length||
    entries.some(e=>!Array.isArray(e)||e.length!==2||!isPlan(e[0])||typeof e[1]!=='string'))throw invalidUndo();
  const prior=new Map(entries);
  if(prior.size!==entries.length)throw invalidUndo();
  headers.forEach((k,i)=>prior.set(k,j.meta[i]));
  const before=CACHE_KEYS.map(k=>[k,prior.get(k)??null]);
  if(canonicalHash(before)!==j.digest)throw invalidUndo();
  for(const [k,v] of observed)assertToken(storage,k,v);
  restoreCopy(storage,before,raw);
}

export function recoverCache(storage){
  const raw=storage.getItem(JOURNAL);if(raw===null)return;
  const journal=JSON.parse(raw);
  if(journal?.version!==1||!Array.isArray(journal.before)||!Array.isArray(journal.after))throw storageError('Yarım kalan kayıt okunamıyor.');
  const entries=journal.committed?journal.after:journal.before;
  for(const [k,v] of entries){if(!CACHE_KEYS.includes(k))throw storageError('Kayıt anahtarı tanınmıyor.');setRaw(storage,k,v);}
  storage.removeItem(JOURNAL);
}
export function assertCacheReady(storage){if(storage.getItem(JOURNAL)!==null)throw storageError('Önceki kayıt tamamlanamadı. Sayfayı yenileyin.');}
function prepareCache(storage,values){
  recoverCache(storage);
  const before=CACHE_KEYS.map(k=>[k,storage.getItem(k)]);
  // Same-plan reopen usually changes only the session. Do not duplicate
  // unchanged cargo, locks or history in either the archive or the journal.
  const changes=before.map(([key,old])=>({key,old,next:values[key]??null}))
    .filter(({old,next})=>old!==next);
  let backup=null;
  if(changes.some(({key})=>isPlan(key)||key===CACHE_PROJECT||key==='cargo-cloud-owner-id')){
    const records=before.filter(([k,v])=>v!==null&&isPlan(k));
    if(records.length)backup=JSON.stringify(records);
  }
  return {before,changes,backup};
}

export function replaceCache(storage,values){
  const plan=prepareCache(storage,values);
  if(plan.backup)preserveRaw(storage,'cache',plan.backup);
  commitCache(storage,plan);
}

// Caller holds the origin write lock. Keep the original archive as a fallback
// and never defer the active plan write until after releasing that lock.
export async function replaceCloudCache(storage,values,save=saveBackup){
  if(storage.getItem(JOURNAL)!==null)await recoverCloudCache(storage);
  const plan=prepareCache(storage,values);
  let reference=null;
  if(plan.backup){
    const project=storage.getItem(CACHE_PROJECT);
    const archived=readArchive(storage).find(r=>r.kind==='cache'&&r.raw===plan.backup);
    if(archived)reference={store:'archive',key:archived.id};
    else{
      try{reference={store:'db',key:await save(plan.backup,project)};}
      catch{/* Blocked, unavailable, corrupt or full database: use V57 storage. */}
    }
    assertCacheReady(storage);
    for(const [key,old] of plan.before)assertToken(storage,key,old);
    if(!reference){
      preserveRaw(storage,'cache',plan.backup);
      reference={store:'archive',key:'cache:'+canonicalHash(plan.backup)};
    }
  }
  try{commitCache(storage,plan);}
  catch(error){
    // A local copy already exists and was read back. Only retry a quota
    // failure after verifying that no partial transaction survived.
    if(!atQuota(error)||typeof reference?.key!=='string'||storage.getItem(JOURNAL)!==null)throw error;
    for(const [key,old] of plan.before)assertToken(storage,key,old);
    const values=new Map(plan.before);
    const marker=JSON.stringify({version:2,...reference,meta:headers.map(k=>values.get(k)),digest:canonicalHash(plan.before)});
    commitCache(storage,plan,marker);
  }
}

function commitCache(storage,{changes,before},marker){
  if(!changes.length)return;
  // Single-key setItem is atomic. Reopening a saved plan needs no extra
  // journal space, even with only a few bytes left in localStorage.
  if(changes.length===1&&changes[0].key===CACHE_SESSION){
    setRaw(storage,CACHE_SESSION,changes[0].next);
    return;
  }
  // Match commitPlanPair and retain v1 crash recovery for older releases.
  const delta=({old,next})=>(next?.length??0)-(old?.length??0);
  changes.sort((a,b)=>delta(a)-delta(b));
  const undo=changes.map(({key,old})=>[key,old]).reverse();
  const journal=marker??JSON.stringify({version:1,before:undo,after:[],committed:false});
  writeVerified(storage,JOURNAL,journal);
  try {
    for(const {key,next} of changes)setRaw(storage,key,next);
    storage.removeItem(JOURNAL);
    assertCacheReady(storage);
  }catch(error){
    try{if(marker)restoreCopy(storage,before,marker);else recoverCache(storage);}catch{/* Journal blocks readers until recovery succeeds. */}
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
