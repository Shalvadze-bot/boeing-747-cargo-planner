import {installStorageLocks} from './helpers/storage-locks.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {scenario} from './hub-fixtures/scenarios.mjs';
import {readHistory} from '../src/plan-history.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';


const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/boeing-747-cargo-planner/' });
for (const [key,value] of Object.entries({window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true})) globalThis[key]=value;
installStorageLocks(dom.window);
const { createRoot } = await import('react-dom/client');
let activeWorker;
const calls=[];
globalThis.self = { postMessage(data) { if (activeWorker && !activeWorker.terminated) activeWorker.onmessage?.({ data }); } };
await import('../src/pmc-worker.mjs');
globalThis.Worker = class {
  postMessage(data) { calls.push(data);setTimeout(() => { if (!this.terminated) { activeWorker=this; globalThis.self.onmessage({data}); } }, 0); }
  terminate() { this.terminated=true; }
};
const output = resolve(`node_modules/.cache/pmc-ui-${process.pid}.mjs`);
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/PmcPlanner.jsx'],outfile:output,bundle:true,packages:'external',format:'esm',platform:'node',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/boeing-747-cargo-planner/"'}});
const {default:PmcPlanner}=await import(pathToFileURL(output));
const root=createRoot(document.getElementById('root'));
const pause=()=>new Promise(resolve=>setTimeout(resolve,20));
const click=async node=>act(async()=>{node.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));await pause();});
const button=text=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===text);
const field=label=>document.querySelector(`[aria-label="${label}"]`);
const change=async(node,value)=>act(async()=>{const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set;setter.call(node,value);node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));node.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await pause();});

async function fillNewRow(){
 const inputs=document.querySelectorAll('tr[data-row-id]:last-child input[type=number]');
 assert.deepEqual([...inputs].map(el=>el.value),['','','','','']);
 for(const [i,value] of ['100','80','60','1'].entries())await change(inputs[i],value);
}

