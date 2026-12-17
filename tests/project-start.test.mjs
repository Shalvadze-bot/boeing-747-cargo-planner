import test from 'node:test';
import assert from 'node:assert/strict';
import {warmProjects,rememberedPath} from '../src/project-start.mjs';
import {trackSession} from '../src/device-session.mjs';

const id='11111111-1111-4111-8111-111111111111';
const values={'cargo-last-open-list':id,'cargo-cache-project-v1':id,'cargo-cloud-owner-id':'sites'};
globalThis.window={location:{search:''}};
globalThis.localStorage={getItem:key=>values[key]??null};
test('only the matching scoped list gets a direct read',async()=>{
  assert.equal(rememberedPath(localStorage),'/'+id);
  for(const [key,value] of Object.entries({'cargo-last-open-list':'../other','cargo-cache-project-v1':'different','cargo-cloud-owner-id':null,'cargo-cache-transaction-v1':'active'})){
    assert.equal(rememberedPath({getItem:k=>k===key?value:values[k]}),'');
  }
  trackSession({member:{id}});
  const calls=[];
  globalThis.fetch=async (url,opts)=>{calls.push([url,opts.method,opts.cache,opts.headers.get('X-Cargo-Account')]);return Response.json({id});};
  const startup=warmProjects();
  assert.equal((await startup.take()).data.id,id);
  assert.equal(startup.take(),null);
  assert.deepEqual(calls,[['/api/projects/'+id,'GET','no-store',id]]);
});
test('failed or cancelled reads cannot leak into a later session or pilot',async()=>{
  const failed=warmProjects(async()=>{throw Object.assign(Error(),{status:401});});
  assert.equal((await failed.take()).error.status,401);
  const cancelled=warmProjects(async()=>({id}));
  cancelled.cancel();
  assert.equal(cancelled.take(),null);
  window.location.search='?pilot=02h';
  assert.equal(warmProjects(()=>assert.fail()),null);
});
