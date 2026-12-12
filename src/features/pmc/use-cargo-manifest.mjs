import {withLocalWriteLock} from '../../persistence/write-lock.mjs';
import {assertToken,storageError} from '../../persistence/archive.mjs';
import {assertCacheReady,cacheSession,assertCacheSession} from '../../persistence/local-cache.mjs';
import { useEffect, useState, useRef } from 'react';
import { DEFAULT_CONFIG, SAMPLE_CARGO } from '../../pmc-engine.mjs';

const STORE = 'cargo-pmc-v1';
const COLORS = ['#4bb5f7', '#fb9a57', '#a98bf5', '#50d2ad', '#ee759d', '#e1cb57', '#78a7ff', '#bcdd77'];
function nextColor(index) {
  if (index < COLORS.length) return COLORS[index];
  const h = ((index - COLORS.length) * 137.508 + 15) % 360 / 60;
  const c = 0.62, x = c * (1 - Math.abs(h % 2 - 1)), m = 0.22;
  const [r,g,b] = h < 1 ? [c,x,0] : h < 2 ? [x,c,0] : h < 3 ? [0,c,x] : h < 4 ? [0,x,c] : h < 5 ? [x,0,c] : [c,0,x];
  return '#' + [r,g,b].map(v => Math.round((v+m)*255).toString(16).padStart(2,'0')).join('');
}
export const defaultCargoColor = index => COLORS[index % COLORS.length];
export const freshRows = () => SAMPLE_CARGO.map((row, i) => ({ ...row, color: defaultCargoColor(i) }));
function restore() {
  try {
    assertCacheReady(localStorage);
    const raw=localStorage.getItem(STORE);
    const saved = JSON.parse(raw);
    if (saved?.version === 1 && Array.isArray(saved.rows) && saved.rows.length <= 100 && saved.config && typeof saved.config === 'object') {
      const ids = saved.rows.map(row => row?.id);
      if (ids.every(id => typeof id === 'string' && id.length < 80) && new Set(ids).size === ids.length && saved.rows.every(row => typeof row.name === 'string' && row.name.length <= 60 && ['length','width','height','quantity','weight'].every(key => row[key] == null || typeof row[key] === 'number' || typeof row[key] === 'string') && typeof row.stackable === 'boolean' && typeof row.allowRotation === 'boolean')) {
        return { rows: saved.rows, config: { ...DEFAULT_CONFIG, ...saved.config }, storageToken:raw };
      }
    }
  } catch { /* Preserve unreadable storage; never overwrite it with examples. */ }
  let raw;try{raw=localStorage.getItem(STORE);}catch{raw='unreadable';}
  return { rows: raw===null?freshRows():[], config: { ...DEFAULT_CONFIG }, storageToken:raw, storageBlocked:raw!==null };
}

export function useCargoManifest({ viewOnly, cloudBacked }) {
  const [initial] = useState(restore);
  const session = useRef(cacheSession(localStorage));
  const persistedPmc = useRef(initial.storageToken);
  const [storageBlocked,setStorageBlocked] = useState(!!initial.storageBlocked);
  viewOnly = viewOnly || storageBlocked;
  const [rows, setRows] = useState(initial.rows);
  const [config, setConfig] = useState(initial.config);
  const [error, setError] = useState(initial.storageBlocked?'Kayıt okunamadı. Özgün yük bilgileri korundu; bu kayıt değiştirilemez.':'');
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    if (viewOnly || (cloudBacked && rows === initial.rows && config === initial.config)) return;
    let cancelled=false;
    withLocalWriteLock(()=>{
      if(cancelled)return;
      assertCacheSession(localStorage,session.current);assertToken(localStorage,STORE,persistedPmc.current);
      const raw=JSON.stringify({...JSON.parse(persistedPmc.current??'{}'),version:1,rows,config});
      if (raw===persistedPmc.current) return;
      localStorage.setItem(STORE,raw);
      if(localStorage.getItem(STORE)!==raw)throw storageError('Yük kaydı doğrulanamadı.');
      persistedPmc.current=raw;
    }).then(()=>{if(!cancelled){setSaved(true);window.dispatchEvent(new window.Event('cargo:local-plan-change'));}})
      .catch(e=>{if(!cancelled){setSaved(false);setError(e.message);if(e.code==='STALE')setStorageBlocked(true);}});
    return()=>{cancelled=true;};
  }, [rows, config, initial, viewOnly, cloudBacked]);
  useEffect(()=>{
    const listener=e=>{if((e.key===STORE||e.key==='cargo-cache-session-v1'||e.key===null)&&(localStorage.getItem(STORE)!==persistedPmc.current||cacheSession(localStorage)!==session.current)){setStorageBlocked(true);setSaved(false);setError('Yük listesi başka bir sekmede değişti. Yenilemeden kayıt yapılmaz.');}};
    window.addEventListener('storage',listener);return()=>window.removeEventListener('storage',listener);
  },[]);

  function withManifest(nextRows,nextConfig,write) {
    assertCacheSession(localStorage,session.current);
    const expectedRaw=persistedPmc.current;
    assertToken(localStorage,STORE,expectedRaw);
    const raw=JSON.stringify({...JSON.parse(expectedRaw??'{}'),version:1,rows:nextRows,config:nextConfig});
    const result=write({key:STORE,expectedRaw,raw});
    persistedPmc.current=raw;
    return result;
  }
  function updateRow(id, key, value) { setRows(previous => previous.map(row => {
    if (row.id !== id) return row;
    if (key === 'orientationMode') return {...row, orientationMode:value, pieceOrientations:{}};
    if (key === 'quantity') return {...row, quantity:value, pieceOrientations:Object.fromEntries(Object.entries(row.pieceOrientations||{}).filter(([i])=>Number(i)<=Number(value)))};
    return {...row, [key]: value};
  })); }
  function updateConfig(key, value) { setConfig(previous => ({ ...previous, [key]: value })); }
  function addRow() {
    setRows(previous => [...previous, { id: `K${String(Math.max(0, ...previous.map(row => Number(row.id.match(/^K(\d+)$/)?.[1]) || 0)) + 1).padStart(2, '0')}`, name: `Yük ${previous.length + 1}`, length: 100, width: 80, height: 60, quantity: 1, weight: '', stackable: false, allowRotation: true, color: Array.from({length:200}, (_, i) => nextColor(i)).find(color => !previous.some(row => row.color === color)) || nextColor(previous.length) }]);
  }
  function importRows(incoming) {
    if (rows.length + incoming.length > 100) { setError('Yük listesi en fazla 100 satır olabilir. Önce mevcut satırları azaltın.'); return false; }
    const next = [...rows];
    let maxId = Math.max(0, ...next.map(row => Number(row.id.match(/^K(\d+)$/)?.[1]) || 0));
    for (const item of incoming) {
      const color = Array.from({length:200}, (_, i) => nextColor(i)).find(candidate => !next.some(row => row.color === candidate)) || nextColor(next.length);
      next.push({...item, id: `K${String(++maxId).padStart(2,'0')}`, color});
    }
    setRows(next); setError(''); return true;
  }
  return { error, setError, storageBlocked, withManifest, initial, rows, setRows, config, setConfig, saved, updateRow, updateConfig, addRow, importRows };
}
