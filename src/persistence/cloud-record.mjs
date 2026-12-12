import {compactJson,expandJson,MAX_EXPANDED_BYTES} from './compact-json.mjs';
import {canonicalHash,canonicalJson} from '../p03/geometry/profile-hash.mjs';

// The existing DB transaction stores plan + immutable archive together. No
// separate upload can succeed while the expected-version plan save fails.
export const CLOUD_RECORD = 'cargo-project-record';
const invalid = () => { throw Object.assign(new Error('Arşiv kaydı doğrulanamadı. Özgün plan korundu.'),{status:400}); };
const size = v => new TextEncoder().encode(JSON.stringify(v)).length;
export function validPlanPayload(v) {
  return v && typeof v === 'object' && !Array.isArray(v) && v.version === 1 &&
    (v.aircraft === null || (v.aircraft && typeof v.aircraft === 'object' && !Array.isArray(v.aircraft))) &&
    (v.pmc === null || (v.pmc && typeof v.pmc === 'object' && !Array.isArray(v.pmc))) &&
    (v.recovery === undefined || Array.isArray(v.recovery));
}
export function openCloudRecord(stored) {
  if (stored?.storageFormat !== CLOUD_RECORD) return {payload:structuredClone(stored),archive:[],legacy:true};
  if (stored.storageVersion !== 1) invalid();
  const record = expandJson(stored.document);
  if (!validPlanPayload(record?.payload) || !Array.isArray(record.archive)) invalid();
  const ids = new Set();
  for (const entry of record.archive) {
    if (!entry || !['history-snapshot','legacy-payload'].includes(entry.kind) || ids.has(entry.id)
      || entry.id !== entry.kind + ':' + canonicalHash(entry.value)) invalid();
    ids.add(entry.id);
  }
  return {...record,legacy:false};
}
function snapshots(payload) {
  const h = payload?.optimizationHistory;
  if (h?.version !== 1 || !Array.isArray(h.pmc) || !Array.isArray(h.aircraft)) return [];
  return [...h.pmc,...h.aircraft,h.currentPmc].filter(Boolean);
}
// Native writes only provide the active plan and archive candidates. SQL
// deduplicates them against the immutable prefix already held by the project.
export function collectSections(previous, payload, pending = []) {
  if (!validPlanPayload(payload) || payload.storageFormat === CLOUD_RECORD || !Array.isArray(pending)) invalid();
  const old = previous == null ? {payload:null,archive:[],legacy:false} : openCloudRecord(previous);
  const archive = [...old.archive], ids = new Map(archive.map(e => [e.id,e]));
  const append = (kind,value) => {
    const id=kind+':'+canonicalHash(value), existing=ids.get(id);
    if (existing) { if (canonicalJson(existing.value)!==canonicalJson(value)) invalid(); return; }
    const entry={id,kind,value:structuredClone(value)}; ids.set(id,entry); archive.push(entry);
  };
  // Retain the entire original legacy document before changing its storage form.
  if (old.legacy) append('legacy-payload',old.payload);
  for (const v of [...snapshots(old.payload),...snapshots(payload),...pending]) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
    append('history-snapshot',v);
  }
  return {payload,archive};
}

export function storeCloudRecord(previous, payload, pending = []) {
  const document=collectSections(previous,payload,pending);
  if (size(document)>MAX_EXPANDED_BYTES) throw Object.assign(new Error('Arşiv kapasitesi aşıldı. Önceki kayıt korundu.'),{status:413});
  return {version:1,aircraft:null,pmc:null,recovery:[],storageFormat:CLOUD_RECORD,storageVersion:1,document:compactJson(document)};
}
