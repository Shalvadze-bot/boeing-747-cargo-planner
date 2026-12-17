import {closeStackGaps} from '../p04/stability.mjs';
import {boundary} from './mep.mjs';
import {faceContact} from './contact.mjs';
import {EPS} from './spatial.mjs';

// Score actual shared vertical faces once per pair. Contact with the
// mathematical pallet boundary does not count as cargo-to-cargo contact.
export function sideArea(boxes,index){
  const bounds=boundary(index);
  return boxes.reduce((sum,b,i)=>sum+faceContact(b,boxes.slice(0,i),bounds).sideCm2,0);
}

export function compactStacks(result,basis){
  const changes=new Map();
  for(const {index,items} of result.pallets){
    if(items.length<2)continue;
    let area=sideArea(items,index),best=null;
    for(const rear of [true,false]){
      const boxes=closeStackGaps(items,index,!!result.config.mirrored,basis,rear);
      if(!boxes)continue;
      const next=sideArea(boxes,index);
      if(next>area+EPS){area=next;best=boxes;}
    }
    if(best)for(const b of best)changes.set(b.id,b);
  }
  return changes.size?result.placements.map(b=>changes.get(b.id)??b):null;
}