test('PMC interface handles packing, edits, toggles and reset', async()=>{
 const {freshRows}=await import('../src/features/pmc/use-cargo-manifest.mjs');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:freshRows(),config:{}}));
 await act(async()=>{root.render(React.createElement(PmcPlanner));await pause();});
 await act(pause);
 assert.equal(document.querySelector('.pmc-errors')?.textContent,undefined);
 assert.equal(document.querySelector('.pmc-color-legend'),null);
 assert.equal(document.querySelector('[aria-label="Yerleşim ayrıntıları"]'),null);
 assert.equal([...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Yerleşim ayrıntıları'),false);
 const checkNoPmcPanel=()=>{
   assert.equal(document.querySelector('[aria-label="PMC ayrıntıları"], .pmc-planner .placement-info'),null);
   assert.doesNotMatch(document.body.textContent,/PMC özeti|Parça seç|Şematik boş hacim/);
 };
 checkNoPmcPanel();
 assert.match(document.querySelector('.pmc-compact-note').textContent,/Simülasyon.*operasyon onayı değildir/);
 assert.ok(document.querySelector('.pmc-details'));
 assert.equal(document.querySelector('.pmc-command-bar input[type=range]'),null);
 assert.equal(document.querySelector('.pmc-command-bar').textContent.includes('Optimize'),false);
 assert.equal(document.querySelector('.p03-details').open,false);
 const download=field('Planı indir');
 const zoom=document.querySelector('.pmc-scene-zoom');
 assert.equal(download.nextElementSibling,zoom);
 assert.equal(button('JSON indir'),undefined);
 assert.equal(download.disabled,false);
 let downloaded,blob;
 const originalClick=dom.window.HTMLAnchorElement.prototype.click;
 const originalCreateObjectURL=URL.createObjectURL;
 URL.createObjectURL=value=>{blob=value;return 'blob:pmc-workbook';};
 dom.window.HTMLAnchorElement.prototype.click=function(){downloaded=this.download;};
 try {
   await click(download);
   assert.equal(downloaded,'pmc-paletleme-plani.xlsx');
   assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
   assert.deepEqual([...new Uint8Array(await blob.slice(0,4).arrayBuffer())],[80,75,3,4]);
 } finally {
   URL.createObjectURL=originalCreateObjectURL;
   dom.window.HTMLAnchorElement.prototype.click=originalClick;
 }
 const switches=[...document.querySelectorAll('.pmc-command-checks [role=switch]')];
 assert.deepEqual(switches.map(el=>[el.getAttribute('aria-label'),el.checked]),[
   ['Kontur',true],['Etiketler',true],['Parça ölçüleri',false],['Palet ölçüleri',false]]);
 for(const el of switches.slice(0,2)){
   await click(el);assert.equal(el.checked,false);
   await click(el);assert.equal(el.checked,true);
 }
 assert.equal(field('Parça ölçüleri').checked,false);
 assert.equal(document.querySelector('.pmc-piece-readings'),null);
 const stored=localStorage.getItem('cargo-pmc-v1');
 await click(field('Parça ölçüleri'));
 assert.ok(document.querySelector('.pmc-piece-readings'));
 assert.equal(field('Palet ölçüleri').checked,false);
 assert.equal(field('Etiketler').checked,true);
 await click(field('Parça ölçüleri'));
 assert.equal(document.querySelector('.pmc-piece-readings'),null);
 assert.equal(localStorage.getItem('cargo-pmc-v1'),stored);
 assert.equal(field('Palet ölçüleri').checked,false);
 assert.equal(field('Kontur').checked,true);
 assert.equal(field('Etiketler').checked,true);
 assert.equal(document.querySelectorAll('[data-dimension]').length,0);
 await click(field('Palet ölçüleri'));
 const diagram=document.querySelector('.pmc-profile-diagram');
 for(const measure of ['96″ / 243,84 cm','107,92 cm','Bombeli dış kesit','243,6 cm','91,84 cm'])assert.ok(diagram.textContent.includes(measure),measure);
 // Display-only labels preserve the physical contour; clearance is drawn only at the base.
 assert.equal(diagram.querySelector('figcaption,.pmc-profile-sides'),null);
 const profileLowX=()=>Number([...diagram.querySelectorAll('svg text')].find(n=>n.textContent==='36,16″ / 91,84 cm').getAttribute('x'));
 const sceneLowX=()=>Number(document.querySelector('[data-dimension="dim-low"] line').getAttribute('x1'));
 assert.equal(field('Kontur yönü'),null);
 assert.equal(document.querySelector('#pmc-overhang-settings'),null);
 assert.doesNotMatch(document.body.textContent,/Komşu palete üst taşma/);
 const initialSavedPlan=localStorage.getItem('cargo-pmc-v1');
 assert.equal(profileLowX(),255);
 assert.equal(field('Kamera görünümü'),null);
 const surface=document.querySelector('.pmc-scene-canvas');
 surface.setPointerCapture=()=>{};surface.hasPointerCapture=()=>false;
 const startLow=sceneLowX();
 for(const [type,x,y] of [['pointerdown',100,200],['pointermove',183,120],['pointerup',183,120]]){
   await act(async()=>surface.dispatchEvent(new dom.window.MouseEvent(type,{bubbles:true,button:0,clientX:x,clientY:y})));
 }
 assert.notEqual(sceneLowX(),startLow);
 assert.ok(sceneLowX()>450);
 assert.equal(localStorage.getItem('cargo-pmc-v1'),initialSavedPlan);
 const details=document.querySelector('.pmc-scene-canvas-wrap > .p03-panel .p03-details');
 assert.ok(details);
 assert.equal(document.querySelectorAll('.p03-panel').length,1);
 await click(details.querySelector('summary'));
 assert.equal(details.open,true);
 await act(async()=>document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape'})));
 assert.equal(details.open,false);
 await click(details.querySelector('summary'));
 await act(async()=>document.querySelector('.pmc-scene-canvas').dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true})));
 assert.equal(details.open,false);
 await click(button('2D'));
 assert.ok(document.querySelector('aside .p03-panel'));
 checkNoPmcPanel();
 await click(button('3D'));
 assert.ok(document.querySelector('.pmc-scene-canvas-wrap .p03-panel'));
 assert.equal(document.querySelector('aside .p03-panel'),null);
 assert.equal(localStorage.getItem('cargo-pmc-v1'),initialSavedPlan);
 await click(field('Kamerayı sıfırla'));
 assert.equal(sceneLowX(),startLow);
 assert.ok(diagram.querySelector('.pmc-base-clearance'));
 assert.match(diagram.querySelector('.pmc-base-clearance').getAttribute('aria-label'),/yalnızca tabanda; yükseklikten çıkarılmaz/);
 assert.equal(diagram.querySelector('.pmc-base-clearance path').getAttribute('d'),`M${45+210*8.5/243.84} 170 H${255-210*8.5/243.84}`);
 assert.equal([...diagram.querySelectorAll('path')].some(p=>p.getAttribute('d')==='M55 163 V45 H128 L245 117 V163 Z'),false);
 const dims=[...document.querySelectorAll('.pmc-scene-dimension text')].map(n=>n.textContent);
 assert.deepEqual(dims,['96″ / 243,84 cm · X','125″ / 317,5 cm · Y','Yüksek kenar243,6 cm / 95,91 in · Z','Düz üst107,92 cm / 42,49 in','Alçak kenar91,84 cm / 36,16 in']);
 // Measurement visibility is display-only and independent from cargo labels/contour.
 const facesBefore=[...document.querySelectorAll('.pmc-scene-box')].map(n=>n.getAttribute('points'));
 const labelsBefore=document.querySelectorAll('.pmc-scene-item-label text').length;
 const contoursBefore=document.querySelectorAll('.pmc-scene-contour').length;
 const savedBefore=localStorage.getItem('cargo-pmc-v1');
 await click(field('Palet ölçüleri'));
 assert.equal(document.querySelectorAll('[data-dimension]').length,0);
 assert.deepEqual([...document.querySelectorAll('.pmc-scene-box')].map(n=>n.getAttribute('points')),facesBefore);
 assert.equal(document.querySelectorAll('.pmc-scene-item-label text').length,labelsBefore);
 assert.equal(document.querySelectorAll('.pmc-scene-contour').length,contoursBefore);
 assert.equal(localStorage.getItem('cargo-pmc-v1'),savedBefore);
 await click(field('Palet ölçüleri'));
 assert.equal(document.querySelectorAll('[data-dimension]').length,5);
 assert.equal(document.querySelector('.pmc-intro'),null);
 assert.match(document.querySelector('.pmc-scene-legend').textContent,/8,5 cm \/ ≈3,35″/);
 assert.match(document.querySelector('.pmc-scene-legend').textContent,/226,84 × 300,5 cm \/ ≈89,31 × 118,31″/);
 assert.equal(96*2.54,243.84);assert.equal(125*2.54,317.5);
 assert.equal((8.5/2.54).toFixed(2),'3.35');
 assert.equal((226.84/2.54).toFixed(2),'89.31');
 assert.equal((300.5/2.54).toFixed(2),'118.31');
 assert.ok(document.querySelectorAll('.pmc-scene-box').length>0);
 assert.match(document.querySelector('.pmc-results-stats').textContent,/20/);
 const originalState=JSON.parse(localStorage.getItem('cargo-pmc-v1'));
 await click(field('Yük 1 izinleri'));
 await click(field('Yük 1 tabanda döndürülebilir'));
 await click(document.querySelector('.permission-panel .primary'));
 assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).rows[0].allowRotation,false);
 assert.ok(document.querySelector('.pmc-stale'));
 assert.equal(field('Planı indir').disabled,true);
 await click(field('Yük 1 izinleri'));
 await click(field('Yük 1 üstüne yük konabilir'));
 await click(document.querySelector('.permission-panel .primary'));
 assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).rows[0].stackable,false);
 const originalPlace = document.querySelector('.pmc-input-footer .primary');
 const scenePlace = document.querySelector('.pmc-scene-toolbar .primary');
 assert.equal(scenePlace.textContent,originalPlace.textContent);
 await click(scenePlace);
 assert.equal(document.querySelector('.pmc-stale'),null);
 assert.equal(document.querySelector('.pmc-errors')?.textContent,undefined);
 await click(button('Yük ekle'));
 assert.equal(document.querySelectorAll('.pmc-input-table tbody tr').length,4);
 await fillNewRow();
 // New item has unknown weight; worker normalization must accept blank/null.
 await click(button('Paletlere yerleştir'));
 assert.equal(document.querySelector('.pmc-errors')?.textContent,undefined);
 await change(field('Görüntülenecek palet'),'all');
 assert.match(document.querySelector('.pmc-scene-badge').textContent,/TÜM PALETLER/);
 assert.equal(field('Kamera görünümü'),null);
 const selectable=document.querySelector('.pmc-scene-item-label');
 await act(async()=>{selectable.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));});
 assert.ok(document.querySelector('.pmc-scene-selection'));
 checkNoPmcPanel();
 await click(button('Örnek yükleri getir'));
 assert.ok(document.querySelector('[role="dialog"]'));
 await act(async()=>{document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
 assert.equal(document.querySelector('[role="dialog"]'),null);
 assert.equal(document.querySelectorAll('.pmc-input-table tbody tr').length,4);
 await click(button('Örnek yükleri getir'));
 await click(document.querySelector('.pmc-reset-dialog .primary'));
 assert.equal(document.querySelectorAll('.pmc-input-table tbody tr').length,3);
 assert.deepEqual(JSON.parse(localStorage.getItem('cargo-pmc-v1')).rows,originalState.rows);
 assert.equal(document.querySelector('.pmc-import-panel'),null);
 assert.equal(document.querySelector('.pmc-piece-orientations'),null);
 await click(field('Yük 1 izinleri'));
 assert.ok(field('Yük 1 yön izni'));
 await click(field('İzinleri kapat'));
});

