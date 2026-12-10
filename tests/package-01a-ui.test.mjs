import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import {installStorageLocks} from './helpers/storage-locks.mjs';
import {initialCargo} from '../src/engine.mjs';
import {AIRCRAFT_STORE} from '../src/demo-recovery.mjs';
const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid'});
for(const [k,v] of Object.entries({window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true}))globalThis[k]=v;
installStorageLocks(dom.window);
const {createRoot}=await import('react-dom/client');
const output=resolve(`node_modules/.cache/p01a-ui-${process.pid}.mjs`);
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/App.jsx'],outfile:output,bundle:true,loader:{'.css':'empty'},platform:'node',format:'esm',packages:'external',jsx:'automatic',define:{'import.meta.env.BASE_URL':'"/"'},plugins:[{name:'webgl-only',setup(b){
 b.onResolve({filter:/^\.\/(PmcPlanner|AircraftScene|CargoMessenger)$/},args=>({path:args.path,namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},()=>({loader:'jsx',contents:'export default function(){return null}'}));
}}]});
const {App}=await import(pathToFileURL(output));
let root;
const mount=()=>act(async()=>{root=createRoot(document.querySelector('#root'));root.render(React.createElement(App));});
const unmount=()=>act(async()=>root.unmount());
const click=text=>act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text)).click());
test('01A actual App opens invalid historical assignment, preserves raw bytes and blocks mutation across reload',async()=>{
 localStorage.clear();const raw=JSON.stringify({cargo:initialCargo,plan:{M01:initialCargo[0].id,UNKNOWN:initialCargo[1].id},locked:['M01','UNKNOWN'],extra:'retain'},null,2);
 localStorage.setItem(AIRCRAFT_STORE,raw);await mount();
 try{await click('Uçak yerleşimi');assert.ok(document.body.textContent.includes('Özgün yerleşim ve kilitler korundu'));assert.equal(localStorage.getItem(AIRCRAFT_STORE),raw);
 const add=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Palet ekle'));if(add)assert.equal(add.disabled,true);
 }finally{await unmount();}
 await mount();assert.equal(localStorage.getItem(AIRCRAFT_STORE),raw);await unmount();
});
test('01A actual App opens corrupt aircraft record without autosaving demo data',async()=>{
 localStorage.clear();localStorage.setItem(AIRCRAFT_STORE,'{broken');await mount();try{await click('Uçak yerleşimi');assert.equal(localStorage.getItem(AIRCRAFT_STORE),'{broken');assert.ok(document.body.textContent.includes('Kayıt doğrulanamadı'));}finally{await unmount();}
});
test.after(async()=>{dom.window.close();await rm(output);});
