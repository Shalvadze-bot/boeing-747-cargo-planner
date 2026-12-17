import test from 'node:test';
import assert from 'node:assert/strict';
import {measurements} from '../src/features/pmc/part-measures.mjs';
test('manifest labels follow their own edges for all six poses',()=>{
 const row={width:20,length:30,height:'40'};
 for(const [orientationFace,axes] of [['upright',[0,1,2]],['side-width',[2,1,0]],['side-length',[0,2,1]]]){
  for(const order of [axes,[axes[1],axes[0],axes[2]]]){
   const [w,l,h]=order.map(k=>[20,30,40][k]);
   assert.deepEqual(measurements({w,l,h,orientationFace},row),order.map(k=>['g20cm','u30cm','y40cm'][k]));
  }
 }
});
test('face disambiguates equal lengths, obsolete values are never relabelled',()=>{
 const row={width:20,height:20,length:30};
 assert.deepEqual(measurements({w:20,h:20,l:30,orientationFace:'side-width'},row),['y20cm','u30cm','g20cm']);
 assert.equal(measurements({w:40,h:20,l:30},row),null);
});