test('high edge dropdown preserves longitudinal placement and clears on alternate choice',async()=>{
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[{id:'long',name:'Long',length:400,width:88,height:166,quantity:1,weight:25,allowRotation:false,stackable:false}],config:{maxPallets:6,longCargo:true,longCargoAlignment:'right',mirrored:true}}));
 await act(async()=>{root.render(React.createElement(PmcPlanner,{key:'high-dropdown'}));await pause();});await act(pause);
 assert.equal(button('Yüksek kenara hizala'),undefined);
 const select=field('Yerleşim seçimi');assert.ok(select.querySelector('option[value="high"]'));
 await change(select,'high');
 assert.equal(select.value,'high');
 assert.match(document.querySelector('.pmc-long-details').textContent,/Yüksek kontur tarafına hizalı/);
 assert.match(document.querySelector('.pmc-long-details').textContent,/sol kısa kenar 91 cm/);
 const saved=JSON.parse(localStorage.getItem('cargo-pmc-v1'));assert.equal(saved.config.highEdgeAnchors['long:1'].y,-91);
 await change(select,'center');assert.equal(select.value,'center');assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.highEdgeAnchors,null);
});

test('the long cargo screen renders shared pieces and a single shared overhang reservation',async()=>{
 const rows=[{id:'long',name:'Uzun yük',length:400,width:70,height:60,quantity:3,weight:25,allowRotation:false,stackable:false}];
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{maxPallets:1,longCargo:true}}));
 await act(async()=>{root.render(React.createElement(PmcPlanner,{key:'shared-long-pmc'}));await pause();});
 await act(pause);
 assert.equal(field('Görüntülenecek palet').querySelectorAll('option:not(:disabled)').length,1);
 assert.equal(document.querySelectorAll('.pmc-scene-item-label').length,3);
 const detail=document.querySelector('.pmc-long-details');
 assert.match(detail.textContent,/1 fiziksel PMC · 3 parça · 2 şematik pozisyon/);
 assert.equal(detail.querySelectorAll('.pmc-slot-map .support').length,1);
 assert.equal(detail.querySelectorAll('.pmc-slot-map .blocked').length,1);
 assert.equal(button('Uçak paletlerine ekle'),undefined);
});

test('the long cargo screen displays a supported upper layer and locks manual movement of the stack',async()=>{
 const rows=[80,80,65,80].map((width,i)=>({id:'fixture-'+i,name:'Yük '+i,length:400,width,height:i===3?40:60,quantity:1,weight:25,allowRotation:true,stackable:true}));
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{maxPallets:1,longCargo:true,longCargoAlignment:'center'}}));
 await act(async()=>{root.render(React.createElement(PmcPlanner,{key:'stacked-long-pmc'}));await pause();});
 await act(pause);
 const details=document.querySelector('.pmc-long-details');
 assert.match(details.textContent,/1 fiziksel PMC · 4 parça · 3 şematik pozisyon/);
 assert.match(details.textContent,/Üst katman · Z 60 cm/);
 await click(document.querySelector('.pmc-move-controls input[type=checkbox]'));
 const upper=document.querySelector('.pmc-scene-item-label[data-item-id="fixture-3:1"]');
 await act(async()=>upper.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
 assert.match(document.querySelector('.pmc-move-controls [role=alert]').textContent,/taban desteği korunur/);
 assert.equal(field('Yatay X (cm)'),null);
});

