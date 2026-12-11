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
  // Preserve the original cache outside the bounded history before any removal.
  if(before.some(([k,v])=>v!==null&&k!=='cargo-cloud-owner-id'&&k!==CACHE_SESSION&&k!==CACHE_PROJECT))
    preserveRaw(storage,'cache',JSON.stringify(before.filter(([k,v])=>v!==null&&k!=='cargo-cloud-owner-id'&&k!==CACHE_SESSION&&k!==CACHE_PROJECT)));
  const after=CACHE_KEYS.map(k=>[k,values[k]??null]);
  const journal={version:1,before,after,committed:false};
  writeVerified(storage,JOURNAL,JSON.stringify(journal));
  try {
    for(const [k,v] of after)setRaw(storage,k,v);
    writeVerified(storage,JOURNAL,JSON.stringify({...journal,committed:true}));
    storage.removeItem(JOURNAL);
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
