import {installStorageLocks} from './helpers/storage-locks.mjs';
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import {runPacking,DEFAULT_CONFIG} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {makePmcSnapshot,PLAN_HISTORY_KEY} from '../src/plan-history.mjs';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'});
for(const [k,v] of Object.entries({window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true}))globalThis[k]=v;
installStorageLocks(dom.window);
const {createRoot}=await import('react-dom/client');
const handlers={};
for(const name of ['pmc-worker','plan-check-worker']){
 globalThis.self={postMessage(){}};await import('../src/'+name+'.mjs?panel');handlers[name]=globalThis.self.onmessage;
}
globalThis.Worker=class{
 constructor(url){this.name=String(url).includes('plan-check-worker')?'plan-check-worker':'pmc-worker';}
 postMessage(data){setTimeout(()=>{if(this.stopped)return;globalThis.self={postMessage:reply=>this.onmessage?.({data:reply})};handlers[this.name]({data});},0);}
 terminate(){this.stopped=true;}
};
const output=resolve('node_modules/.cache/p031-panel-'+process.pid+'.mjs');
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/PmcPlanner.jsx'],outfile:output,bundle:true,packages:'external',format:'esm',platform:'node',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'}});
const {default:Planner}=await import(pathToFileURL(output));
const pause=()=>new Promise(r=>setTimeout(r,30));
const rows=[{id:'A',name:'Tanı kutusu',width:85,length:85,height:200,quantity:1,weight:100,stackable:false,allowRotation:false,orientationMode:'upright',color:'#ff0000'}];
const config={...DEFAULT_CONFIG},result=stampPlannerResult(runPacking(rows,config),rows,config);
result.placements[0].z=100;
localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
localStorage.setItem(PLAN_HISTORY_KEY,JSON.stringify({version:1,pmc:[],aircraft:[],currentPmc:makePmcSnapshot(result,rows,config)}));
test('P03.1-T18 affected cargo ID selects the actual package; owner requested panel stays collapsed',async()=>{
 const root=createRoot(document.getElementById('root'));
 try{
 await act(async()=>{root.render(React.createElement(Planner));await pause();});await act(pause);
 assert.match(document.querySelector('.p03-compact-summary').textContent,/İhlal/);
 assert.equal(document.querySelector('.p03-details').open,false);
 const affected=document.querySelector('.p03-ids button[title="Parçayı seç · A:1"]');assert.ok(affected);
 const box=document.querySelector('.pmc-scene-box');
 assert.equal(document.querySelector('.pmc-focus-label'),null);
 await act(async()=>box.dispatchEvent(new dom.window.MouseEvent('pointerover',{bubbles:true})));
 assert.equal(document.querySelector('.pmc-focus-label').textContent,'A:1PMC 01');
 assert.equal(document.querySelector('.pmc-scene-selection'),null);
 await act(async()=>box.dispatchEvent(new dom.window.MouseEvent('pointerout',{bubbles:true})));
 assert.equal(document.querySelector('.pmc-focus-label'),null);
 await act(async()=>{affected.click();await pause();});
 assert.equal(document.querySelectorAll('.pmc-focus-label').length,1);
 assert.match(document.body.textContent,/Tanı kutusu/);
 assert.equal(document.querySelector('[data-item-id="A:1"][aria-pressed]').getAttribute('aria-pressed'),'true');
 assert.match(document.querySelector('.pmc-scene-selection').textContent,/A:1/);
 assert.equal(document.querySelector('[data-item-id="A:1"].pmc-scene-box').getAttribute('stroke'),'#ffca32');
 }finally{await act(async()=>root.unmount());}
});

test('P03.1-T03 saved plan stays visible with no assistant bridge',async()=>{
 const good=stampPlannerResult(runPacking(rows,config),rows,config),reference=React.createRef();
 localStorage.setItem(PLAN_HISTORY_KEY,JSON.stringify({version:1,pmc:[],aircraft:[],currentPmc:makePmcSnapshot(good,rows,config)}));
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>{root.render(React.createElement(Planner,{chatBridge:reference}));await pause();});await act(pause);
  assert.match(document.querySelector('.p03-compact-summary').textContent,/Uygun/);
  const before=document.querySelector('.pmc-scene-canvas').innerHTML;
  assert.equal(reference.current,null);
  assert.equal(document.querySelector('.pmc-scene-canvas').innerHTML,before);
  assert.match(document.querySelector('.p03-compact-summary').textContent,/Uygun/);
 }finally{await act(async()=>root.unmount());}
});

after(()=>rm(output,{force:true}));