test('long mode calculates balance after the pallet settings are entered',async()=>{
 const rows=[{id:'weight-test',name:'Yük',length:400,width:80,height:60,quantity:1,weight:200,allowRotation:false,stackable:true}];
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{maxPallets:1,longCargo:true,longCargoAlignment:'center'}}));
 await act(async()=>root.render(React.createElement(PmcPlanner,{key:'pmc-balance-ui'})));
 await act(pause);
 assert.match(document.querySelector('.pmc-long-details').textContent,/Ağırlık dengesi doğrulanmadı/);
 for(const [label,value] of [['Palet ağırlığı (kg)','100'],['Palet merkezi X (cm)','121.92'],
  ['Palet merkezi Y (cm)','158.75'],['Palet merkezi Z (cm)','-2'],
  ['En küçük X (cm)','120'],['En büyük X (cm)','125'],
  ['En küçük Y (cm)','157'],['En büyük Y (cm)','161']]){
  await change(field(label),value);
 }
 await click(button('Paletlere yerleştir'));
 assert.match(document.querySelector('.pmc-long-details').textContent,/Tahmini ağırlık merkezi/);
 assert.match(document.querySelector('.pmc-long-details').textContent,/Brüt 300 kg/);
 assert.match(document.querySelector('.pmc-long-details').textContent,/girilen sınırlar içinde/);
});

test('saved long-edge placement stays intact until a new alignment is selected',async()=>{
 const rows=[{id:'long',name:'Long',length:400,width:88,height:60,quantity:1,weight:25,allowRotation:false,stackable:false}];
 for (const alignment of ['front','rear']) {
  localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{maxPallets:6,longCargo:true,longCargoAlignment:alignment}}));
  await act(async()=>{root.render(React.createElement(PmcPlanner,{key:alignment}));await pause();});
  const select=field('Yerleşim seçimi');
  assert.equal(select.value,alignment);
  assert.ok(select.selectedOptions[0].disabled && select.selectedOptions[0].hidden);
  assert.ok([...select.options].every(option=>option.hidden || !['front','rear'].includes(option.value)));
  assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.longCargoAlignment,alignment);
  await change(select,'auto');
  assert.equal(select.value,'auto');
  assert.equal(select.querySelector('option[hidden]'),null);
  assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.longCargoAlignment,'auto');
 }
});

test('manual X controls and mouse/touch drag preserve Y and camera while clamping contour',async()=>{
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[{id:'long',name:'Long',length:400,width:88,height:166,quantity:1,weight:25,allowRotation:false,stackable:false}],config:{maxPallets:6,longCargo:true,longCargoAlignment:'right',mirrored:true}}));
 await act(async()=>{root.render(React.createElement(PmcPlanner,{key:'manual-move'}));await pause();});await act(pause);
 await click(document.querySelector('.pmc-move-controls input[type=checkbox]'));
 await act(async()=>document.querySelector('.pmc-scene-item-label').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
 await change(field('Yatay X (cm)'),'1');
 assert.equal(field('Yatay X (cm)').value,'1');
 assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.manualXAnchors,undefined);
 await change(field('Yatay X (cm)'),'100');
 await act(async()=>field('Yatay X (cm)').dispatchEvent(new dom.window.FocusEvent('focusout',{bubbles:true})));
 let saved=JSON.parse(localStorage.getItem('cargo-pmc-v1'));assert.equal(saved.config.manualXAnchors['long:1'].x,100);assert.equal(saved.config.manualXAnchors['long:1'].y,-91);
 await change(field('Yükü yatay taşı'),'120');
 assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.manualXAnchors['long:1'].x,120);
 const svg=document.querySelector('.pmc-scene-canvas');svg.getBoundingClientRect=()=>({width:900,height:510});svg.setPointerCapture=()=>{};svg.hasPointerCapture=()=>false;
 const contourBefore=document.querySelector('.pmc-scene-contour').innerHTML;
 for(const pointerType of ['mouse','touch']){
  const face=document.querySelector('.pmc-scene-box');
  const fire=async(node,type,x,y)=>act(async()=>{const event=new dom.window.MouseEvent(type,{bubbles:true,button:0,clientX:x,clientY:y});Object.defineProperties(event,{pointerType:{value:pointerType},pointerId:{value:1}});node.dispatchEvent(event);await pause();});
  await fire(face,'pointerdown',100,100);await fire(svg,'pointermove',10000,100);await fire(svg,'pointerup',10000,100);
  saved=JSON.parse(localStorage.getItem('cargo-pmc-v1'));assert.equal(saved.config.manualXAnchors['long:1'].x,147.34);assert.equal(saved.config.manualXAnchors['long:1'].y,-91);
  assert.equal(document.querySelector('.pmc-scene-contour').innerHTML,contourBefore);
  await change(field('Yatay X (cm)'),'100');
 await act(async()=>field('Yatay X (cm)').dispatchEvent(new dom.window.FocusEvent('focusout',{bubbles:true})));
 }
 assert.match(document.querySelector('.pmc-move-controls').textContent,/Yüksek kenara kalan hareket/);
 assert.match(document.querySelector('.pmc-long-details').textContent,/sol kısa kenar 91 cm/);
 await change(field('Yerleşim seçimi'),'center');assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).config.manualXAnchors,null);
});

