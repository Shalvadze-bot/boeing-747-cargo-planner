import {canonicalJson} from './profile-hash.mjs';
import {localProfileProvider} from './local-profile-provider.mjs';
import {canonicalHash,freezeProfileData,isProfileReference,validateProfileSnapshot} from './profile-snapshot.mjs';

// Pinned outside the database. The profile hash does not cover aircraft slots.
export const reference=Object.freeze({id:'a330f-curved-v36',revision:1,
  hash:'0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56'});
export const catalogHash='38701a4b41a6ce018fd8c49c67cfebd69e291841043324fc9b06cf4ed07b69fa';
export const endpoint='/api/technical-profiles/'+reference.id+'/'+reference.revision;
// Root Sites builds load the catalog before any engine import. Static Pages,
// test runners and the server retain the identical pinned provider.
export const databaseMode=import.meta.env?.PROD && import.meta.env?.BASE_URL==='/';
const invalid=(stage='STATE')=>Object.assign(new Error('Teknik profil doğrulanamadı. Kayıtlarınız korunuyor.'),{profileStage:stage});
let selected, pending, bound=false;

export async function loadProfileSnapshot(ref,provider=localProfileProvider) {
  if(!isProfileReference(ref)) return null;
  const pinned={id:ref.id,revision:ref.revision,hash:ref.hash};
  const record=await provider.getProfile(pinned.id,pinned.revision);
  if(!record) return null;
  if(provider===localProfileProvider) return record.hash===pinned.hash?record:null;
  let snapshot;
  try { snapshot=structuredClone(record); }
  catch(error){ if(error.name==='DataCloneError') return null; throw error; }
  return validateProfileSnapshot(snapshot,pinned)?freezeProfileData(snapshot):null;
}

// local-profile-provider verifies the schema and SHA-256 of every deeply
// frozen snapshot against the published pins during module initialization.
// Resolve that same immutable object by identity, revision and digest. Never
// confer this trust on an incoming object just because its hash field matches.
async function verifiedLocal(source) {
  const profile=await loadProfileSnapshot(reference);
  if(!profile || !Object.isFrozen(profile)) throw invalid('PIN');
  const {researchEvidence,...catalog}=localProfileProvider.getCatalog();
  const subtle=globalThis.crypto?.subtle;
  let digest;
  if(subtle){
    const bytes=new TextEncoder().encode(canonicalJson(catalog));
    const buf=await subtle.digest('SHA-256',bytes);
    digest=Array.from(new Uint8Array(buf),byte=>byte.toString(16).padStart(2,'0')).join('');
  }else{
    digest=canonicalHash(catalog);
  }
  if(digest!==catalogHash)throw invalid('SLOTS');
  return Object.freeze({profile,catalog:Object.freeze(catalog),source});
}

// Full responses from older servers and calculation-worker messages must match
// the verified reference field-for-field, including every coordinate and slot.
// Walk only the reference shape so arbitrary input cannot add recursion depth.
function matchesPinned(value,pin){
  if(value===pin)return true;
  if(!pin||!value||typeof pin!=='object'||typeof value!=='object')return false;
  if(Object.getPrototypeOf(value)!==Object.getPrototypeOf(pin))return false;
  if(Array.isArray(pin)&&value.length!==pin.length)return false;
  const keys=Object.keys(pin);
  if(Object.keys(value).length!==keys.length)return false;
  return keys.every(key=>Object.hasOwn(value,key)&&matchesPinned(value[key],pin[key]));
}

async function validate(bundle,source) {
  const {profile,catalog}=structuredClone(bundle??{});
  const pin=await verifiedLocal(source);
  if(!matchesPinned(profile,pin.profile)||!matchesPinned(catalog,pin.catalog))throw invalid('DATA');
  return freezeProfileData({profile,catalog,source});
}

async function read(fetcher,allowRetry=true) {
  let res;
  try {
    res=await fetcher(endpoint,{method:'GET',cache:'no-store',credentials:'same-origin',
      headers:{'X-Cargo-Profile-Format':'pinned-v1'},
      redirect:'manual',signal:AbortSignal.timeout(10000)});
  } catch(error) {
    // Only a transport outage permits the identical verified built-in revision.
    if(!(error instanceof TypeError)&&error.name!=='TimeoutError') throw invalid('NET');
    return verifiedLocal('offline');
  }
  if(!res.ok||res.redirected) throw invalid(res.redirected?'REDIR':String(res.status));
  // The timeout also covers reading the response body. If interrupted
  // after HTTP 200, retry this GET once. Never retry invalid JSON or hashes.
  let body;
  try { body=await res.json(); }
  catch(error) {
    if(!allowRetry || !['AbortError','TimeoutError','TypeError'].includes(error?.name))throw invalid('BODY');
    return read(fetcher,false);
  }
  if(body?.source==='offline'&&Object.keys(body).length===1) return verifiedLocal('offline');
  if(body?.source!=='database'||body.id!==reference.id||body.revision!==reference.revision||
     body.hash!==reference.hash||body.catalogHash!==catalogHash) throw invalid('REV');
  if(Object.hasOwn(body,'format')){
    if(body.format!=='pinned-v1'||Object.keys(body).length!==6)throw invalid('FORMAT');
    return verifiedLocal('database');
  }
  return validate(body,'database');
}

// Once the engine imports the registry its constants cannot change mid-session.
export function startProfileSession(fetcher=globalThis.fetch) {
  if(pending) return pending;
  if(bound||selected) throw invalid();
  pending=read(fetcher).then(value=>selected=value);
  return pending;
}

export async function acceptWorkerProfile(bundle) {
  if(bound||pending||selected||!['database','offline'].includes(bundle?.source)) throw invalid();
  selected=await validate(bundle,bundle.source);
}

export function currentProfileSession(){ return selected; }

export function bindProvider() {
  if(!selected&&(databaseMode||pending)) throw invalid();
  bound=true;
  if(!selected) return localProfileProvider;
  const {profile,catalog}=selected;
  const all=Object.freeze(localProfileProvider.listProfiles().map(item=>
    item.id===reference.id&&item.revision===reference.revision?profile:item));
  const combined=Object.freeze({...catalog,researchEvidence:localProfileProvider.getCatalog().researchEvidence});
  return Object.freeze({
    listProfiles:()=>all,getCatalog:()=>combined,
    getProfile:(id,revision)=>all.find(x=>x.id===id&&x.revision===revision)??null,
  });
}
