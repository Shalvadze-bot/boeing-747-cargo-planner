// A fragment key stays in the browser. Only the opaque file ID is requested.
export async function decryptFile(token, signal) {
  const parts = /^([a-f0-9]{20})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!parts) throw Error('Paylaşım bağlantısı eksik.');
  const keyBytes = Uint8Array.from(atob(parts[2].replace(/-/g,'+').replace(/_/g,'/')+'='), c=>c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const response = await fetch('./shared/'+parts[1]+'.bin', {signal, referrerPolicy:'no-referrer'});
  if (!response.ok) throw Error('Paylaşılan dosya alınamadı.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  try {
    return await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12));
  } catch { throw Error('Bağlantı doğrulanamadı. Tam bağlantıyı kullanın.'); }
}

export async function openSharedList(signal, draft, request) {
  const token = location.hash.slice(6);
  const data = await decryptFile(token,signal);
  const {name,pmc} = JSON.parse(new TextDecoder().decode(data));
  if (typeof name!=='string' || !name.trim() || name.length>80 || pmc?.version!==1 ||
      !Array.isArray(pmc.rows) || !pmc.rows.length || pmc.rows.length>100 ||
      !pmc.rows.every(r=>typeof r.name==='string' && r.name.length<=60 && typeof r.id==='string' &&
        ['length','width','height','weight'].every(k=>Number.isFinite(r[k]) && r[k]>0) &&
        Number.isInteger(r.quantity) && r.quantity>0) ||
      pmc.rows.reduce((n,r)=>n+r.quantity,0)>200) throw Error('Yük listesi geçersiz.');
  signal.throwIfAborted();
  const id = 'shared-'+token.split('.')[0];
  const {projects}=await request('',{signal});
  if (draft) {
    signal.throwIfAborted();
    await request('',{method:'POST',signal,body:{name:'Önceki taslak · '+new Date().toLocaleString('tr-TR'),payload:draft}});
  }
  if (projects.some(p=>p.id===id)) return request('/'+id,{signal});
  return request('',{method:'POST',signal,body:{sharedId:id,name,payload:{version:1,aircraft:null,recovery:[],pmc}}});
}