test('worker normalizes edited numeric strings and rejects invalid inputs',()=>{
 let response;activeWorker={onmessage:({data})=>response=data};
 self.onmessage({data:{rows:[{id:'test',name:'Test',length:'100',width:'80',height:'50',quantity:'2',weight:'',stackable:false,allowRotation:false}],config:{maxPallets:'2',mirrored:false,allowOverhang:false,maxOverhangCm:'',minOverhangHeightCm:''}}});
 assert.deepEqual(response.result.errors,[]);assert.equal(response.result.placements.length,2);assert.equal(response.result.summary.unknownWeightCount,2);
 self.onmessage({data:{rows:[{id:'bad',length:'',width:'80',height:'50',quantity:'1.5'}],config:{maxPallets:'2',mirrored:false,allowOverhang:false}}});
 assert.ok(response.result.errors.length>0);assert.equal(response.result.placements.length,0);
});

test('automatic pallet count, hidden controls and historic settings',async()=>{
 const rows=[{id:'deck',name:'Tam taban',length:290,width:220,height:50,quantity:7,weight:25,
  stackable:false,allowRotation:false,orientationMode:'upright'}];
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{}}));
 const mount=async key=>{await act(async()=>{root.render(React.createElement(PmcPlanner,{key}));await pause();});await act(pause);};
 const count=()=>document.querySelector('.pmc-results-stats strong').textContent.trim();
 await mount('auto');
 assert.equal(field('Palet sayısı'),null);
 assert.equal(field('En fazla palet'),null);
 assert.equal(count(),'7 PMC');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{maxPallets:2,mirrored:true}}));
 await mount('reopen-limited');
 assert.equal(field('En fazla palet'),null);
 assert.equal(field('Kontur yönü'),null);
 assert.equal(count(),'2 PMC');
 assert.equal(Number([...document.querySelectorAll('.pmc-profile-diagram svg text')].find(n=>n.textContent==='36,16″ / 91,84 cm')?.getAttribute('x')),45);
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{allowOverhang:true,maxOverhangCm:10,minOverhangHeightCm:50}}));
 await mount('old-overhang');
 assert.equal(document.querySelector('#pmc-overhang-settings'),null);
 await click(document.querySelector('.pmc-input-footer .primary'));
 assert.equal(calls.at(-1).config.allowOverhang,false);
 assert.equal(count(),'7 PMC');
});

const manifest=()=>JSON.parse(localStorage.getItem('cargo-pmc-v1'));
const mountManifest=async(key,props={})=>{
 await act(async()=>root.render(React.createElement(PmcPlanner,{key,...props})));
 await act(pause);
};
const cargoRows=()=>document.querySelectorAll('.pmc-input-table tbody tr').length;
const clearAll=()=>button('Tümünü temizle');
test('clear empties the active PMC and undo restores the cloud-backed initial rows and rendered plan',async()=>{
 const rows=[1,2,3].map(n=>({id:'K0'+n,name:'Kutu '+n,length:60,width:40,height:25,quantity:n,weight:8,
   stackable:true,allowRotation:true,orientationMode:'all',pieceOrientations:{1:'upright'}}));
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{mirrored:true,maxPallets:2}}));
 await mountManifest('clear-loaded',{cloudBacked:true});
 const faces=()=>[...document.querySelectorAll('.pmc-scene-box')].map(n=>n.getAttribute('points'));
 const placed=faces();
 assert.ok(placed.length>0);
 assert.equal(clearAll().nextElementSibling.textContent.trim(),'Yük ekle');
 for(const selector of ['.pmc-input-footer','.pmc-command-place']){
   assert.equal(document.querySelector(selector+' .primary').previousElementSibling.textContent.trim(),'Yük ekle');
 }
 await click(clearAll());
 assert.equal(cargoRows(),0);
 assert.deepEqual(manifest().rows,[]);
 assert.equal(manifest().config.maxPallets,2);
 assert.equal(manifest().config.mirrored,true);
 assert.equal(clearAll().disabled,true);
 assert.equal(button('Paletlere yerleştir').disabled,true);
 assert.equal(document.querySelector('[role=dialog],.pmc-stale,.pmc-errors'),null);
 assert.deepEqual(faces(),[]);
 assert.equal(field('Planı indir'),null);
 assert.match(document.querySelector('.pmc-input-footer').textContent,/0 yük grubu · 0 parça/);
 await click(button('Geri al'));
 assert.deepEqual(manifest().rows,rows);
 assert.equal(cargoRows(),3);
 assert.deepEqual(faces(),placed);
 assert.equal(field('Planı indir').disabled,false);
 assert.equal(button('Geri al'),undefined);
});

test('clear drops old piece anchors, persists empty on reload and does not overwrite a new entry',async()=>{
 const row={id:'K01',name:'Koli',length:60,width:40,height:25,quantity:2,weight:8,
   stackable:true,allowRotation:true,orientationMode:'all',awb:'DEMO',destination:'IST'};
 const config={manualXAnchors:{'K01:1':{x:9}},highEdgeAnchors:{'K01:2':{y:9}},aiApplied:{strategy:'old'},allowMixedDestinations:true};
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[row],config}));
 await mountManifest('clear-new');
 await click(clearAll());
 for(const key of ['manualXAnchors','highEdgeAnchors','aiApplied'])assert.equal(key in manifest().config,false);
 assert.equal(manifest().config.allowMixedDestinations,true);
 await click(button('Geri al'));
 assert.deepEqual(manifest().config.manualXAnchors,config.manualXAnchors);
 assert.equal(field('Yük 1 AWB').value,'DEMO');
 await click(clearAll());
 await click(button('Yük ekle'));
 assert.equal(button('Geri al'),undefined);
 assert.equal(cargoRows(),1);
 await click(field('Yük 1 izinleri'));
 assert.equal(field('Yük 1 yön izni').value,'all');
 await click(field('İzinleri kapat'));
 assert.equal(field('Yük 1 AWB').value,'');
 await fillNewRow();
 await click(button('Paletlere yerleştir'));
 assert.equal(document.querySelector('.pmc-errors'),null);
 await click(clearAll());
 await mountManifest('reopened-empty');
 assert.equal(cargoRows(),0);
 assert.equal(clearAll().disabled,true);
 assert.equal(document.querySelector('.pmc-errors,.pmc-scene-box,.pmc-stale'),null);
 assert.equal(button('Yük ekle').disabled,false);
});

