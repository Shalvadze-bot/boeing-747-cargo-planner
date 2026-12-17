// Never expose the V69 local workspace or another account's cache to guests.
export function scopedStorage(backing,prefix){
 const memory=new Map();
 const keys=()=>backing?Array.from({length:backing.length},(_,i)=>backing.key(i)).filter(k=>k?.startsWith(prefix)).map(k=>k.slice(prefix.length)):[...memory.keys()];
 return {
  get length(){return keys().length},
  key:i=>keys()[i]??null,
  getItem:k=>backing?backing.getItem(prefix+k):memory.get(String(k))??null,
  setItem:(k,v)=>backing?backing.setItem(prefix+k,String(v)):memory.set(String(k),String(v)),
  removeItem:k=>backing?backing.removeItem(prefix+k):memory.delete(String(k)),
  clear:()=>keys().forEach(k=>backing?backing.removeItem(prefix+k):memory.delete(k))
 };
}
export function installScope(member,win=window){
 if(member&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(member.id))throw Error('Invalid account');
 const prefix=member?'cargo-auth:'+member.id+':':'';
 for(const name of ['localStorage','sessionStorage']){
  const backing=member?win[name]:null;
  Object.defineProperty(win,name,{value:scopedStorage(backing,prefix),configurable:false});
 }
 // Existing IndexedDB backups remain intact. New accounts get independent DBs;
 // guest writes are memory-only (the guest PMC workflow never needs cloud cache).
 if(member&&win.indexedDB) {
  const factory=win.indexedDB;
  Object.defineProperty(win,'indexedDB',{value:{open:(name,version)=>factory.open(prefix+name,version)},configurable:false});
 } else if(!member) Object.defineProperty(win,'indexedDB',{value:undefined,configurable:false});
}
