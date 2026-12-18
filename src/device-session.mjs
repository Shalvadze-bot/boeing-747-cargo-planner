// Metadata only. The access and sealed renewal cookies are HttpOnly.
// Serialize refresh, verification and logout between tabs on this origin.
const lock=task=>globalThis.navigator?.locks?.request
  ? navigator.locks.request('cargo-device-session',task) : task();
let account=null, renewAt=Infinity, pending=null;
export function trackSession(status){
 account=status?.member?.id??null;
 renewAt=status?.remembered?Date.now()+Math.max(0,(Number(status.seconds)||0)-90)*1000:Infinity;
}
async function refresh(expected){
 const response=await fetch('/api/auth/refresh',{method:'POST',credentials:'same-origin',
   cache:'no-store',headers:expected?{'X-Cargo-Account':expected}:{}});
 if(response.status===401||response.status===403)return null;
 if(!response.ok)throw Error('Oturum yenilenemedi. Tekrar deneyin.');
 const data=await response.json();
 if(!data?.member?.id||(expected&&expected!==data.member.id))return null;
 return data;
}
export async function initialSession(status){
 if(status.mode!=='independent')return status;
 if(status.remembered&&(!status.member||status.seconds<=90)){
  const updated=await lock(()=>refresh(status.member?.id));
  status={mode:'independent',...(updated??{member:null})};
 }
 trackSession(status);
 return status;
}
function ensureSession(){
 if(!account||Date.now()<renewAt)return true;
 if(!pending){
  const expected=account;
  pending=lock(async()=>{
   if(account!==expected)return false;
   const result=await refresh(expected);
   if(!result||account!==expected)return false;
   trackSession(result);
   return true;
  }).finally(()=>{pending=null;});
 }
 return pending;
}
export function watchSession(){
 const check=()=>{if(!document.hidden)Promise.resolve(ensureSession()).catch(()=>{});};
 document.addEventListener('visibilitychange',check);
 window.addEventListener('pageshow',check);
 return ()=>{document.removeEventListener('visibilitychange',check);window.removeEventListener('pageshow',check);};
}
export async function accountFetch(url,options={}){
 if(!account)return fetch(url,options);
 const expected=account;
 if(!(await ensureSession())||expected!==account){
  return Response.json({error:'Oturum sona erdi. Yeniden giriş yapın.'},{status:401});
 }
 const headers=new Headers(options.headers);
 headers.set('X-Cargo-Account',expected);
 // Never replay an upload or save. Renew before submitting it.
 return fetch(url,{...options,headers});
}
export async function authFetch(path,options){
 const url='/api/auth/'+path;
 if(path==='admin'||path==='benchmarks')return accountFetch(url,options);
 if(path==='logout'||path==='otp/verify'){
  return lock(async()=>{
   const headers=new Headers(options.headers);
   if(path==='logout'&&account)headers.set('X-Cargo-Account',account);
   const result=await fetch(url,{...options,headers});
   if(path==='logout'&&result.ok)trackSession(null);
   return result;
  });
 }
 return fetch(url,options);
}