test('a full manifest clears and manual entry supersedes undo',async()=>{
 const rows=Array.from({length:100},(_,i)=>({id:'T'+i,name:'Grup '+i,length:30,width:20,height:15,
   quantity:2,weight:1,stackable:true,allowRotation:true}));
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{}}));
 await mountManifest('clear-full');
 assert.equal(cargoRows(),100);
 assert.equal(button('Yük ekle').disabled,true);
 await click(clearAll());
 assert.equal(cargoRows(),0);
 assert.deepEqual(manifest().rows,[]);
 await click(button('Yük ekle'));
 assert.equal(button('Geri al'),undefined);
 assert.equal(cargoRows(),1);
});

test('view-only lists cannot be cleared',async()=>{
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[],config:{}}));
 await mountManifest('clear-test-edit');
 await click(button('Yük ekle'));
 const saved=localStorage.getItem('cargo-pmc-v1');
 await mountManifest('clear-test-readonly',{viewOnly:true});
 assert.equal(cargoRows(),1);
 assert.equal(clearAll().disabled,true);
 await click(clearAll());
 assert.equal(cargoRows(),1);
 assert.equal(localStorage.getItem('cargo-pmc-v1'),saved);
});
test('standard plans and both place actions use the recommended new engine without selectors',async()=>{
 const {rows,config}=demo('kutular');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
 localStorage.removeItem('cargo-optimization-history-v1');
 calls.length=0;
 await mountManifest('standard-only',{cloudBacked:true,onImportAircraft:()=>assert.fail('no transfer')});
 const check=()=>{
   for(const label of ['Yerleşim motoru','Optimizasyon hedefi','Yerleşim seçenekleri','En çok parça','En dengeli','En az PMC'])
     assert.equal(field(label),null);
   assert.equal(button('Optimize with AI'),undefined);
   assert.equal(button('Seçimi uygula'),undefined);
   const input=calls.filter(c=>c.rows&&!c.baseline).at(-1);
   assert.equal(input.engine,'p04');
   assert.equal(input.goal,'recommended');
 };
 check();
 const place=()=>[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Paletlere yerleştir');
 assert.equal(place().length,2);
 for(const i of [0,1]){
   const before=calls.length;
   await click(place()[i]);await act(pause);
   assert.ok(calls.length>before);
   check();
   assert.equal(field('Palet dağılımı').querySelectorAll('button').length,1);
   assert.equal(readHistory().currentPmc.result.pallets.length,1);
   assert.equal(readHistory().currentPmc.result.overview,undefined);
   assert.match(document.querySelector('.pmc-plan-notice').textContent,/Yerleşim aynı/);
   assert.equal(button('Uçak paletlerine ekle').disabled,false);
   assert.equal(field('Planı indir').disabled,false);
 }
 await change(field('Yük 1 adet'),'7');
 assert.equal(field('Palet dağılımı'),null);
 assert.equal(readHistory().currentPmc.result.pallets.length,1);
});

test('Plan previews unplaced cargo, Settings alone contains access, stale exceptions disappear',async()=>{
 const small={id:'K01',name:'Koli',length:60,width:40,height:25,quantity:1,weight:8,
   stackable:true,allowRotation:true,orientationMode:'all'};
 const large={...small,id:'K02',name:'Büyük kasa',length:350,width:350,height:350,quantity:2};
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[small,large],config:{}}));
 const activityPanel=React.createElement('section',{className:'project-activity'},'Görüntüleme erişimi');
 await mountManifest('sidebar-exceptions',{activityPanel});
 const aside=document.querySelector('aside.pmc-settings');
 const exceptions=aside.querySelector('.pmc-unplaced');
 assert.ok(aside.querySelector('.pmc-distribution'));
 const plan=aside.querySelector('.pmc-plan-tab'),settings=aside.querySelector('.pmc-config-tab');
 const tabs=aside.querySelectorAll('[role=tab]');
 assert.equal(plan.querySelector('.project-activity'),null);
 assert.equal(settings.lastElementChild.textContent,'Görüntüleme erişimi');
 assert.equal(aside.querySelectorAll('.project-activity').length,1);
 assert.equal(exceptions,plan.lastElementChild);
 assert.equal(exceptions.open,false);
 assert.match(exceptions.querySelector('.pmc-unplaced-preview').textContent,/K02:[12]350 × 350 × 350 cm\+1/);
 assert.equal(settings.hidden,true);
 await click(tabs[1]);
 assert.equal(plan.hidden,true);
 assert.equal(settings.hidden,false);
 assert.equal(settings.querySelector('.pmc-unplaced'),null);
 await click(tabs[0]);
 assert.equal(plan.hidden,false);
 assert.equal(settings.hidden,true);
 assert.equal(exceptions.querySelector('summary b').textContent,'2');
 assert.ok(exceptions.querySelector('li').textContent.includes('Büyük kasa'));
 assert.ok(exceptions.querySelector('li').textContent.length>'Büyük kasa'.length);
 assert.equal(document.querySelector('.pmc-main .pmc-unplaced,.pmc-main .project-activity'),null);
 await click(exceptions.querySelector('summary'));
 assert.equal(exceptions.open,true);
 await click(field('Yük 2 sil'));
 assert.equal(aside.querySelector('.pmc-unplaced'),null);
 await click(button('Paletlere yerleştir'));
 assert.equal(aside.querySelector('.pmc-unplaced'),null);
 assert.equal(settings.lastElementChild.textContent,'Görüntüleme erişimi');
});

