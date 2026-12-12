import {snapshotRows,matchesCargo} from './cargo-identity.mjs';
import {evaluateCandidate} from '../p03/candidate-gateway.mjs';
import {fingerprints} from '../p03/validation/report.mjs';
import {expandPmcSnapshot} from '../plan-history.mjs';
import {violations,slots} from '../engine.mjs';

export const legacyFingerprints = fingerprints;
export function inspectAircraft(value) {
  const shape=!!value && Array.isArray(value.cargo) && value.cargo.every(c=>c&&typeof c.id==='string'&&typeof c.name==='string'&&['weight','l','w','h'].every(k=>Number.isFinite(c[k]))) &&
    value.plan && typeof value.plan==='object' && !Array.isArray(value.plan) &&
    (value.locked===undefined||Array.isArray(value.locked));
  if(!shape)return false;
  if(new Set(value.cargo.map(c=>c.id)).size!==value.cargo.length)return false;
  try{return !violations(value.plan,value.cargo,false).length &&
    (value.locked||[]).every(sid=>slots.some(slot=>slot.id===sid));}catch{return false;}
}
// Inspection is read-only. A diagnostic projection retains original evidence;
// eligibility is computed by existing validators, never by a saved success flag.
export function inspectRecord(record,context={}) {
  let projection=null,eligible=false;
  try {
    const value=JSON.parse(record.raw);
    if(record.kind==='aircraft'){projection=value;eligible=inspectAircraft(value);}
    if(record.kind==='pmc'){
      projection=expandPmcSnapshot(value);
      if(projection){
        const rows=snapshotRows(value);
        eligible=(!context.rows||matchesCargo(value.cargoKey,context.rows)) && evaluateCandidate({originalRows:rows,result:projection,currentConfiguration:context.config??value.config,action:'restore'}).permitted;
      }
    }
    if(record.kind==='history')projection=value;
  }catch{/* Keep original bytes even when there is no usable projection. */}
  return {originalRaw:record.raw,classification:eligible?'VALIDATED_SIMULATION':'DIAGNOSTIC',eligible,
    operationalApproved:false,operationalStatus:'UNKNOWN',projection};
}
