// Synthetic cases only, no connection to cargo records.
import {randomFrom} from '../../src/packing/next/neighborhood.mjs';
export function generate(seed) {
  const next=randomFrom(seed);
  const n=(a,b)=>a+Math.floor(next()*(b-a+1));
  const rows=Array.from({length:n(3,7)},(_,i)=>({
    id:'s'+i,name:'Deneme '+(i+1),quantity:n(1,4),length:n(6,16)*10,width:n(4,12)*10,
    height:n(3,12)*10,weight:n(5,60),allowRotation:n(0,4)>0,stackable:n(0,4)>0,
    orientationMode:n(0,3)===0?'all':'upright'
  }));
  return {rows,config:{maxPallets:seed%3===0?1:seed%3===1?2:null,mirrored:seed%2===0}};
}
