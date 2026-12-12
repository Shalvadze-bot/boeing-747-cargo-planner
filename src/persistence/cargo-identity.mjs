import {canonicalHash} from '../profiles/profile-hash.mjs';

const prefix = 'cargo-v2:sha256:';
export function cargoDigest(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Yük listesi okunamadı.');
  // Hash the persisted representation, including extensions and array order.
  return prefix + canonicalHash(JSON.parse(JSON.stringify(rows)));
}

export function matchesCargo(key, rows) {
  if (typeof key !== 'string' || !Array.isArray(rows)) return false;
  if (key.startsWith('[')) {
    if (key === JSON.stringify(rows)) return true;
    // Older JSONB documents may return object properties in a different order.
    try { return cargoDigest(JSON.parse(key)) === cargoDigest(rows); }
    catch { return false; }
  }
  return key.startsWith(prefix) && key === cargoDigest(rows);
}

// A digest cannot reconstruct the original manifest. Only use archived inputs.
export function snapshotRows(snapshot) {
  const key = snapshot.cargoKey;
  const rows = key?.startsWith('[') ? JSON.parse(key)
    : snapshot.result?.validationOrigin?.rows ?? snapshot.manifest;
  if (!matchesCargo(key, rows)) throw new Error('Özgün yük listesi doğrulanamadı.');
  return rows;
}
