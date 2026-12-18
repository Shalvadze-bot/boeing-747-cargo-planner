import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import {scopedStorage,installScope} from '../src/auth-storage.mjs';
const env={CARGO_AUTH_MODE:'on',CARGO_AUTH_OTP:'on',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'pub',CARGO_WORKER_TOKEN:'private-test'};
const endpoint='https://example.test';
const accountId='11111111-1111-4111-8111-111111111111';
const cookie='__Host-cargo-session=abc.def.ghi';
const request=(path,options={})=>new Request(endpoint+path,options);
const call=(path,options={})=>worker.fetch(request(path,options),env);
const fake=(role='subscriber',verify=true)=>async(url,opts)=>{
 const u=new URL(url);const body=opts.body?JSON.parse(opts.body):null;
 if(u.pathname==='/auth/v1/user')return verify?Response.json({id:accountId,email:'verified@example.com',email_confirmed_at:'now'}):new Response('',{status:401});
 if(u.pathname==='/rest/v1/rpc/cargo_auth_otp_session'){
  assert.equal(body.worker_token,'private-test');
  if(body.action==='members')return Response.json([{email:'verified@example.com',role}]);
  return Response.json({id:accountId,email:'verified@example.com',owner:'actual-owner',role});
 }
 if(u.pathname==='/functions/v1/cargo-sites'){
  assert.equal(body.owner,'actual-owner');
  assert.equal(body.email,'verified@example.com');
  return Response.json([]);
 }
 if(u.pathname==='/rest/v1/rpc/cargo_auth_otp_guard')return Response.json(true);
 if(u.pathname==='/auth/v1/otp')return Response.json({});
 if(u.pathname==='/auth/v1/verify')return Response.json({access_token:'abc.def.ghi',expires_in:3600});
 return new Response('',{status:404});
};
test('guest denied projects, members and writes even with forged Sites headers',async()=>{
 const headers={'oai-authenticated-user-id':'victim','oai-authenticated-user-email':'admin@example.com'};
 for(const path of ['/api/projects','/api/projects/11111111-1111-4111-8111-111111111111?members','/api/auth/admin','/api/auth/benchmarks']){
  const response=await call(path,{headers});assert.equal(response.status,401,path);
 }
 assert.equal((await call('/api/projects',{method:'POST',headers:{...headers,Origin:endpoint}})).status,401);
 const profile=await call('/api/technical-profiles/a330f-curved-v36/1',{headers});
 assert.deepEqual(await profile.json(),{source:'offline'});
});
test('spoofed identity overwritten, subscriber can only access own gateway, admin forbidden',async()=>{
 const original=globalThis.fetch;globalThis.fetch=fake();
 try{
  const headers={Cookie:cookie,'oai-authenticated-user-id':'victim','oai-authenticated-user-email':'admin@example.com'};
  const r=await call('/api/projects',{headers});assert.equal(r.status,200);assert.deepEqual(await r.json(),{projects:[]});
  assert.equal((await call('/api/ai/status',{headers})).status,404);
  assert.equal((await call('/api/auth/admin',{headers})).status,403);
  assert.equal((await call('/api/auth/benchmarks',{headers})).status,403);
 }finally{globalThis.fetch=original}
});
test('unverified token fails closed; admin role only from verified RPC',async()=>{
 const original=globalThis.fetch; globalThis.fetch=fake('admin',false);
 try{
  assert.equal((await call('/api/projects',{headers:{Cookie:cookie}})).status,401);
  assert.equal((await call('/api/auth/benchmarks',{headers:{Cookie:cookie}})).status,401);
  globalThis.fetch=fake('admin');
  const history=await call('/api/auth/benchmarks',{headers:{Cookie:cookie}});
  assert.equal(history.status,200);
  assert.match(history.headers.get('cache-control'),/no-store/);
  assert.ok((await history.json()).cases.full);
  assert.equal((await call('/api/auth/benchmarks',{method:'POST',headers:{Cookie:cookie,Origin:endpoint}})).status,403);
  const r=await call('/api/auth/admin',{headers:{Cookie:cookie}});
  assert.equal(r.status,200);assert.equal((await r.json()).users[0].role,'admin');
 }finally{globalThis.fetch=original}
});
const post=(body,headers={})=>({method:'POST',headers:{'Content-Type':'application/json',Origin:endpoint,...headers},body:JSON.stringify(body)});
test('OTP send and verify issue distinct HttpOnly cookies, no passwords accepted',async()=>{
 const original=globalThis.fetch;const calls=[];globalThis.fetch=async(u,o)=>{calls.push([new URL(u).pathname,JSON.parse(o.body||'null')]);return fake('admin')(u,o)};
 try{
  const email='verified@example.com';
  const sent=await call('/api/auth/otp/request',post({email}));
  assert.equal(sent.status,200);assert.match(sent.headers.get('Set-Cookie'),/__Host-cargo-otp=.*HttpOnly; Secure; SameSite=Strict; Max-Age=600/);
  const challenge=sent.headers.get('Set-Cookie').split(';')[0];
  const r=await call('/api/auth/otp/verify',post({email,code:'012345'},{Cookie:challenge}));
  assert.equal(r.status,200);assert.match(r.headers.get('Set-Cookie'),/__Host-cargo-session=abc.def.ghi; Path=\/; HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await r.json()).member.role,'admin');
  assert.deepEqual(calls.find(c=>c[0]==='/auth/v1/otp')[1],{email,create_user:true});
  assert.deepEqual(calls.find(c=>c[0]==='/auth/v1/verify')[1],{email,token:'012345',type:'email'});
  assert.equal(calls.find(c=>c[0]==='/rest/v1/rpc/cargo_auth_otp_session')[1].action,'complete');
  assert.equal((await call('/api/auth/login',post({email,password:'not-allowed'}))).status,404);
  assert.equal((await call('/api/auth/signup',post({email,password:'not-allowed'}))).status,404);
  assert.equal((await call('/api/auth/otp/request',post({email},{Origin:'https://evil.test'}))).status,403);
 }finally{globalThis.fetch=original}
});
test('invalid or missing challenge and wrong code cannot create session',async()=>{
 const original=globalThis.fetch;let provider=0;
 globalThis.fetch=async(u,o)=>{if(new URL(u).pathname==='/auth/v1/verify'){provider++;return new Response('',{status:403})}return fake()(u,o)};
 try{
  const email='verified@example.com', challenge='__Host-cargo-otp=11111111-1111-4111-8111-111111111111';
  for(const code of ['12345','abcdef','1234567'])assert.equal((await call('/api/auth/otp/verify',post({email,code},{Cookie:challenge}))).status,401);
  assert.equal((await call('/api/auth/otp/verify',post({email,code:'123456'}))).status,401);
  assert.equal(provider,0);
  const r=await call('/api/auth/otp/verify',post({email,code:'123456'},{Cookie:challenge}));
  assert.equal(r.status,401);assert.equal(r.headers.get('Set-Cookie'),null);assert.equal(provider,1);
 }finally{globalThis.fetch=original}
});
test('unknown or throttled addresses never reach email provider; denied attempt never reaches verifier',async()=>{
 const original=globalThis.fetch;let provider=0;
 globalThis.fetch=async(u,o)=>{if(new URL(u).pathname==='/rest/v1/rpc/cargo_auth_otp_guard')return Response.json(false);provider++;throw Error('unexpected provider')};
 try{
  const r=await call('/api/auth/otp/request',post({email:'unknown@example.com'}));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true});
  assert.match(r.headers.get('Set-Cookie'),/__Host-cargo-otp=/);
  assert.equal((await call('/api/auth/otp/verify',post({email:'unknown@example.com',code:'123456'},{Cookie:r.headers.get('Set-Cookie').split(';')[0]}))).status,401);
  assert.equal(provider,0);
 }finally{globalThis.fetch=original}
});
test('OTP feature stays disabled until deployment gate and guest demo remains accessible',async()=>{
 const r=await worker.fetch(request('/api/auth/otp/request',post({email:'verified@example.com'})),{...env,CARGO_AUTH_OTP:'off'});assert.equal(r.status,503);
 const profile=await call('/api/technical-profiles/a330f-curved-v36/1');assert.deepEqual(await profile.json(),{source:'offline'});
});
test('guest memory and per-account browser cache cannot read or overwrite V69 or other account',()=>{
 const storage=scopedStorage(null,'');
 storage.setItem('cargo-pmc-v1','secret V69');
 const a=scopedStorage(storage,'a:');const b=scopedStorage(storage,'b:');const guest=scopedStorage(null,'');
 a.setItem('cargo-pmc-v1','a plan');b.setItem('cargo-pmc-v1','b plan');
 assert.equal(guest.getItem('cargo-pmc-v1'),null);guest.setItem('cargo-pmc-v1','guest');
 assert.equal(a.getItem('cargo-pmc-v1'),'a plan');assert.equal(b.getItem('cargo-pmc-v1'),'b plan');
 guest.clear();a.clear();assert.equal(storage.getItem('cargo-pmc-v1'),'secret V69');assert.equal(b.getItem('cargo-pmc-v1'),'b plan');
 const win={localStorage:storage,sessionStorage:storage,indexedDB:{open:()=>{throw Error('must not open')}}};
 installScope(null,win);assert.equal(win.localStorage.getItem('cargo-pmc-v1'),null);assert.equal(win.indexedDB,undefined);
});
test('auth requests work on Workers without fetch_redirect_error and reject upstream redirects',async()=>{
 const original=globalThis.fetch;
 try{
  let provider=0;
  globalThis.fetch=async(url,opts)=>{
   assert.equal(opts.redirect,'manual');
   if(new URL(url).pathname==='/rest/v1/rpc/cargo_auth_otp_guard')return new Response('',{status:302,headers:{Location:'https://untrusted.example/'}});
   provider++;
   throw Error('redirect must not be followed');
  };
  const rejected=await call('/api/auth/otp/request',post({email:'verified@example.com'}));
  assert.equal(rejected.status,503);assert.equal(rejected.headers.get('Set-Cookie'),null);assert.equal(provider,0);
  globalThis.fetch=async(url,opts)=>{assert.equal(opts.redirect,'manual');return fake('admin')(url,opts)};
  assert.equal((await call('/api/auth/otp/request',post({email:'verified@example.com'}))).status,200);
 }finally{globalThis.fetch=original}
});
