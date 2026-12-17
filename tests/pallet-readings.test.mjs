import test from 'node:test';
import assert from 'node:assert/strict';
import {palletBounds,poseText,coordinateText} from '../src/features/pmc/pallet-readings.mjs';
const p={palletIndex:2,x:9.42,y:666,z:160,l:135,w:130,h:70};
test('Local XYZ at both corners use physical width on X and length on Y',()=>{
 for(let i=0;i<15;i++){
  const b=palletBounds({...p,palletIndex:i,y:31+i*317.5},317.5);
  assert.equal(coordinateText(b.start),'X 9,42 · Y 31 · Z 160');
  assert.equal(coordinateText(b.end),'X 139,42 · Y 166 · Z 230');
 }
});
test('Long cargo keeps its signed origin on a reserved pallet',()=>{
 const b=palletBounds({...p,y:1975,localY:-12,l:400},317.5);
 assert.equal(b.start[1],-12);
 assert.equal(b.end[1],388);
});
test('Face and in-plane rotation are separate, equal dimensions cannot prove a tilt',()=>{
 const r={length:135,width:70,height:'130'};
 assert.equal(poseText(p,r),'Yan yatırıldı · Genişlik dikey');
 assert.equal(poseText({...p,w:135,l:130},r),'Yan yatırıldı · Genişlik dikey · Tabanda 90°');
 assert.equal(poseText({...p,w:70,h:130},r),'Dik');
 assert.equal(poseText({...p,w:70,h:135,l:130},r),'Yan yatırıldı · Uzunluk dikey');
 assert.equal(poseText({...p,w:70,l:70},{length:70,width:70,height:70}),'Yön belirlenemedi');
});
