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
const invalid=()=>new Error('Teknik profil doğrulanamadı. Kayıtlarınız korunuyor.');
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

async function validate(bundle,source) {
  const {profile:raw,catalog}=structuredClone(bundle??{});
  const profile=await loadProfileSnapshot(reference,{getProfile:(id,revision)=>
    raw?.id===id&&raw.revision===revision?raw:null});
  if(!profile||!catalog||canonicalHash(catalog)!==catalogHash) throw invalid();
  return freezeProfileData({profile,catalog,source});
}

function localBundle() {
  const {researchEvidence,...catalog}=localProfileProvider.getCatalog();
  return {profile:localProfileProvider.getProfile(reference.id,reference.revision),catalog};
}

async function read(fetcher) {
  let res;
  try {
    res=await fetcher(endpoint,{method:'GET',cache:'no-store',credentials:'same-origin',
      redirect:'manual',signal:AbortSignal.timeout(5000)});
  } catch(error) {
    // Only a transport outage permits the identical verified built-in revision.
    if(!(error instanceof TypeError)&&error.name!=='TimeoutError') throw error;
    return validate(localBundle(),'offline');
  }
  if(!res.ok||res.redirected) throw invalid();
  const body=await res.json();
  if(body?.source==='offline'&&Object.keys(body).length===1) return validate(localBundle(),'offline');
  if(body?.source!=='database'||body.id!==reference.id||body.revision!==reference.revision||
     body.hash!==reference.hash||body.catalogHash!==catalogHash) throw invalid();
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