test('manifest keeps optional shipment fields next to each cargo name through edit, delete and reload',async()=>{
 const {rows,config}=scenario('destinasyon');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
 await mountManifest('manifest-inline');
 const panel=document.querySelector('.pmc-input-panel');
 assert.match(panel.querySelector('h2').textContent,/Yük listesi\s+Sevkiyat bilgileri/);
 assert.equal(panel.querySelectorAll('input[aria-label$=" AWB"]').length,rows.length);
 for(const [index,row] of rows.entries()){
   const prefix='Yük '+(index+1);
   const tr=field(prefix+' adı').closest('tr');
   for(const suffix of [' AWB',' varış'])assert.equal(field(prefix+suffix).closest('tr'),tr);
   assert.equal(field(prefix+' AWB').value,row.awb);
   assert.equal(field(prefix+' varış').value,row.destination);
 }
 await change(field('Yük 2 AWB'),'abc123');
 await change(field('Yük 2 varış'),'hkg');
 assert.equal(manifest().rows[0].awb,rows[0].awb);
 await click(field('Yük 1 sil'));
 await mountManifest('manifest-inline-reopen');
 assert.equal(field('Yük 1 adı').value,rows[1].name);
 assert.equal(field('Yük 1 AWB').value,'ABC123');
 assert.equal(field('Yük 1 varış').value,'HKG');
 assert.ok(document.querySelector('.shipment-fields .pmc-checkbox'));
 await change(field('Yük 1 AWB'),'');
 await change(field('Yük 1 varış'),'');
 assert.equal('awb' in manifest().rows[0],false);
 assert.equal('destination' in manifest().rows[0],false);
});

test('distribution shows actual AWBs and destinations and the selected pallet follows the toolbar',async()=>{
 const {rows,config}=scenario('destinasyon');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
 await mountManifest('compare-shipments');
 const list=field('Palet dağılımı');
 assert.equal(list.querySelectorAll('button').length,2);
 for(const row of rows){
   assert.ok(list.textContent.includes(row.destination));
   assert.ok([...list.querySelectorAll('small')].some(el=>el.textContent.includes(row.awb)));
 }
 await change(field('Görüntülenecek palet'),'1');
 assert.equal(list.querySelectorAll('button')[1].getAttribute('aria-pressed'),'true');
 await click(list.querySelectorAll('button')[0]);
 assert.equal(field('Görüntülenecek palet').value,'0');
 await click(field('Palet dağılımı').querySelectorAll('button')[1]);
 assert.equal(field('Görüntülenecek palet').value,'1');
 await click(button('Paletlere yerleştir'));await act(pause);
 assert.equal(field('Görüntülenecek palet').value,'1');
 assert.match(document.querySelector('.pmc-plan-notice').textContent,/Yerleşim aynı/);
});
test('unknown weights are not reported as zero, and clearing the list restores the actual plan on undo',async()=>{
 const {rows,config}=demo('mor');
 rows[0].weight='';
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
 await mountManifest('compare-no-mass');
 assert.equal(field('En dengeli'),null);
 assert.match(field('Palet dağılımı').textContent,/kg eksik/);
 assert.match(document.body.textContent,/Bazı yüklerin ağırlığı bilinmiyor/);
 await click(button('Paletlere yerleştir'));await act(pause);
 await click(clearAll());
 assert.equal(field('Palet dağılımı'),null);
 assert.equal(button('Plana dön'),undefined);
 await click(button('Geri al'));
 assert.equal(button('Plana dön'),undefined);
 assert.match(field('Palet dağılımı').textContent,/5 parça/);
});

test.after(async()=>{await act(async()=>root.unmount());dom.window.close();await rm(output,{force:true});});

test('both priority controls preserve the list and recalculate only on placement; preference survives reload',async()=>{
 const {rows,config}=demo('kutular');
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config}));
 localStorage.removeItem('cargo-optimization-history-v1');
 await mountManifest('priority-default');
 assert.equal(button('Ağırlık merkezi').getAttribute('aria-pressed'),'true');
 const before=calls.length;
 await click(button('Kompakt'));
 assert.equal(calls.length,before);
 assert.ok(document.querySelector('.pmc-stale'));
 assert.equal(field('Planı indir').disabled,true);
 await click(button('Paletlere yerleştir'));await act(pause);
 assert.equal(calls.filter(c=>c.rows&&!c.baseline).at(-1).config.layoutPriority,'compact');
 assert.equal(readHistory().currentPmc.config.layoutPriority,'compact');
 assert.equal(document.querySelector('.pmc-errors'),null);
 assert.match(document.querySelector('.pmc-priority-stats').textContent,/Yan temas/);
 await mountManifest('priority-reopen');
 assert.equal(button('Kompakt').getAttribute('aria-pressed'),'true');
 await click(button('Ağırlık merkezi'));
 await click(document.querySelector('.pmc-input-footer .primary'));await act(pause);
 assert.equal(readHistory().currentPmc.config.layoutPriority,undefined);
 assert.deepEqual(manifest().rows,rows);
 assert.equal(document.querySelector('.pmc-errors'),null);
});

