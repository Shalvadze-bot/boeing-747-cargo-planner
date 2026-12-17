import { useEffect, useRef, useState } from 'react';
import { cacheSession, assertCacheSession } from '../../persistence/local-cache.mjs';
import { AIRCRAFT_STORE, saveAircraftState, withAircraftWriteLock } from '../../demo-recovery.mjs';

export function useAircraftPersistence({
  cargo, plan, locked, viewOnly, cloudBacked, start, session, setNotice, setProposal, setCleanupError,
}) {
  const persistedSnapshot = useRef(start.storageToken);
  const originalPlan = useRef({cargo,plan,locked});
  const [saved,setSaved] = useState(true);
  const [storageConflict,setStorageConflict] = useState(false);
useEffect(()=>{const original=originalPlan.current;if(viewOnly||start.readOnly||storageConflict||(cloudBacked&&cargo===original.cargo&&plan===original.plan&&locked===original.locked))return;setSaved(false);let cancelled=false;withAircraftWriteLock(()=>{if(cancelled)return;assertCacheSession(localStorage,session.current);persistedSnapshot.current=saveAircraftState(localStorage,{cargo,plan,locked},persistedSnapshot.current);}).then(()=>{if(!cancelled){setSaved(true);window.dispatchEvent(new window.CustomEvent('cargo:local-plan-change',{detail:{key:'aircraft'}}));}}).catch(error=>{if(cancelled)return;window.dispatchEvent(new window.CustomEvent('cargo:local-plan-change',{detail:{key:'aircraft',failed:true}}));setSaved(false);if(error.code==='STALE')setStorageConflict(true);setNotice(error.message);});return()=>{cancelled=true;};},[cargo,plan,locked,storageConflict,viewOnly,cloudBacked]);
useEffect(()=>{const listener=event=>{if((event.key===AIRCRAFT_STORE||event.key==='cargo-cache-session-v1'||event.key===null)&&((event.key===AIRCRAFT_STORE&&event.newValue!==persistedSnapshot.current)||localStorage.getItem(AIRCRAFT_STORE)!==persistedSnapshot.current||cacheSession(localStorage)!==session.current)){setStorageConflict(true);setSaved(false);setProposal(null);setCleanupError('Plan başka bir sekmede değişti. Yenilemeden işlem yapılmaz.');}};window.addEventListener('storage',listener);return()=>window.removeEventListener('storage',listener);},[]);
  return { saved, setSaved, storageConflict, setStorageConflict, persistedSnapshot };
}
