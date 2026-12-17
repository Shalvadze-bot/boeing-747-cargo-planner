import {CLOUD_HISTORY_BYTES} from './persistence/multipart.mjs';
import {compactJson,expandJson} from './persistence/compact-json.mjs';
import {preserveRaw,persistArchive,assertToken,storageError} from './persistence/archive.mjs';
import {cargoDigest} from './persistence/cargo-identity.mjs';
import {assertCacheReady,CACHE_PROJECT,commitPlanPair} from './persistence/local-cache.mjs';
import {canonicalHash} from './p03/geometry/profile-hash.mjs';
export const PLAN_HISTORY_KEY = 'cargo-optimization-history-v1';
const MAX_HISTORY_BYTES = 820_000;
const newHistory = () => ({ version:1, aircraft:[], pmc:[], currentPmc:null });

export function normalizeHistory(value) {
  if (value?.version !== 1 || !Array.isArray(value.aircraft) || !Array.isArray(value.pmc)) return newHistory();
  return { version:1, aircraft:value.aircraft.slice(0,3), pmc:value.pmc.slice(0,3), currentPmc:value.currentPmc ?? null };
}

export function readHistory(storage = globalThis.localStorage) {
  try { assertCacheReady(storage);return normalizeHistory(expandJson(JSON.parse(storage?.getItem(PLAN_HISTORY_KEY)))); }
  catch { return newHistory(); }
}

export function writeHistory(update, storage = globalThis.localStorage, expectedRaw = storage.getItem(PLAN_HISTORY_KEY), active = null) {
  assertCacheReady(storage);
  assertToken(storage,PLAN_HISTORY_KEY,expectedRaw);
  if (active) assertToken(storage,active.key,active.expectedRaw);
  let original;
  try { original=expectedRaw===null?newHistory():expandJson(JSON.parse(expectedRaw)); }
  catch { preserveRaw(storage,'history',expectedRaw);throw storageError('Geçmiş kayıt okunamıyor. Özgün kayıt korundu; üzerine yazılmadı.'); }
  if(original?.version!==1||!Array.isArray(original.aircraft)||!Array.isArray(original.pmc)){
    preserveRaw(storage,'history',expectedRaw);throw storageError('Geçmiş kayıt sürümü tanınmıyor; özgün kayıt korundu.');
  }
  const proposed=update(normalizeHistory(structuredClone(original)));
  const next={...original,...normalizeHistory(proposed)};
  // Keep the original limit for offline drafts and unbound legacy projects.
  const projectId=storage.getItem(CACHE_PROJECT);
  const limit=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(projectId)?CLOUD_HISTORY_BYTES:MAX_HISTORY_BYTES;
  const byteSize = () => new TextEncoder().encode(JSON.stringify(compactJson(next))).length;
  while (byteSize() > limit && next.pmc.length > 1) next.pmc.pop();
  while (byteSize() > limit && next.aircraft.length > 1) next.aircraft.pop();
  if (byteSize() > limit) throw new Error('Önceki plan bu kayda sığmadı. Açık plan korundu.');
  // UI retention is not archive retention: preserve every displaced snapshot,
  // including an old current plan, before committing the smaller history.
  const retained=new Set([...next.pmc,...next.aircraft,next.currentPmc].filter(Boolean).map(x=>JSON.stringify(x)));
  const removed=[...original.pmc,...original.aircraft,original.currentPmc,...(proposed.pmc??[]),...(proposed.aircraft??[])].filter(Boolean)
    .map(x=>JSON.stringify(x)).filter(raw=>!retained.has(raw));
  persistArchive(storage,removed.map(raw=>({id:'history-snapshot:'+(projectId??'local')+':'+canonicalHash(raw),kind:'history-snapshot',raw,...(projectId?{projectId}:{})})));
  assertToken(storage,PLAN_HISTORY_KEY,expectedRaw);
  const encoded=JSON.stringify(compactJson(next));
  if (active) commitPlanPair(storage,{key:PLAN_HISTORY_KEY,expectedRaw,raw:encoded},active);
  else {
    storage.setItem(PLAN_HISTORY_KEY,encoded);
    if(storage.getItem(PLAN_HISTORY_KEY)!==encoded)throw storageError('Geçmiş kayıt doğrulanamadı.');
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new window.Event('cargo:local-plan-change'));
  return next;
}

// The two tabs share a history key. Rebase only when our own history is unchanged.
export function currentHistoryToken(storage,expectedRaw,scope) {
  assertCacheReady(storage);
  const raw=storage.getItem(PLAN_HISTORY_KEY);
  if (raw===expectedRaw) return raw;
  function section(token) {
    const value=token===null?newHistory():expandJson(JSON.parse(token));
    if (value?.version!==1 || !Array.isArray(value.aircraft) || !Array.isArray(value.pmc))
      throw storageError('Geçmiş kayıt okunamadı.');
    return JSON.stringify(scope==='aircraft'?value.aircraft:[value.pmc,value.currentPmc]);
  }
  if (section(raw)!==section(expectedRaw)) assertToken(storage,PLAN_HISTORY_KEY,expectedRaw);
  return raw;
}

export const cargoKey = cargoDigest;

export function makePmcSnapshot(result, rows, config) {
  const { aiApplied, ...selectedConfig } = config;
  // Persist exact physical placements, without per-piece unused candidates
  // or repeated references to the same geometry in the pallet list.
  const placements = result.placements.map(({candidates,...box})=>box);
  const pallets = result.pallets.map(({items,...pallet})=>({...pallet,items:items.map(item=>item.id)}));
  const { aiApplied: ignoredMarker, ...resultConfig } = result.config ?? {};
  const key=cargoKey(rows);
  const origin=result.validationOrigin?.rows;
  if (origin!=null && cargoKey(origin)!==key) throw storageError('Özgün yük listesi doğrulanamadı.');
  return { at:new Date().toISOString(), cargoKey:key, config:selectedConfig,
    ...(origin==null ? {manifest:structuredClone(rows)} : {}),
    result:{...result,placements,pallets,config:resultConfig} };
}

export function expandPmcSnapshot(snapshot) {
  if (!Array.isArray(snapshot?.result?.placements) || !Array.isArray(snapshot.result.pallets)) return null;
  if (snapshot.result.placements.some(item=>!item || typeof item.id!=='string') ||
      snapshot.result.pallets.some(pallet=>!Array.isArray(pallet?.items))) return null;
  snapshot = structuredClone(snapshot);
  const positions = new Map(snapshot.result.placements.map(item=>[item.id,item]));
  return { ...snapshot.result, pallets:snapshot.result.pallets.map(pallet=>({
    ...pallet,items:pallet.items.map(id=>positions.get(id)??{id}),
  })) };
}

export function pmcRestoreConfig(snapshot, current) {
  const { aiApplied, ...config } = current;
  // Restore archived anchors and the active layout preference. P03.1 distinguishes absent keys
  // from explicit nulls when checking the original calculation inputs.
  for (const key of ['manualXAnchors','highEdgeAnchors','layoutPriority']) {
    if (Object.hasOwn(snapshot.config ?? {},key)) config[key]=snapshot.config[key];
    else delete config[key];
  }
  return config;
}

export function aircraftSnapshot(cargo, plan, locked, deck, selected) {
  return { at:new Date().toISOString(), cargoKey:cargoKey(cargo),
    plan:{...plan}, locked:[...locked],deck,selected };
}
