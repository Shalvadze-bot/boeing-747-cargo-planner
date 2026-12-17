import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import {accountFetch,initialSession,trackSession} from '../src/device-session.mjs';
const env={CARGO_AUTH_MODE:'on',CARGO_AUTH_OTP:'on',SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'pub',CARGO_WORKER_TOKEN:'test-only'};
const origin='https://app.example.test';
const uid=crypto.randomUUID(),email='test@example.test';
const jwt=(sid)=>'test.'+Buffer.from(JSON.stringify({sub:uid,session_id:sid,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.sig';
const token=(sid)=>({access_token:jwt(sid),expires_in:3600,refresh_token:crypto.randomUUID()});
const sessionName='__Host-cargo-session',rememberName='__Host-cargo-remember';
function device(){
 const jar=new Map();
 return {jar,async send(path,body,extra={}){
  const headers={Cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...extra};
  if(body)Object.assign(headers,{'Content-Type':'application/json',Origin:extra.Origin||origin});
  const res=await worker.fetch(new Request(origin+'/api/auth/'+path,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env);
  for(const field of res.headers.getSetCookie()){
   assert.match(field,/; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=/);
   const pair=field.split(';')[0],i=pair.indexOf('=');
   if(field.endsWith('Max-Age=0'))jar.delete(pair.slice(0,i));
   else jar.set(pair.slice(0,i),pair.slice(i+1));
  }
  return res;
 },async login(remember=true){
  await this.send('otp/request',{email});
  const r=await this.send('otp/verify',{email,code:'012345',remember});
  assert.equal(r.status,200);
  assert.equal((await r.json()).remembered,remember);
  if(remember)assert.match(r.headers.get('Set-Cookie'),/Max-Age=31536000/);
 }};
}
function upstream(t){
 const original=globalThis.fetch;
 const cache=new Map(),registered=new Map(),exits=[];
 const state={cache,registered,exits,refreshes:0,enabled:true};
 globalThis.fetch=async(url,opts)=>{
  const u=new URL(url),body=JSON.parse(opts.body??'{}');
  const sid=opts.headers.Authorization?.split('.')[1];
  const session=sid&&JSON.parse(Buffer.from(sid,'base64url')).session_id;
  const unauthorized=()=>new Response(null,{status:401});
  const issue=id=>{const result=token(id);cache.set(id,result);return Response.json(result)};
  if(u.pathname.endsWith('/otp'))return Response.json({});
  if(u.pathname.endsWith('otp_guard'))return Response.json(true);
  if(u.pathname.endsWith('/verify'))return issue(crypto.randomUUID());
  if(u.pathname.endsWith('/token')){
   assert.equal(u.search,'?grant_type=refresh_token');
   state.refreshes++;
   if(state.unavailable)return new Response(null,{status:503});
   const id=[...cache].find(([,data])=>data.refresh_token===body.refresh_token)?.[0];
   return id?issue(id):unauthorized();
  }
  if(!cache.has(session))return unauthorized();
  if(u.pathname.endsWith('/user'))return Response.json({id:uid,email,email_confirmed_at:'yes'});
  if(u.pathname.endsWith('/logout')){
   exits.push(u.search);cache.delete(session);return Response.json({});
  }
  if(u.pathname.endsWith('otp_session')){
   if(body.action==='logout'){registered.delete(session);return Response.json({ok:true});}
   if(!state.enabled)return unauthorized();
   if(body.action.startsWith('complete'))registered.set(session,body.action==='complete_remember');
   if(!registered.has(session)||body.action==='renew'&&!registered.get(session))return unauthorized();
   return Response.json({id:uid,email,role:'admin',owner:'fixture'});
  }
  return unauthorized();
 };
 t.after(()=>{globalThis.fetch=original;trackSession(null)});
 return state;
}
test('phone, home and work use independent renewal chains; logout affects one device only',async t=>{
 const state=upstream(t),devices=[device(),device(),device()];
 for(const d of devices)await d.login();
 assert.equal(state.registered.size,3);
 for(const d of devices){
  const prev=d.jar.get(rememberName);
  for(const data of state.cache.values())assert.ok(!prev.includes(data.refresh_token));
  d.jar.delete(sessionName);
  const resume=await d.send('refresh',{});
  assert.equal(resume.status,200);
  assert.doesNotMatch(await resume.text(),/refresh_token|access_token|fixture/);
  assert.notEqual(prev,d.jar.get(rememberName));
  assert.equal((await d.send('refresh',{})).status,200);
 }
 assert.equal(state.refreshes,3);
 const [phone,home,work]=devices;
 work.jar.delete(sessionName);
 const saved=work.jar.get(rememberName);
 assert.equal((await work.send('logout',{})).status,200);
 assert.deepEqual(state.exits,['?scope=local']);
 assert.equal(work.jar.size,0);
 assert.equal(state.registered.size,2);
 work.jar.set(rememberName,saved);
 assert.equal((await work.send('refresh',{})).status,401);
 for(const d of [phone,home]){
  d.jar.delete(sessionName);
  assert.equal((await d.send('refresh',{})).status,200);
  assert.equal((await (await d.send('session')).json()).member.id,uid);
 }
});
test('default login never persists; cross-origin, stale-tab and corrupted renewals fail closed',async t=>{
 const state=upstream(t),d=device();
 await d.login(false);
 assert.equal(d.jar.has(rememberName),false);
 d.jar.clear();assert.equal((await d.send('refresh',{})).status,401);
 await d.login();
 assert.equal((await d.send('admin',undefined,{'X-Cargo-Account':crypto.randomUUID()})).status,401);
 d.jar.delete(sessionName);
 assert.equal((await d.send('refresh',{}, {Origin:'https://other.test'})).status,403);
 assert.equal((await d.send('refresh',{}, {'X-Cargo-Account':crypto.randomUUID()})).status,401);
 assert.equal((await d.send('refresh')).status,404);
 const value=d.jar.get(rememberName);
 d.jar.set(rememberName,'AAAB'+value.slice(4));
 assert.equal((await d.send('refresh',{})).status,401);
 assert.equal(state.refreshes,0);
 d.jar.set(rememberName,value);
 state.unavailable=true;
 assert.equal((await d.send('refresh',{})).status,503);
 assert.equal(d.jar.get(rememberName),value);
 state.unavailable=false;state.enabled=false;
 assert.equal((await d.send('refresh',{})).status,401);
 assert.equal(d.jar.has(sessionName),false);
});
test('browser restores on launch and coalesces renewal before concurrent operations without retrying writes',async t=>{
 const original=globalThis.fetch;
 t.after(()=>{trackSession(null);globalThis.fetch=original});
 let renewals=0,writes=0;
 globalThis.fetch=async(url,options)=>{
  if(url==='/api/auth/refresh'){
   renewals++;assert.equal(options.method,'POST');
   return Response.json({member:{id:uid},remembered:true,seconds:3600});
  }
  assert.equal(options.headers.get('X-Cargo-Account'),uid);
  writes++;return new Response(null,{status:401});
 };
 const status=await initialSession({mode:'independent',remembered:true,member:null,seconds:0});
 assert.equal(status.member.id,uid);
 assert.equal(renewals,1);
 trackSession({...status,seconds:1});
 await Promise.all([1,2,3].map(()=>accountFetch('/api/projects',{method:'POST',body:'test'})));
 assert.equal(renewals,2);
 assert.equal(writes,3);
});
