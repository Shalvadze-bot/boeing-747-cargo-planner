import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import {installStorageLocks} from './helpers/storage-locks.mjs';
import {compactJson,expandJson} from '../src/persistence/compact-json.mjs';
import {openCloudRecord} from '../src/persistence/cloud-record.mjs';
import worker from '../worker/index.js';
import {benchmarkFixture} from '../scripts/benchmark-persistence.mjs';
import {persistArchive} from '../src/persistence/archive.mjs';
import {CACHE_PROJECT,CACHE_SESSION} from '../src/persistence/local-cache.mjs';
const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true});
installStorageLocks(dom.window);
const {createRoot}=await import('react-dom/client');
const output=resolve(`node_modules/.cache/p01b-cloud-${process.pid}.mjs`);
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/CloudPlanGate.jsx'],outfile:output,bundle:true,loader:{'.css':'empty'},platform:'node',format:'esm',packages:'external',jsx:'automatic',plugins:[{name:'controls',setup(b){
 b.onResolve({filter:/^\.\/App$/},()=>({path:'app',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},()=>({loader:'jsx',resolveDir:process.cwd(),contents:`export function App(p){return <><h1>{p.cloudProjectName}</h1><output>{p.syncState}</output><button onClick={p.onSaveProject}>save</button></>}`}));
}}]});
const {CloudPlanGate}=await import(pathToFileURL(output));
let root;
async function start({payload=benchmarkFixture(1)}={}){
 localStorage.clear();const calls=[],record={id:'00000000-0000-4000-8000-000000000001',name:'TEST',can_edit:true,updated_at:'v1',payload};
 const env={SUPABASE_URL:'https://db.invalid',SUPABASE_PUBLISHABLE_KEY:'test',CARGO_WORKER_TOKEN:'a'.repeat(64)};
 globalThis.fetch=async(url,options={})=>{
  if(String(url).startsWith('https://db.invalid')) {
   const body=JSON.parse(options.body);
   if(body.operation==='list')return Response.json([{...record,payload:undefined}]);
   if(body.operation==='read')return Response.json(record);
   if(body.operation==='presence')return Response.json({updated_at:record.updated_at,online:[]});
   if(body.operation==='save'){
    if(body.expected!==record.updated_at)return Response.json({error:'conflict'},{status:409});
    record.payload=body.payload;record.updated_at='v'+(Number(record.updated_at.slice(1))+1);return Response.json({updated_at:record.updated_at});
   }
   throw Error('unexpected RPC');
  }
  if(options.method==='PATCH')calls.push(JSON.parse(options.body));
  return worker.fetch(new Request('https://test.invalid'+url,{...options,headers:{...options.headers,Origin:'https://test.invalid','oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@test.invalid'}}),env);
 };
 root=createRoot(document.querySelector('#root'));await act(async()=>root.render(React.createElement(CloudPlanGate)));return {calls,record};
}
const save=()=>act(async()=>document.querySelector('button').click());
const stop=()=>act(async()=>root.unmount());
test('01B real gate sends compact payload; Worker persists and reopens exact plan',async()=>{
 const payload=benchmarkFixture(30,true),{calls,record}=await start({payload});
 try{assert.equal(localStorage.getItem(CACHE_PROJECT),record.id);await save();assert.equal(document.querySelector('output').textContent,'saved');assert.ok(calls[0].packed);assert.deepEqual(openCloudRecord(record.payload).payload,payload);assert.deepEqual(expandJson(JSON.parse(localStorage.getItem('cargo-optimization-history-v1'))),payload.optimizationHistory);}finally{await stop();}
});
test('01B cloud outbox uploads only the active project snapshots',async()=>{
 const {record}=await start();try{
  persistArchive(localStorage,[{id:'own',kind:'history-snapshot',projectId:record.id,raw:JSON.stringify({at:'OWN'})},{id:'other',kind:'history-snapshot',projectId:'different',raw:JSON.stringify({at:'OTHER'})},{id:'unscoped',kind:'history-snapshot',raw:JSON.stringify({at:'UNSCOPED'})}]);
  await save();const archive=openCloudRecord(record.payload).archive;
  assert.ok(archive.some(e=>e.value.at==='OWN'));assert.ok(!archive.some(e=>['OTHER','UNSCOPED'].includes(e.value.at)));
 }finally{await stop();}
});
test('01B cloud save still refuses data from a different tab project session',async()=>{
 const {calls,record}=await start();try{const before=JSON.stringify(record.payload);localStorage.setItem(CACHE_SESSION,'other');await save();assert.equal(calls.length,0);assert.equal(JSON.stringify(record.payload),before);assert.equal(document.querySelector('output').textContent,'conflict');}finally{await stop();}
});
test.after(async()=>{dom.window.close();await rm(output);});
