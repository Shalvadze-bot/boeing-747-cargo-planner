import {canonicalHash} from '../p03/geometry/profile-hash.mjs';

export const ARCHIVE_INDEX = 'cargo-preserved-records-v1';
const PREFIX = ARCHIVE_INDEX + ':';
export const storageError = (message, code='STORAGE_INTEGRITY') => Object.assign(new Error(message), {code});
export function assertToken(storage, key, expected) {
  if (storage.getItem(key) !== expected) throw storageError('Plan başka bir sekmede değişmiş. Mevcut kayıt korundu; sayfayı yenileyin.', 'STALE');
}
export function writeVerified(storage,key,raw) {
  storage.setItem(key,raw);
  if(storage.getItem(key)!==raw) throw storageError('Kayıt doğrulanamadı. Önceki kayıt korunuyor.');
}
function indexOf(storage) {
  const raw=storage.getItem(ARCHIVE_INDEX);
  if(raw===null)return {raw,entries:[]};
  const value=JSON.parse(raw);
  if(value?.version!==1||!Array.isArray(value.entries)||new Set(value.entries.map(x=>x.id)).size!==value.entries.length)
    throw storageError('Korunan kayıtların dizini okunamıyor; üzerine yazılmadı.');
  return {raw,entries:value.entries};
}
export function readArchive(storage) {
  return indexOf(storage).entries.map(entry=>{
    const raw=storage.getItem(PREFIX+entry.hash);
    if(raw===null||canonicalHash(raw)!==entry.hash)throw storageError('Korunan kayıt doğrulanamadı.');
    const record=JSON.parse(raw);
    if(record.id!==entry.id||typeof record.raw!=='string')throw storageError('Arşiv kimliği uyuşmuyor.');
    return record;
  });
}
// Immutable records are staged independently. Only the atomic index write makes
// a batch visible. Interrupted staging never replaces the last committed index.
export function persistArchive(storage,records) {
  const before=indexOf(storage), current=readArchive(storage), byId=new Map(current.map(r=>[r.id,r]));
  const entries=[...before.entries], staged=[];
  for(const r of records){
    if(!r||typeof r.id!=='string'||typeof r.kind!=='string'||typeof r.raw!=='string')throw storageError('Arşiv kaydı geçersiz.');
    if(r.projectId!==undefined&&typeof r.projectId!=='string')throw storageError('Arşiv projesi geçersiz.');
    const record={id:r.id,kind:r.kind,raw:r.raw,...(r.projectId?{projectId:r.projectId}:{})}, old=byId.get(r.id);
    if(old){if(JSON.stringify(old)!==JSON.stringify(record))throw storageError('Arşiv kimliği başka bir kayda ait.');continue;}
    const raw=JSON.stringify(record), hash=canonicalHash(raw);
    staged.push({raw,hash}); entries.push({id:r.id,hash});byId.set(r.id,record);
  }
  if(!staged.length)return current;
  try {
    for(const {raw,hash} of staged)writeVerified(storage,PREFIX+hash,raw);
    assertToken(storage,ARCHIVE_INDEX,before.raw);
    writeVerified(storage,ARCHIVE_INDEX,JSON.stringify({version:1,entries}));
  } catch(error) {
    // Staged blobs are harmless and retained on uncertain outcomes. Never remove
    // another writer's index or blobs while trying to clean up a failed write.
    throw error;
  }
  return [...byId.values()];
}
export function preserveRaw(storage,kind,raw) {
  if(raw===null)return;
  persistArchive(storage,[{id:kind+':'+canonicalHash(raw),kind,raw}]);
}
