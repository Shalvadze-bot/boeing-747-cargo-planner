import { useEffect, useRef, useState } from 'react';
import { AIRCRAFT_STORE, saveAircraftState, withAircraftWriteLock } from '../../demo-recovery.mjs';

export function useAircraftPersistence({
  cargo, plan, locked, viewOnly, cloudBacked, storageToken, setProposal, setCleanupError,
}) {
  const persistedSnapshot = useRef(storageToken);
  const originalPlan = useRef({cargo,plan,locked});
  const [saved,setSaved] = useState(true);
  const [storageConflict,setStorageConflict] = useState(false);
  useEffect(()=>{const original=originalPlan.current;if(viewOnly||storageConflict||(cloudBacked&&cargo===original.cargo&&plan===original.plan&&locked===original.locked))return;setSaved(false);let cancelled=false;withAircraftWriteLock(()=>{if(cancelled)return;persistedSnapshot.current=saveAircraftState(localStorage,{cargo,plan,locked},persistedSnapshot.current);}).then(()=>{if(!cancelled){setSaved(true);window.dispatchEvent(new Event('cargo:local-plan-change'));}}).catch(error=>{if(cancelled)return;setSaved(false);if(error.code==='STALE')setStorageConflict(true);});return()=>{cancelled=true;};},[cargo,plan,locked,storageConflict,viewOnly,cloudBacked]);
  useEffect(()=>{const listener=event=>{if((event.key===AIRCRAFT_STORE||event.key===null)&&event.newValue!==persistedSnapshot.current){setStorageConflict(true);setSaved(false);setProposal(null);setCleanupError('Plan başka bir sekmede değişti. Yenilemeden işlem yapılmaz.');}};window.addEventListener('storage',listener);return()=>window.removeEventListener('storage',listener);},[]);
  return { saved, setSaved, storageConflict, setStorageConflict, persistedSnapshot };
}
