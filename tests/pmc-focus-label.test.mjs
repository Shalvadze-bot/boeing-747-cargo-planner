import test from 'node:test';
import assert from 'node:assert/strict';
import {focusLabel} from '../src/features/pmc/focus-label.mjs';
const item={id:'K42:1'};
const face=(x,end,target=item,y=100)=>({item:target,points:[[x,y],[end,y],[end,y+100],[x,y+100]]});
test('callout flips sides and stays inside scene even at zoom',()=>{
 for(const [x,end] of [[10,160],[680,810],[-100,50],[720,1100]]){
   const c=focusLabel([face(x,end)],item);
   assert.ok(c.cardX>=12&&c.cardX+c.width<=888);
   assert.ok(c.x>x&&c.x<end);
   assert.ok(x<450?c.cardX>c.x:c.cardX<c.x);
 }
 assert.ok(focusLabel([face(240,320)],item).cardX<240);
 assert.ok(focusLabel([face(550,610)],item).cardX>610);
});
test('dot is on visible cargo only, after occlusion and caption',()=>{
 const target=face(400,530);
 assert.equal(focusLabel([target,face(400,600,{})],item),null);
 const c=focusLabel([target,face(440,600,{})],item,[[419,150]]);
 assert.ok(c.x<440&&c.x>400&&(c.y<136||c.y>155));
 assert.equal(focusLabel([face(910,980)],item),null);
});
