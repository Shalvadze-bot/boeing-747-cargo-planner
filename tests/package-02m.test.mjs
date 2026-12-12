import test from 'node:test';
import assert from 'node:assert/strict';
import {serveProfile} from '../worker/profile-route.mjs';
import {endpoint,reference,catalogHash} from '../src/profiles/profile-session.mjs';
import {localProfileProvider} from '../src/profiles/local-profile-provider.mjs';

const profile=localProfileProvider.getProfile(reference.id,reference.revision);
const {researchEvidence,...catalog}=localProfileProvider.getCatalog();
const expected={source:'database',...reference,catalogHash,profile,catalog};
const headers={'oai-authenticated-user-id':'fixture','oai-authenticated-user-email':'example@example.invalid'};
const url='https://test.invalid'+endpoint;
const env={CARGO_TECH_SOURCE:'database',SUPABASE_URL:'https://db.invalid',
  SUPABASE_PUBLISHABLE_KEY:'test',CARGO_WORKER_TOKEN:'a'.repeat(64)};
const request=()=>new Request(url,{headers});
let i=0;
const session=()=>import('../src/profiles/profile-session.mjs?instance='+(++i));

test('02-M serves one revision to signed-in readers only',async()=>{
  assert.equal((await serveProfile(new Request(url),env)).status,401);
  for (const method of ['PUT','DELETE','PATCH','POST'])
    assert.equal((await serveProfile(new Request(url,{method,headers}),env)).status,405);
  for (const suffix of ['0','?rev=2'])
    assert.equal((await serveProfile(new Request(url+suffix,{headers}),env)).status,404);
  const local=await (await session()).startProfileSession(()=>serveProfile(request(),{}));
  assert.equal(local.source,'offline');
  assert.deepEqual(local.catalog,catalog);
  assert.deepEqual(local.profile,profile);
});

test('02-M verifies both digests and pins one immutable session without passing visitor data',async t=>{
  const f=t.mock.method(globalThis,'fetch',async()=>Response.json({profile,catalog}));
  const s=await session();
  const load=()=>serveProfile(request(),env);
  const [a,b]=await Promise.all([s.startProfileSession(load),s.startProfileSession(load)]);
  assert.equal(a,b);
  assert.equal(a.source,'database');
  assert.equal(s.bindProvider().getProfile(reference.id,1),a.profile);
  assert.equal(f.mock.callCount(),1);
  const [target,opt]=f.mock.calls[0].arguments;
  assert.equal(target.href,env.SUPABASE_URL+'/functions/v1/cargo-profile');
  assert.deepEqual(Object.keys(opt.headers).sort(),['X-Cargo-Worker-Token','apikey']);
  assert.equal(opt.body,undefined);
  assert.throws(()=>{a.profile.contour.points[0][0]++});
  assert.throws(()=>{Object.values(a.catalog.aircraftPositions)[0][0].label='changed'});
  await assert.rejects(s.acceptWorkerProfile(a));
});

test('02-M fails closed on altered profiles, positions, revisions and malformed responses',async t=>{
  for(const change of [v=>v.profile.contour.points[0][0]++,v=>v.profile.revision++,
    v=>Object.values(v.catalog.aircraftPositions)[0].pop(),v=>delete v.catalog]){
    const data=structuredClone(expected);
    change(data);
    const f=t.mock.method(globalThis,'fetch',async()=>Response.json(data));
    assert.equal((await serveProfile(request(),env)).status,422);
    f.mock.restore();
    const s=await session();
    await assert.rejects(s.startProfileSession(()=>Response.json(data)));
    assert.throws(s.bindProvider);
    await assert.rejects((await session()).acceptWorkerProfile(data));
  }
  for(const patch of [{source:'offline'},{revision:2},{hash:null},{catalogHash:'bad'}])
    await assert.rejects((await session()).startProfileSession(()=>Response.json({...expected,...patch})));
});

test('02-M uses the verified local revision on transport failure only',async t=>{
  for(const status of [401,403,404,422,500,502,503,504]){
    const f=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status}));
    const s=await session();
    const p=s.startProfileSession(()=>serveProfile(request(),env));
    if([502,503,504].includes(status))assert.deepEqual(await p,{profile,catalog,source:'offline'});
    else await assert.rejects(p);
    f.mock.restore();
  }
  const local=await (await session()).startProfileSession(()=>{throw new TypeError('offline')});
  assert.deepEqual(local,{profile,catalog,source:'offline'});
});
