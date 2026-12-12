import {inspectAircraft} from './persistence/inspect-record.mjs';
import {preserveRaw,assertToken,storageError} from './persistence/archive.mjs';
import {assertCacheReady} from './persistence/local-cache.mjs';
import {initialCargo,initialPlan,slots,place,violations} from './engine.mjs';
import {AIRCRAFT_MODEL} from './aircraft-profile.mjs';

export const AIRCRAFT_STORE='cargo-demo-a330-v1';
const PREVIOUS_AIRCRAFT_STORE='cargo-demo-v1';

export function readAircraftState(storage) {
 assertCacheReady(storage);
 const raw=storage.getItem(AIRCRAFT_STORE), previous=raw===null?storage.getItem(PREVIOUS_AIRCRAFT_STORE):null;
 const originalRaw=raw??previous;
 if(originalRaw===null)return {cargo:initialCargo,plan:initialPlan,locked:[],storageToken:null};
 let data;try{data=JSON.parse(originalRaw);}catch{/* Original raw remains untouched. */}
 if(previous!==null && Array.isArray(data?.cargo))return {cargo:data.cargo,plan:{},locked:[],storageToken:null,previousPlan:!!Object.keys(data.plan||{}).length};
 if(inspectAircraft(data))return {...data,locked:data.locked??[],storageToken:raw};
 // Retain historical positions and locks for inspection, but never accept or
 // autosave this projection. Invalid shapes remain available as originalRaw.
 const cargo=Array.isArray(data?.cargo)?data.cargo.filter(c=>c&&typeof c.id==='string'&&typeof c.name==='string'&&['weight','l','w','h'].every(k=>Number.isFinite(c[k]))):[];
 return {cargo,plan:data?.plan&&typeof data.plan==='object'&&!Array.isArray(data.plan)?data.plan:{},
   locked:Array.isArray(data?.locked)?data.locked:[],storageToken:raw,readOnly:true,originalRaw,
   storageNotice:'Kayıt doğrulanamadı. Özgün yerleşim ve kilitler korundu; bu uçak kaydı yalnızca inceleme için açık.'};
}
export const RECOVERY_STORE='cargo-demo-recovery-v1';
// All aircraft writes in the app share this cross-tab exclusive transaction.
export function withAircraftWriteLock(operation){
 const locks=(globalThis.window?.navigator||globalThis.navigator)?.locks;
 if(!locks?.request)return Promise.reject(new Error('Güvenli kayıt kilidi bu tarayıcıda kullanılamıyor. Silme yapılmadı; güncel bir tarayıcıda yeniden deneyin.'));
 return locks.request('cargo-demo-write-v1',{mode:'exclusive'},operation);
}
const copy=value=>JSON.parse(JSON.stringify(value));
const snapshot=state=>({cargo:state.cargo,plan:state.plan,locked:state.locked||[]});
const sameRecord=(a,b)=>!!a&&!!b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(key=>Object.hasOwn(a,key)&&Object.is(a[key],b[key]));

// IDs alone are never enough: edited records and every PMC/custom extension stay.
export function isStarterDemo(item){
 const original=initialCargo.find(demo=>demo.id===item?.id);
 return sameRecord(item,original);
}
export function starterDemos(cargo){
 const counts=new Map();for(const item of cargo)counts.set(item.id,(counts.get(item.id)||0)+1);
 return cargo.filter(item=>counts.get(item.id)===1&&isStarterDemo(item));
}
const stale=()=>Object.assign(new Error('Plan başka bir sekmede değişmiş. Verileri korumak için sayfayı yenileyin.'),{code:'STALE'});

