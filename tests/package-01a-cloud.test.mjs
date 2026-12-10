import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import {installStorageLocks} from './helpers/storage-locks.mjs';
import {CACHE_SESSION} from '../src/persistence/local-cache.mjs';
const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true});
installStorageLocks(dom.window);
const {createRoot}=await import('react-dom/client');
const output=resolve(`node_modules/.cache/p01a-cloud-${process.pid}.mjs`);
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/CloudPlanGate.jsx'],outfile:output,bundle:true,loader:{'.css':'empty'},platform:'node',format:'esm',packages:'external',jsx:'automatic',plugins:[{name:'controls',setup(b){
 b.onResolve({filter:/^\.\/App$/},()=>({path:'app',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},()=>({loader:'jsx',resolveDir:process.cwd(),contents:`export function App(p){return <><h1>{p.cloudProjectName}</h1><output>{p.syncState}</output><button onClick={p.onSaveProject}>save</button></>}`}));
}}]});
const {CloudPlanGate}=await import(pathToFileURL(output));
let root;
async function start({payload={version:1,aircraft:null,pmc:{version:1,rows:[],config:{}},recovery:[]},patch}={}){
 localStorage.clear();const calls=[],record={id:'test',name:'TEST',can_edit:true,updated_at:'v1',payload};
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith('?presence'))return Response.json({updated_at:record.updated_at,online:[]});
  if(options.method==='PATCH'){const body=JSON.parse(options.body);calls.push(body);return patch?patch(body,calls):Response.json({updated_at:'v2'});}
  return Response.json(url.endsWith('/projects')?{projects:[record]}:record);
 };
 root=createRoot(document.querySelector('#root'));await act(async()=>root.render(React.createElement(CloudPlanGate)));return {calls,record};
}
const save=()=>act(async()=>document.querySelector('button').click());
const stop=()=>act(async()=>root.unmount());
test('01A cloud disconnect preserves local payload and retries using unchanged revision',async()=>{
 let offline=true;const {calls}=await start({patch:()=>{if(offline)throw Error('offline');return Response.json({updated_at:'v2'});}});
 try{const before=localStorage.getItem('cargo-pmc-v1');await save();assert.equal(document.querySelector('output').textContent,'error');assert.equal(localStorage.getItem('cargo-pmc-v1'),before);
 offline=false;await save();assert.equal(document.querySelector('output').textContent,'saved');assert.equal(calls.length,2);assert.equal(calls[1].expected,'v1');assert.deepEqual(calls[0].payload,calls[1].payload);}finally{await stop();}
});
test('01A server conflict never retries with a fabricated revision',async()=>{
 const {calls}=await start({patch:()=>Response.json({error:'changed'},{status:409})});try{await save();assert.equal(document.querySelector('output').textContent,'conflict');assert.equal(calls.length,1);assert.equal(calls[0].expected,'v1');}finally{await stop();}
});
test('01A malformed local data is not sent as null to cloud',async()=>{
 const {calls}=await start();try{localStorage.setItem('cargo-pmc-v1','{broken');await save();assert.equal(calls.length,0);assert.equal(document.querySelector('output').textContent,'error');assert.equal(localStorage.getItem('cargo-pmc-v1'),'{broken');}finally{await stop();}
});
test('01A another tab opening a project cannot upload its data into this project',async()=>{
 const {calls}=await start();try{localStorage.setItem(CACHE_SESSION,'different-project-session');await save();assert.equal(calls.length,0);assert.equal(document.querySelector('output').textContent,'conflict');}finally{await stop();}
});
test('01A unknown payload extensions and future history survive manual save without endless retry',async()=>{
 const payload={version:1,aircraft:null,pmc:null,recovery:[],extension:{source:'future'},optimizationHistory:{version:99,data:'retain'}};
 const {calls}=await start({payload});try{await save();assert.equal(calls.length,1);assert.deepEqual(calls[0].payload,payload);assert.equal(document.querySelector('output').textContent,'saved');}finally{await stop();}
});
test('01A oversized HTTP request is stopped locally; no data is deleted',async()=>{
 const {calls}=await start();try{const raw=JSON.stringify({version:1,padding:'x'.repeat(2_000_000)});localStorage.setItem('cargo-pmc-v1',raw);await save();assert.equal(calls.length,0);assert.equal(document.querySelector('output').textContent,'error');assert.equal(localStorage.getItem('cargo-pmc-v1'),raw);}finally{await stop();}
});
test.after(async()=>{dom.window.close();await rm(output);});
