import {accountFetch} from './device-session.mjs';
export async function projectRequest(path = '', { method = 'GET', body, signal } = {}) {
  const response = await accountFetch('/api/projects' + path, {
    method, signal, cache: 'no-store',
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const isJson = response.headers.get('Content-Type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok || !isJson) {
    const error = new Error(data?.error || 'Yük listelerine bağlanılamadı.');
    error.status = response.status;
    throw error;
  }
  return data;
}

// A preference is never permission. Request the current server copy through
// accountFetch; never show cached cargo or share a promise between logins.
export function rememberedPath(storage){
  const id=storage.getItem('cargo-last-open-list');
  return !storage.getItem('cargo-cache-transaction-v1') && storage.getItem('cargo-cloud-owner-id')==='sites' &&
    storage.getItem('cargo-cache-project-v1')===id &&
    /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) ? '/'+id : '';
}

export function warmProjects(request=projectRequest){
  if(new URLSearchParams(window.location.search).get('pilot')==='02h')return null;
  let path;
  try{path=rememberedPath(localStorage);}catch{return null;}
  const controller=new AbortController();
  let pending=request(path,{signal:controller.signal}).then(data=>({path,data}),error=>({path,error}));
  return {
    take(){const once=pending;pending=null;return once;},
    cancel(){controller.abort();pending=null;}
  };
}
