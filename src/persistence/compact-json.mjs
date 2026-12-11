import {canonicalHash} from '../p03/geometry/profile-hash.mjs';

// A self-contained dictionary. References are storage details only: decoding
// always returns independent JSON values, never shared mutable object aliases.
export const COMPACT_FORMAT = 'cargo-json-dictionary';
export const MAX_EXPANDED_BYTES = 8_000_000;
const bytes = value => new TextEncoder().encode(value).length;
const fail = () => { throw new Error('Kayıt içeriği doğrulanamadı; özgün veri korundu.'); };
export function compactJson(value) {
  const raw = JSON.stringify(value);
  if (typeof raw !== 'string' || bytes(raw) > MAX_EXPANDED_BYTES) fail();
  const normalized = JSON.parse(raw), counts = new Map();
  const scan = (v, depth = 0) => {
    if (depth > 100) fail();
    const key = JSON.stringify(v);
    if (key.length >= 96) counts.set(key, (counts.get(key) ?? 0) + 1);
    if (v && typeof v === 'object') for (const x of Object.values(v)) scan(x, depth + 1);
  };
  scan(normalized);
  const entries = [], indices = new Map();
  const encode = v => {
    const key = JSON.stringify(v);
    const repeated = key.length >= 96 && counts.get(key) > 1;
    if (repeated && indices.has(key)) return [0, indices.get(key)];
    const node = Array.isArray(v) ? [2, v.map(encode)] : v && typeof v === 'object'
      ? [1, Object.entries(v).map(([k, x]) => [k, encode(x)])] : v;
    if (!repeated) return node;
    const i = entries.length; entries.push(node); indices.set(key, i); return [0, i];
  };
  const root = encode(normalized);
  const packed = {format:COMPACT_FORMAT, version:1, bytes:bytes(raw), digest:canonicalHash(raw), root, entries};
  return bytes(JSON.stringify(packed)) < bytes(raw) ? packed : normalized;
}
export function expandJson(value) {
  if (value?.format !== COMPACT_FORMAT) return structuredClone(value);
  if (value.version !== 1 || !Array.isArray(value.entries) || !Number.isInteger(value.bytes)
    || value.bytes < 0 || value.bytes > MAX_EXPANDED_BYTES || typeof value.digest !== 'string') fail();
  let nodes = 0, stringBytes = 0;
  const decode = (v, stack = new Set(), depth = 0) => {
    if (++nodes > 1_000_000 || depth > 200) fail();
    if (!Array.isArray(v)) {
      if (v !== null && !['string','number','boolean'].includes(typeof v)) fail();
      if (typeof v === 'number' && !Number.isFinite(v)) fail();
      if (typeof v === 'string') { stringBytes += bytes(v); if (stringBytes > MAX_EXPANDED_BYTES) fail(); }
      return v;
    }
    if (v.length !== 2) fail();
    const [type, data] = v;
    if (type === 0) {
      if (!Number.isInteger(data) || data < 0 || data >= value.entries.length || stack.has(data)) fail();
      return decode(value.entries[data], new Set([...stack, data]), depth + 1);
    }
    if (!Array.isArray(data)) fail();
    if (type === 2) return data.map(x => decode(x, stack, depth + 1));
    if (type !== 1) fail();
    const result = {}, keys = new Set();
    for (const pair of data) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || keys.has(pair[0])) fail();
      const [k, x] = pair; keys.add(k); stringBytes += bytes(k); if (stringBytes > MAX_EXPANDED_BYTES) fail();
      Object.defineProperty(result, k, {value:decode(x, stack, depth + 1), enumerable:true, writable:true, configurable:true});
    }
    return result;
  };
  const result = decode(value.root), raw = JSON.stringify(result);
  if (bytes(raw) !== value.bytes || canonicalHash(raw) !== value.digest) fail();
  return result;
}
