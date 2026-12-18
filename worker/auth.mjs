import benchmarkHistory from './benchmark-history.json' with {type:'json'};
import {rememberName,lifetime,claims,seal,openRemember} from './remember.mjs';
const cookieName='__Host-cargo-session';
const challengeName='__Host-cargo-otp';
export const respond=(body,status=200,headers={})=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',...headers}});
const fail=()=>respond({error:'Giriş veya erişim doğrulanamadı.'},401);
const denied=()=>respond({error:'Bu işlem için yetkiniz yok.'},403);
const originOk=r=>r.headers.get('Origin')===new URL(r.url).origin;
const readCookie=(r,name)=>r.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
const tokenOf=r=>readCookie(r,cookieName);
const configOk=e=>Boolean(e.SUPABASE_URL&&e.SUPABASE_PUBLISHABLE_KEY&&e.CARGO_WORKER_TOKEN);
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const cookie=(token,age,name=cookieName)=>name+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const address=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())?v.trim().toLowerCase():null;
async function supa(env,path,token,body){
 const headers={apikey:env.SUPABASE_PUBLISHABLE_KEY,Accept:'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 if(body!==undefined)headers['Content-Type']='application/json';
 // Older Workers compatibility dates reject redirect:'error' before sending.
 // Manual redirect mode plus explicit rejection preserves fail-closed behavior.
 const response=await fetch(new URL(path,env.SUPABASE_URL),{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(8000)});
 if(response.status>=300&&response.status<400)throw Error('Unexpected auth upstream redirect');
 return response;
}
export async function identity(env,token,action='session',extra={}){
 if(!configOk(env)||!token||token.length>7000||!jwt.test(token))return null;
 try{
  const result=await supa(env,'/auth/v1/user',token);
  if(!result.ok)return null;
  const user=await result.json();
  if(!user.id||!user.email_confirmed_at||user.is_anonymous===true||!user.email)return null;
  const reply=await supa(env,'/rest/v1/rpc/cargo_auth_otp_session',token,{worker_token:env.CARGO_WORKER_TOKEN,action,...extra});
  if(!reply.ok)return null;
  const value=await reply.json();
  if(!['session','complete','complete_remember','renew'].includes(action))return value;
  if(value?.id!==user.id||value.email!==user.email.toLowerCase()||!['admin','subscriber'].includes(value.role)||!value.owner)return null;
  return value;
 }catch{return null}
}
const safeMember=m=>({id:m.id,email:m.email,role:m.role});
const matchesAccount=(r,id)=>!r.headers.has('X-Cargo-Account')||r.headers.get('X-Cargo-Account')===id;
const remaining=token=>Math.max(0,Math.min(3600,(Number(claims(token).exp)||0)-Math.floor(Date.now()/1000)));
function clearCookies(response){
 for(const name of [cookieName,rememberName,challengeName])response.headers.append('Set-Cookie',cookie('',0,name));
 return response;
}
async function signedIn(request,env,result,member,remember){
 const age=Math.min(3600,Math.max(1,Number(result.expires_in)||0));
 const value=remember?await seal(request,env,result,member.id):'';
 const response=respond({member:safeMember(member),remembered:remember,seconds:age});
 response.headers.append('Set-Cookie',cookie(result.access_token,age));
 response.headers.append('Set-Cookie',cookie(value,remember?lifetime:0,rememberName));
 response.headers.append('Set-Cookie',cookie('',0,challengeName));
 return response;
}
async function exchange(env,info){
 const res=await supa(env,'/auth/v1/token?grant_type=refresh_token',null,{refresh_token:info.refresh});
 if(res.status===400||res.status===401||res.status===403)return null;
 if(!res.ok)throw Error('Refresh unavailable');
 const result=await res.json();
 const jwtClaims=claims(result.access_token);
 if(jwtClaims.session_id!==info.sid||jwtClaims.sub!==info.user)return null;
 return result;
}
async function renew(request,env,token){
 const info=await openRemember(request,env,readCookie(request,rememberName));
 if(!info||!matchesAccount(request,info.user))return fail();
 if(token&&claims(token).session_id!==info.sid)return fail();
 try{
  // Another tab may have completed a rotation while this one waited.
  if(token&&remaining(token)>120){
   const member=await identity(env,token);
   if(member?.id!==info.user)return fail();
   return respond({member:safeMember(member),remembered:true,seconds:remaining(token)});
  }
  const result=await exchange(env,info);
  if(!result)return fail();
  const member=await identity(env,result.access_token,'renew');
  if(member?.id!==info.user)return fail();
  return signedIn(request,env,result,member,true);
 }catch{return respond({error:'Oturum şu an yenilenemedi. Tekrar deneyin.'},503)}
}
async function json(request){
 if(!request.headers.get('Content-Type')?.startsWith('application/json'))throw Error();
 const raw=await request.text();
 if(raw.length>4096)throw Error();
 return JSON.parse(raw);
}
async function guard(env,action,email,challenge){
 const reply=await supa(env,'/rest/v1/rpc/cargo_auth_otp_guard',null,{worker_token:env.CARGO_WORKER_TOKEN,action,target_email:email,challenge_id:challenge});
 if(!reply.ok)throw Error('OTP guard unavailable');
 return (await reply.json())===true;
}
export async function authRoute(request,env){
 const path=new URL(request.url).pathname;
 if(env.CARGO_AUTH_MODE!=='on')return path==='/api/auth/session'?respond({mode:'legacy'}):respond({error:'Kapalı.'},404);
 if(!configOk(env))return respond({error:'Giriş yapılandırması eksik.'},503);
 if(request.method!=='GET'&&!originOk(request))return denied();
 const token=tokenOf(request);
 if(path==='/api/auth/session'&&request.method==='GET'){
  const member=await identity(env,token);
  const remembered=!!readCookie(request,rememberName);
  return respond({mode:'independent',member:member?safeMember(member):null,remembered,seconds:remaining(token)});
 }
 if(path==='/api/auth/refresh'&&request.method==='POST'){
  if(env.CARGO_AUTH_OTP!=='on')return fail();
  return renew(request,env,token);
 }
 if(path==='/api/auth/logout'&&request.method==='POST'){
  const info=await openRemember(request,env,readCookie(request,rememberName));
  const account=claims(token).sub||info?.user;
  if(account&&!matchesAccount(request,account))return denied();
  let current=token;
  if(info&&(!token||remaining(token)<15)){
   try{current=(await exchange(env,info))?.access_token||token;}catch{}
  }
  if(current&&jwt.test(current)){
   // Retire this device in both registries, never other sessions of the user.
   await identity(env,current,'logout');
   try{await supa(env,'/auth/v1/logout?scope=local',current,{});}catch{}
  }
  return clearCookies(respond({ok:true}));
 }
 // Public enablement is held until the dashboard template, SMTP and delivery
 // tests pass. Existing V69 and saved V70 are not modified.
 if(path==='/api/auth/otp/request'&&request.method==='POST'){
  if(env.CARGO_AUTH_OTP!=='on')return respond({error:'E-posta ile giriş henüz etkin değil.'},503);
  try{
   const email=address((await json(request)).email);
   if(!email)return respond({error:'Geçerli bir e-posta adresi girin.'},400);
   const challenge=crypto.randomUUID();
   const prior=readCookie(request,challengeName);
   const allowed=await guard(env,'begin',email,challenge);
   if(allowed){
    // Never trust client-supplied create-user flags, metadata, or roles.
    // Only already approved registry addresses reach Supabase.
    await supa(env,'/auth/v1/otp',null,{email,create_user:true}).catch(()=>null);
   }
   // Identical status/body for unknown, disabled, cooldown and delivery failure.
   // Do not expose provider errors or account existence.
   return respond({ok:true},200,{'Set-Cookie':cookie(allowed?challenge:(uuid.test(prior||'')?prior:challenge),600,challengeName)});
  }catch{return respond({error:'Kod isteği işlenemedi. Daha sonra tekrar deneyin.'},503)}
 }
 if(path==='/api/auth/otp/verify'&&request.method==='POST'){
  if(env.CARGO_AUTH_OTP!=='on')return respond({error:'E-posta ile giriş henüz etkin değil.'},503);
  try{
   const input=await json(request),email=address(input.email),code=input.code;
   const challenge=readCookie(request,challengeName);
   if(!email||typeof code!=='string'||!/^\d{6}$/.test(code)||!uuid.test(challenge||''))return fail();
   if(!await guard(env,'attempt',email,challenge))return fail();
   const res=await supa(env,'/auth/v1/verify',null,{email,token:code,type:'email'});
   if(!res.ok)return fail();
   const result=await res.json();
   const remember=input.remember===true;
   if(remember&&!result.refresh_token)return fail();
   const member=await identity(env,result.access_token,remember?'complete_remember':'complete',{challenge_id:challenge});
   if(!member||member.email!==email)return fail();
   return await signedIn(request,env,result,member,remember);
  }catch{return fail()}
 }
 if(path==='/api/auth/admin'||path==='/api/auth/benchmarks'){
  const member=await identity(env,token);
  if(!member||!matchesAccount(request,member.id))return fail();
  if(member.role!=='admin')return denied();
  if(path==='/api/auth/benchmarks')return request.method==='GET'?respond(benchmarkHistory):denied();
  if(request.method==='GET'){
   const users=await identity(env,token,'members');
   return Array.isArray(users)?respond({users}):denied();
  }
  if(request.method==='POST'){
   try{
    const {email,enabled}=await json(request);
    if(typeof email!=='string'||typeof enabled!=='boolean')return denied();
    const result=await identity(env,token,'subscriber',{target_email:email,target_enabled:enabled});
    return result?.ok?respond({ok:true}):denied();
   }catch{return denied()}
  }
 }
 return respond({error:'Bulunamadı.'},404);
}
export async function authorizedRequest(request,env,adminOnly=false){
 if(env.CARGO_AUTH_MODE!=='on')return request;
 const member=await identity(env,tokenOf(request));
 if(!member||!matchesAccount(request,member.id))return fail();
 if(adminOnly&&member.role!=='admin')return denied();
 const headers=new Headers(request.headers);
 for(const name of [...headers.keys()])if(name.startsWith('oai-authenticated-user-'))headers.delete(name);
 headers.set('oai-authenticated-user-id',member.owner);
 headers.set('oai-authenticated-user-email',member.email);
 return new Request(request,{headers});
}
