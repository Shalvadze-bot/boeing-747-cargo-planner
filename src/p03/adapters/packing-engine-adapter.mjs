import {snapshotRows} from '../../persistence/cargo-identity.mjs';
import {resolveProfile} from '../geometry/profile-registry.mjs';
import {cmToMm} from '../../geometry/coordinates.mjs';
import {P14_VERSION,validationStrip} from '../../packing/next/long-frame.mjs';

const normalizedSources = new Set(['manual','normalized','saved']);
const legacySources = new Set(['standard','v2-single-layer','long']);
const fail = reason => ({status:/^(CONFLICTING_|MALFORMED_|ENGINE_ERROR)/.test(reason)?'FAIL':'UNKNOWN',reason,input:null});
const isList = Array.isArray;
const deckId = n => Number.isSafeInteger(n)&&n>=0 ? 'P'+(n+1) : null;
const mm = n => Number.isFinite(n) ? cmToMm(n) : null;
const sameRef = (a,b) => a.id===b.id && a.revision===b.revision && a.hash===b.hash;
const pick = (src,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(src,k)).map(k=>[k,structuredClone(src[k])]));
const permissionKeys=['id','quantity','stackable','allowRotation','orientationMode','pieceOrientations','weight'];
const boxKeys=['id','rowId','palletId','face','rotated','x','y','z','w','l','h','adjacentPalletIds'];
function normalizeRow(row){
  return {...pick(row,permissionKeys),w:mm(row.width),l:mm(row.length),h:mm(row.height)};
}
function yaw(p,row,source){
  if(typeof p.rotated!=='boolean'||!row)return undefined;
  if(source==='v2-single-layer')return p.rotated;
  // Standard/Long record "width differs from original width" even after tipping.
  // Recover the actual in-plane rotation using the explicit contact face.
  const bases={upright:[row.width,row.length],'side-width':[row.height,row.length],'side-length':[row.width,row.height]};
  const pair=bases[p.orientationFace];
  if(!pair)return undefined;
  if(p.w===pair[0]&&p.l===pair[1])return false;
  if(p.w===pair[1]&&p.l===pair[0])return true;
  return undefined;
}
function conflictingMembers(result){
  const master=new Map(result.placements.map(p=>[p.id,p])), owners=new Map();
  const keys=['rowId','x','y','z','w','l','h','palletIndex','orientationFace','rotated','touchedPallets'];
  if(master.size!==result.placements.length)return true;
  for(const deck of result.pallets){
    if(!Array.isArray(deck.items))return true;
    const members=new Set();
    for(const member of deck.items){
      const original=master.get(member?.id);
      if(!original||members.has(member.id)||keys.some(k=>JSON.stringify(original[k])!==JSON.stringify(member[k])))return true;
      members.add(member.id);
      if(deck.index===original.palletIndex)owners.set(member.id,(owners.get(member.id)??0)+1);
      else if(!result.config?.longCargo||!original.touchedPallets?.includes(deck.index))return true;
    }
  }
  return result.placements.some(p=>owners.get(p.id)!==1);
}
function sourceRecords(result){
  return result.placements.map(p=>pick(p,['id','rowId','palletIndex','palletId','x','y','z','w','l','h','rotated','orientationFace','face','touchedPallets','localY']));
}
// Input provenance comes from the caller that captured the engine result and original manifest.
// A saved plan can only use a complete profile stamp stored in that plan.
export function adaptPackingResult({source,result,rows,profile,engineVersion,scenarioId,target}={}){
  if(!normalizedSources.has(source)&&!legacySources.has(source))return fail('UNSUPPORTED_SOURCE');
  if(source==='saved'&&result?.result){
    const snapshot=result, archived=snapshot.result;
    const stamp=archived.geometryProfile??archived.config?.geometryProfile;
    if(!resolveProfile(stamp))return fail('HISTORICAL_PROFILE_UNVERIFIED');
    let archivedRows;
    try{archivedRows=snapshotRows(snapshot);}catch{return fail('MISSING_ORIGINAL_MANIFEST');}
    if(!Array.isArray(archived.placements)||!Array.isArray(archived.pallets)||archived.placements.some(p=>!p||typeof p!=='object'))return fail('MALFORMED_LAYOUT');
    // Production compacts each pallet.items to an array of physical IDs.
    const byId=new Map(archived.placements.map(p=>[p.id,p]));
    const decks=[];
    for(const deck of archived.pallets){
      if(!deck||!Array.isArray(deck.items)||deck.items.some(id=>!byId.has(id)))return fail('CONFLICTING_PALLET_MEMBERS');
      decks.push({...deck,items:deck.items.map(id=>byId.get(id))});
    }
    const origin=archived.config?.longCargo===true?'long':
      ['v2','v3'].includes(archived.config?.packingEngine)?'v2-single-layer':'standard';
    const reply=adaptPackingResult({source:origin,result:{...archived,pallets:decks},rows:archivedRows,profile:stamp,
      engineVersion:archived.engineVersion??archived.optimization?.engineVersion,scenarioId:snapshot.scenarioId});
    if(reply.input){reply.input.historical=true;reply.input.provenance.archive='compact-pmc-snapshot';}
    return reply;
  }
  if(result&&['placements','pallets','unplaced'].some(k=>Object.hasOwn(result,k)&&!isList(result[k])))return fail('MALFORMED_LAYOUT');
  if(!result||!isList(result.placements)||!isList(result.pallets)||!isList(result.unplaced))return fail('MISSING_LAYOUT');
  if([result.placements,result.pallets,result.unplaced].some(list=>list.some(v=>!v||typeof v!=='object')))return fail('MALFORMED_LAYOUT');
  if(result.errors?.length)return fail('ENGINE_ERROR');
  if(legacySources.has(source)&&conflictingMembers(result))return fail('CONFLICTING_PALLET_MEMBERS');
  if(result.held!==undefined&&(!isList(result.held)||result.held.some(v=>!v||typeof v!=='object')))return fail('MALFORMED_HELD');
  if(normalizedSources.has(source)){
    if(result.units!=='mm'||result.coordinateFrame!=='cargo-support-pallet-local')return fail('UNKNOWN_UNITS_OR_FRAME');
    const stamp={id:result.profileId,revision:result.profileRevision,hash:result.profileHash};
    if(!resolveProfile(stamp)||(profile&&!sameRef(profile,stamp)))return fail('MISSING_OR_UNMATCHED_PROFILE');
    if(!Array.isArray(result.rows)||!Array.isArray(result.held)
      ||[result.rows,result.held].some(list=>list.some(v=>!v||typeof v!=='object')))return fail('MISSING_MANIFEST');
    if(!['standard','long'].includes(result.mode))return fail('UNKNOWN_MODE');
    if(!result.engineId||!result.engineVersion)return fail('MISSING_PROVENANCE');
    const input={
      ...pick(result,['scenarioId','profileId','profileRevision','profileHash','engineId','engineVersion','mode','target']),
      rows:result.rows.map(r=>pick(r,[...permissionKeys,'w','l','h'])),
      placements:result.placements.map(p=>pick(p,boxKeys)),
      pallets:result.pallets.map(p=>pick(p,['id','mirrored'])),
      unplaced:structuredClone(result.unplaced),held:structuredClone(result.held),
      historical:source==='saved',provenance:{source,units:'mm',coordinateFrame:result.coordinateFrame},
    };
    return {status:'READY',input,sourcePlacements:sourceRecords(result)};
  }
  const selected=resolveProfile(profile);
  if(!selected)return fail('MISSING_OR_UNMATCHED_PROFILE');
  if(!isList(rows)||rows.some(r=>!r||typeof r!=='object'))return fail('MISSING_ORIGINAL_MANIFEST');
  if(!engineVersion)return fail('MISSING_PROVENANCE');
  if(typeof result.config?.mirrored!=='boolean')return fail('MISSING_CONTOUR_DIRECTION');
  if(source==='v2-single-layer'){
    if(!['v2','v3'].includes(result.config.packingEngine))return fail('UNSUPPORTED_OPTIMIZER');
    if(!result.geometryProfile&&!result.config.geometryProfile)return fail('OPTIMIZER_PROFILE_MISSING');
    if(result.placements.some(p=>p.z!==0||p.orientationFace!=='upright'))return fail('OUTSIDE_SINGLE_LAYER_SCOPE');
  }else if(selected.id!=='a330f-curved-v36')return fail('UNMATCHED_STANDARD_GEOMETRY');
  if((source==='long')!==(result.config.longCargo===true))return fail('INCORRECT_LONG_MODE');
  if([result.geometryProfile,result.config.geometryProfile].some(stamp=>stamp&&!sameRef(stamp,profile)))return fail('CONFLICTING_PROFILE');
  if(result.profile?.mirrored!==undefined&&result.profile.mirrored!==result.config.mirrored)return fail('CONFLICTING_CONTOUR_DIRECTION');

  const manifest=new Map(rows.map(r=>[r.id,r]));
  const placements=result.placements.map(p=>{
    const globalY=mm(p.y),index=p.palletIndex;
    return {
      id:p.id,rowId:p.rowId,palletId:deckId(index),x:mm(p.x),
      y:globalY===null||!deckId(index)?null:globalY-index*selected.deck.length,
      z:mm(p.z),w:mm(p.w),l:mm(p.l),h:mm(p.h),
      face:p.orientationFace,rotated:yaw(p,manifest.get(p.rowId),source),
      adjacentPalletIds:(isList(p.touchedPallets)?p.touchedPallets:[]).filter(v=>v!==index).map(deckId),
    };
  });
  const partition = result.unplaced.reduce((acc,p)=>{
    acc[p.disposition==='HELD'?'held':'unplaced'].push(pick(p,['id','rowId','reason']));return acc;
  },{unplaced:[],held:(result.held??[]).map(p=>pick(p,['id','rowId','reason']))});
  const input={scenarioId,profileId:profile.id,profileRevision:profile.revision,profileHash:profile.hash,
    engineId:source==='v2-single-layer'?result.config.packingEngine:source,engineVersion,mode:source==='long'?'long':'standard',
    sourceUnits:'cm',provenance:{source,units:'cm',coordinateFrame:'global-y-cargo-support',palletPitchMm:selected.deck.length},
    rows:rows.map(normalizeRow),placements,pallets:result.pallets.map(p=>({id:deckId(p.index),mirrored:result.config.mirrored})),...partition};
  if(source==='long' && engineVersion===P14_VERSION){
    const strip=validationStrip(result,input.pallets,selected.deck.length/10);
    if(!strip)return fail('MALFORMED_LONG_FRAME');
    input.pallets=strip;
    input.provenance.reservedFrame=result.positionModel;
  }
  if(target)input.target=structuredClone(target);
  return {status:'READY',input,sourcePlacements:sourceRecords(result)};
}
