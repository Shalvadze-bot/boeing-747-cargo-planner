import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JSDOM} from 'jsdom';
import {runLongCargo} from '../src/pmc-long-cargo.mjs';
const output=resolve('node_modules/.cache/pmc-dimensions-'+process.pid+'.mjs');
await mkdir(resolve('node_modules/.cache'),{recursive:true});
await build({entryPoints:['src/PmcScene.jsx'],outfile:output,bundle:true,packages:'external',format:'esm',platform:'node',jsx:'automatic',loader:{'.css':'empty'}});
const {default:Scene}=await import(pathToFileURL(output));
test('measurement toggle hides long-cargo overhang dimensions without altering geometry or other labels',()=>{
 const r=runLongCargo([{id:'test',name:'Long cargo',width:88,length:400,height:60,quantity:1,weight:25,allowRotation:false}],{longCargoAlignment:'rear'});
 const draw=showDimensions=>new JSDOM(renderToStaticMarkup(React.createElement(Scene,{placements:r.placements,showDimensions}))).window.document;
 const on=draw(true),off=draw(false);
 assert.equal(on.querySelectorAll('[data-dimension*="overhang"]').length,2);
 assert.equal(off.querySelectorAll('[data-dimension]').length,0);
 assert.deepEqual([...off.querySelectorAll('.pmc-scene-box')].map(n=>n.getAttribute('points')),[...on.querySelectorAll('.pmc-scene-box')].map(n=>n.getAttribute('points')));
 assert.equal(off.querySelectorAll('.pmc-scene-contour').length,on.querySelectorAll('.pmc-scene-contour').length);
 assert.doesNotMatch(off.querySelector('.pmc-scene-canvas').textContent,/ÖN UZUN|ARKA UZUN/);
 assert.doesNotMatch(on.querySelector('.pmc-scene-canvas').textContent,/ÖN UZUN|ARKA UZUN/);
 assert.equal(off.querySelector('.pmc-scene-edge-label'),null);
 assert.doesNotMatch(off.querySelector('.pmc-scene-pallet-label').textContent,/SOL UZUN|SAĞ UZUN/);
 assert.doesNotMatch(off.querySelector('.pmc-scene-canvas').textContent,/SOL UZUN|SAĞ UZUN/);
 assert.doesNotMatch(on.querySelector('.pmc-scene-canvas').textContent,/SOL UZUN|SAĞ UZUN/);
 assert.doesNotMatch(off.querySelector('.pmc-scene-canvas').textContent,/X=243,84/);
 assert.equal(off.querySelectorAll('.pmc-focus-label').length,0);
 assert.match(off.querySelector('.pmc-scene-legend').textContent,/8,5 cm/);
});
await rm(output,{force:true});

test('3D piece dimensions use real placed widths, lengths and heights independently of contour and ID labels',()=>{
 const large={id:'K01',name:'A',palletIndex:0,x:12,y:140,z:0,w:120,l:150,h:113};
 const small={id:'K02',name:'B',palletIndex:0,x:156,y:249,z:0,w:28.5,l:36,h:20};
 const draw=(options={})=>new JSDOM(renderToStaticMarkup(React.createElement(Scene,{
   placements:[large,small],selectedPallet:0,showDimensions:false,labels:false,...options
 }))).window.document;
 const off=draw({selectedItemId:'K02'}),on=draw({partMeasures:true,selectedItemId:'K02'});
 assert.equal(off.querySelector('.pmc-edge-reading'),null);
 assert.equal(on.querySelector('[data-dimension]'),null);
 const texts=selector=>[...on.querySelectorAll(selector+' .pmc-edge-reading')].map(n=>n.textContent);
 assert.deepEqual(texts('.pmc-scene-canvas'),['g120cm','u150cm','y113cm']);
 assert.deepEqual(texts('.pmc-measure-inset'),['g28,5cm','u36cm','y20cm']);
 assert.match(on.querySelector('.pmc-piece-readings text:last-child').getAttribute('transform'),/rotate\(-90\)/);
 assert.equal(draw({partMeasures:true}).querySelector('.pmc-measure-inset'),null);
 const polygons=doc=>[...doc.querySelectorAll('.pmc-scene-box')].map(f=>f.getAttribute('points'));
 assert.deepEqual(polygons(off),polygons(on));
});