test('Plan and Ayarlar preserve selection, metric and manifest without rerunning the engine',async()=>{
 const rows=[50,100,null].map((weight,i)=>({id:'p'+i,name:'Kasa '+i,length:290,width:220,height:50,
  quantity:1,weight,allowRotation:false,stackable:false,orientationMode:'upright'}));
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{}}));
 await mountManifest('sidebar-tabs');
 const tabs=[...document.querySelectorAll('.pmc-tabs [role=tab]')];
 const panels=tabs.map(t=>document.getElementById(t.getAttribute('aria-controls')));
 assert.deepEqual(tabs.map(t=>t.textContent),['Plan','Ayarlar']);
 assert.deepEqual(panels.map(p=>p.hidden),[false,true]);
 assert.doesNotMatch(panels[0].textContent,/Üst taşma/);
 const controls=panels[0].querySelector('.pmc-quick-mode [role=group]');
 assert.equal(document.getElementById(controls.getAttribute('aria-labelledby')).textContent,'Palet yerleşimi');
 assert.deepEqual([...controls.querySelectorAll('button')].map(b=>b.textContent),['Ağırlık merkezi','Kompakt']);
 const before=calls.length;
 const cards=[...document.querySelectorAll('.pmc-distribution button')];
 assert.equal(cards.length,3);
 assert.deepEqual(cards.map(c=>c.querySelector('i')?.style.width).sort(),['100%','50%',undefined]);
 assert.match(document.querySelector('.pmc-distribution').textContent,/kg eksik/);
 await click(cards[1]);
 await change(field('Palet karşılaştırma ölçütü'),'volume');
 assert.ok(cards.every(c=>c.querySelector('i').style.width==='100%'&&c.querySelector('strong').textContent.includes('m³')));
 await click(tabs[1]);
 assert.deepEqual(panels.map(p=>p.hidden),[true,false]);
 assert.ok(panels[1].querySelector('.pmc-profile-diagram'));
 await act(async()=>tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true})));
 assert.equal(document.activeElement,tabs[0]);
 assert.equal(tabs[0].getAttribute('aria-selected'),'true');
 assert.equal(cards[1].getAttribute('aria-pressed'),'true');
 assert.equal(field('Palet karşılaştırma ölçütü').value,'volume');
 await change(field('Palet karşılaştırma ölçütü'),'count');
 assert.ok(cards.every(c=>c.querySelector('strong').textContent==='1 parça'));
 assert.equal(calls.length,before);
 assert.deepEqual(manifest().rows,rows);
});

test('3D contour is visible before a result, on worker download failure, and after successful retry',async t=>{
 const Worker=globalThis.Worker;
 let waiting;
 globalThis.Worker=class {postMessage(){waiting=this}terminate(){}};
 t.after(()=>{globalThis.Worker=Worker});
 const rows=[{id:'K01',name:'Kutu',length:60,width:40,height:25,quantity:1,weight:8,stackable:true,allowRotation:true}];
 localStorage.clear();
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{mirrored:false}}));
 await mountManifest('preload',{cloudBacked:true});
 const contour=()=>document.querySelectorAll('.pmc-scene-contour polyline');
 assert.equal(contour().length,2);
 assert.ok(contour()[0].getAttribute('points').split(' ').length>500);
 assert.match(document.querySelector('.pmc-preview-state').textContent,/hazırlanıyor/);
 assert.ok(!document.querySelector('.pmc-scene-box,.pmc-plan-download,.pmc-output .p03-panel'));
 await act(async()=>waiting.onerror());
 assert.equal(contour().length,2);
 assert.match(document.querySelector('.pmc-output [role=alert]').textContent,/PMC-01/);
 globalThis.Worker=Worker;
 await click(button('Paletlere yerleştir'));
 await act(pause);
 assert.equal(contour().length,2);
 assert.ok(document.querySelector('.pmc-scene-box'));
 assert.ok(!document.querySelector('.pmc-preview-state,.pmc-errors'));
});

test('standard stacking settings, per-row capacity, recalculation and clearing',async()=>{
 localStorage.clear();
 const rows=[{id:'R1',name:'Kutu',quantity:3,width:170,length:250,height:50,
   allowRotation:false,orientationMode:'upright',weight:425,stackable:true,color:'#aaccee'}];
 localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows,config:{mirrored:false}}));
 await mountManifest('stack-settings');
 await click(button('Ayarlar'));
 await click(document.querySelector('.stack-settings summary'));
 const report=()=>document.querySelector('[aria-label="İstif özeti"]');
 assert.match(report().textContent,/300 kg/);
 await change(field('En fazla kat'),'1.2');
 assert.match(document.querySelector('.stack-settings [role=alert]').textContent,/tam sayı/);
 await change(field('En fazla kat'),'2');
 assert.equal(report(),null);
 await click(field('Yük 1 izinleri'));
 const capacity=field('Yük 1 azami üst yük (kg)');
 await change(capacity,'-2');
 assert.ok(document.querySelector('.permission-panel .primary').disabled);
 await change(capacity,'424,5');
 await click(document.querySelector('.permission-panel .primary'));
 assert.equal(manifest().rows[0].maxStackLoadKg,424.5);
 await click(button('Paletlere yerleştir'));await act(pause);
 assert.equal(calls.at(-1).config.mechanicalLimits.maxLayers,'2');
 assert.match(report().textContent,/Kat sayısı1/);
 await change(field('En fazla kat'),'');
 assert.equal(manifest().config.mechanicalLimits,undefined);
 await click(field('Yük 1 izinleri'));
 await change(field('Yük 1 azami üst yük (kg)'),'');
 await click(document.querySelector('.permission-panel .primary'));
 assert.equal(manifest().rows[0].maxStackLoadKg,undefined);
});
