// Origin-bound, authenticated envelope. Only the Worker can unwrap a refresh token.
// The Supabase user, session and Cargo registry are still checked on every renewal.
export const rememberName='__Host-cargo-remember';
export const lifetime=365*86400;
const enc=new TextEncoder();
const aad=request=>enc.encode('cargo.remember.v1:'+new URL(request.url).origin);
async function key(env){
 const raw=await crypto.subtle.digest('SHA-256',enc.encode('cargo.remember.v1:'+env.CARGO_WORKER_TOKEN));
 return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
export function claims(token){
 try{
  const part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  return JSON.parse(atob(part.padEnd(Math.ceil(part.length/4)*4,'=')));
 }catch{return {}}
}
export async function seal(request,env,tokens,user){
 const sid=claims(tokens.access_token).session_id;
 const refresh=tokens.refresh_token;
 if(!sid||typeof refresh!=='string'||!refresh||refresh.length>1900)throw Error('Invalid session');
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=enc.encode(JSON.stringify({sid,user,refresh,until:Date.now()+lifetime*1000}));
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(request)},await key(env),data);
 return btoa(String.fromCharCode(...iv,...new Uint8Array(encrypted)));
}
export async function openRemember(request,env,value){
 if(!value||value.length>3900)return null;
 try{
  const bytes=Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad(request)},await key(env),bytes.slice(12));
  const info=JSON.parse(new TextDecoder().decode(clear));
  return info.until>Date.now()&&info.user&&info.sid&&info.refresh?info:null;
 }catch{return null}
}
