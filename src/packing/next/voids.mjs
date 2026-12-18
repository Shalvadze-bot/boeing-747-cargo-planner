import {PMC} from '../../pmc-engine.mjs';
import {EPS} from './spatial.mjs';

const MAX_FILL_TESTS=200000;

// Combine a pair of supported stacks into a single occupied rectangle.
// Test the free strip at either side or end, including a stacked filler.
// A layout discarded during pair deduplication may leave the best cavity.
export function fillStrips(towers,spans,record,stats){
  const L=PMC.usableLength+EPS;
  const byLength=towers.slice().sort((a,b)=>a[0].face.l-b[0].face.l);
  const byRoom=towers.map((t,i)=>({t,room:spans[i]})).sort((a,b)=>b.room-a.room);
  const innerChoices=new Map();
  const minW=Math.min(...towers.map(t=>t[0].face.w));
  const pairOrders=[false,true];
  // Keep the same trial budget across all three strip directions.
  stats.checked=0;
  const minL=byLength[0]?.[0].face.l;
  for(const [i,a] of towers.entries()){
    const {w,l}=a[0].face;
    for(let j=0;j<towers.length;j++){
      const b=towers[j];
      const v=b[0].face;
      const along=l+v.l<=L,across=w<=spans[j]+EPS;
      if(!along&&!across)continue;
      for(const side of pairOrders){
        if(side?!across:!along)continue;
        const dx=side?w:0,dy=side?0:l;
        const length=Math.max(l,dy+v.l),width=Math.max(w,dx+v.w);
        if(length+minL<=L)for(const c of byLength){
          if(c[0].face.l+length>L)break;
          if(stats.checked>=MAX_FILL_TESTS){stats.truncated=true;return;}
          stats.checked++;
          record(a,b,dx,dy,c,0,length);
        }
        for(const {t,room} of byRoom){
          if(room+EPS<width)break;
          if(stats.checked>=MAX_FILL_TESTS){stats.truncated=true;return;}
          stats.checked++;
          record(a,b,dx,dy,t,width,0);
        }
        const inner=Math.min(spans[i],spans[j]-dx);
        if(side||inner+EPS<minW)continue;
        if(!innerChoices.has(inner))innerChoices.set(inner,byLength.filter(c=>c[0].face.w<=inner+EPS));
        for(const c of innerChoices.get(inner)){
          const cw=c[0].face.w;
          if(stats.checked>=MAX_FILL_TESTS){stats.truncated=true;return;}
          stats.checked++;
          record(c,a,cw,0,b,cw,l);
        }
      }
    }
  }
}

// Sum each deck's actual top once. Consolidation must never trade one very
// tall deck for a lower average. The maximum is checked separately.
export function heightSum(result){
  return result.pallets.reduce((sum,p)=>sum+Math.max(0,...p.items.map(b=>b.z+b.h)),0);
}
export function betterFill(candidate,prior){
  if(candidate.pallets.length<prior.pallets.length)return true;
  const raised=r=>r.placements.filter(b=>b.z>EPS).length;
  return candidate.pallets.length===prior.pallets.length&&
    raised(candidate)<=raised(prior)&&heightSum(candidate)<heightSum(prior)-EPS;
}
