import {canonicalHash} from '../profiles/profile-hash.mjs';
import {storageError} from './archive.mjs';

// Device-only snapshots of the previous working copy. Cloud data, the active
// plan, pending requests and unsent history never depend on this database.
const DATABASE='cargo-cache-backups-v1';
const STORE='copies';
const invalid=()=>storageError('Yerel yedek doğrulanamadı. Açık plan korundu.');

function open(factory){
  return new Promise((resolve,reject)=>{
    const request=factory.open(DATABASE,1);
    let expired=false;
    const fail=()=>{expired=true;clearTimeout(timer);reject(invalid());};
    const timer=setTimeout(fail,2500);
    request.onblocked=request.onerror=fail;
    request.onupgradeneeded=()=>{
      if(expired){request.transaction.abort();return;}
      request.result.createObjectStore(STORE);
    };
    request.onsuccess=()=>{
      clearTimeout(timer);
      if(expired)request.result.close();
      else resolve(request.result);
    };
  });
}

// Immutable add, never put. Wait for commit, then read in another transaction.
function transaction(db,key,bytes){
  return new Promise((resolve,reject)=>{
    const write=bytes!==undefined;
    const tx=write?db.transaction(STORE,'readwrite',{durability:'strict'}):db.transaction(STORE);
    const store=tx.objectStore(STORE);
    const timer=setTimeout(()=>{
      try{tx.abort();}catch{/* already completed */}
      reject(invalid());
    },3500);
    const fail=()=>{clearTimeout(timer);reject(invalid());};
    tx.onabort=tx.onerror=fail;
    try{
      const request=store.get(key);
      if(write)request.onsuccess=()=>{
        if(request.result===undefined)store.add(bytes,key);
        else if(request.result!==bytes)tx.abort();
      };
      tx.oncomplete=()=>{clearTimeout(timer);resolve(request.result);};
    }catch{fail();}
  });
}

export async function readBackup(db,key){
  const bytes=await transaction(db,key);
  if(typeof bytes!=='string'||canonicalHash(bytes)!==key)throw invalid();
  const record=JSON.parse(bytes);
  if(record?.version!==1||record.kind!=='cache'||typeof record.raw!=='string')throw invalid();
  return record;
}

export async function saveBackup(raw,projectId,factory=globalThis.indexedDB){
  if(!factory)throw invalid();
  const bytes=JSON.stringify({version:1,kind:'cache',projectId,raw});
  const key=canonicalHash(bytes);
  const db=await open(factory);
  try{
    await transaction(db,key,bytes);
    const saved=await readBackup(db,key);
    if(saved.raw!==raw||saved.projectId!==projectId)throw invalid();
    return key;
  }finally{db.close();}
}