export function readDemoRecovery(storage){
 const raw=storage.getItem(RECOVERY_STORE);
 if(raw===null)return [];
 let records;
 try{records=JSON.parse(raw);}catch{throw new Error('Silme yedeği okunamıyor. Mevcut yedeğin üzerine yazılmadı.');}
 const valid=Array.isArray(records)&&records.every(record=>
  record?.version===1&&typeof record.id==='string'&&typeof record.createdAt==='string'&&typeof record.restored==='boolean'&&
  Array.isArray(record.deletedCargo)&&record.deletedCargo.length>0&&record.deletedCargo.every(isStarterDemo)&&
  new Set(record.deletedCargo.map(item=>item.id)).size===record.deletedCargo.length&&
  record.placements&&typeof record.placements==='object'&&!Array.isArray(record.placements)&&
  Object.entries(record.placements).every(([sid,id])=>slots.some(slot=>slot.id===sid)&&record.deletedCargo.some(item=>item.id===id))&&
  Array.isArray(record.locked)&&record.locked.every(sid=>Object.hasOwn(record.placements,sid)));
 if(!valid)throw new Error('Silme yedeği doğrulanamadı. Mevcut yedeğin üzerine yazılmadı.');
 return records;
}
function writeVerified(storage,key,value,message){
 const encoded=JSON.stringify(value);
 try{storage.setItem(key,encoded);if(storage.getItem(key)!==encoded)throw new Error('Readback mismatch');}
 catch{throw new Error(message);}
}
export function prepareAircraftState(storage,state,expectedRaw){
 assertCacheReady(storage);
 assertToken(storage,AIRCRAFT_STORE,expectedRaw);
 if(expectedRaw!==null){
  let previous;try{previous=JSON.parse(expectedRaw);}catch{}
  if(!inspectAircraft(previous))throw storageError('Doğrulanamayan özgün uçak kaydının üzerine yazılamaz.');
 }
 const previous=expectedRaw===null?storage.getItem(PREVIOUS_AIRCRAFT_STORE):null;
 if(previous!==null)preserveRaw(storage,'legacy-aircraft',previous);
 // Preserve unknown extension fields from compatible records.
 return JSON.stringify({...JSON.parse(expectedRaw??'{}'),...snapshot(state)});
}
export function saveAircraftState(storage,state,expectedRaw){
 const encoded=prepareAircraftState(storage,state,expectedRaw);
 if(encoded===expectedRaw)return expectedRaw;
 writeVerified(storage,AIRCRAFT_STORE,JSON.parse(encoded),'Plan kaydı doğrulanamadı.');
 return encoded;
}
function assertCurrent(storage,state){
 assertCacheReady(storage);
 const raw=storage.getItem(AIRCRAFT_STORE);
 if(raw===null)return;
 let current;
 try{current=JSON.parse(raw);}catch{throw new Error('Kaydedilmiş plan okunamıyor; işlem yapılmadı.');}
 if(JSON.stringify(snapshot(current))!==JSON.stringify(snapshot(state)))
  throw stale();
}
export function prepareDemoRemoval(state){
 const deletedCargo=starterDemos(state.cargo).map(item=>({...item}));
 const ids=new Set(deletedCargo.map(item=>item.id));
 const placements=Object.fromEntries(Object.entries(state.plan).filter(([,id])=>ids.has(id)));
 return {
  next:{cargo:state.cargo.filter(item=>!ids.has(item.id)),plan:Object.fromEntries(Object.entries(state.plan).filter(([,id])=>!ids.has(id))),locked:(state.locked||[]).filter(sid=>!Object.hasOwn(placements,sid))},
  recovery:{version:1,aircraftModel:AIRCRAFT_MODEL,id:`${Date.now()}-${Math.random().toString(36).slice(2)}`,createdAt:new Date().toISOString(),restored:false,deletedCargo,placements,locked:(state.locked||[]).filter(sid=>Object.hasOwn(placements,sid))}
 };
}
export function removeDemosWithRecovery(storage,state){
 assertCurrent(storage,state);
 const history=readDemoRecovery(storage),{next,recovery}=prepareDemoRemoval(state);
 if(!recovery.deletedCargo.length)throw new Error('Silinecek değişmemiş demo paleti yok.');
 const nextHistory=[...history,recovery];
 // Backup must exist and match byte-for-byte before changing the saved plan.
 writeVerified(storage,RECOVERY_STORE,nextHistory,'Kurtarma yedeği kaydedilip doğrulanamadı. Demo paletler silinmedi.');
 assertCurrent(storage,state);
 writeVerified(storage,AIRCRAFT_STORE,next,'Plan kaydı doğrulanamadı. Kurtarma yedeği korunuyor; sayfayı yenileyip kontrol edin.');
 return {next,history:nextHistory,removed:recovery.deletedCargo.length};
}
export function prepareDemoRestore(state,recovery){
 const conflicts=[],added=[],existing=new Map(state.cargo.map(item=>[item.id,item]));
 for(const item of recovery.deletedCargo){
  const found=existing.get(item.id);
  if(!found)added.push(copy(item));
  else if(!sameRecord(found,item))conflicts.push(item.id);
 }
 const cargo=[...state.cargo,...added],plan={...state.plan},locked=[...(state.locked||[])],addedIds=new Set(added.map(item=>item.id)),unplaced=[];
 for(const [sid,id] of Object.entries(recovery.placements)){
  if(!addedIds.has(id))continue; // Never move or relock a record already in the user's current plan.
  if(recovery.aircraftModel!==AIRCRAFT_MODEL){unplaced.push(id);continue;}
  if(plan[sid]||locked.includes(sid)||Object.values(plan).includes(id)){unplaced.push(id);continue;}
  const result=place(plan,cargo,id,sid);
  if(result.error){unplaced.push(id);continue;}
  Object.assign(plan,result.plan);
  if(recovery.locked.includes(sid)&&!locked.includes(sid))locked.push(sid);
 }
 return {next:{cargo,plan,locked},added:added.length,conflicts,unplaced};
}
export function undoDemoRemoval(storage,state){
 assertCurrent(storage,state);
 const history=readDemoRecovery(storage),index=history.findLastIndex(record=>!record.restored);
 if(index<0)throw new Error('Geri alınacak demo silme işlemi yok.');
 const restored=prepareDemoRestore(state,history[index]);
 assertCurrent(storage,state);
 writeVerified(storage,AIRCRAFT_STORE,restored.next,'Geri alma kaydı doğrulanamadı. Kurtarma yedeği korunuyor; sayfayı yenileyip kontrol edin.');
 // Keep every backup, including restored entries. Undo never erases recovery data.
 const nextHistory=history.map((record,i)=>i===index?{...record,restored:restored.conflicts.length===0}:record);
 let warning='';
 try{writeVerified(storage,RECOVERY_STORE,nextHistory,'Kurtarma durumu kaydedilemedi.');}
 catch{warning='Paletler geri alındı; yedek durum kaydı güncellenemedi. Yedek korunuyor.';}
 return {...restored,history:warning?history:nextHistory,warning};
}
