import {buildLayout,workBudget} from './kernel.mjs';
import {materialize} from './repeated-patterns.mjs';
import {move} from './pallet-reduction.mjs';
import {centerLayout,balanceStacks} from '../p04/stability.mjs';
import {heightSum} from './voids.mjs';
import {EPS} from './spatial.mjs';

const raised=items=>items.filter(b=>b.z>EPS).length;
const height=p=>Math.max(...p.items.map(b=>b.z+b.h));
const tall=(r,top)=>r.pallets.filter(p=>height(p)>=top-EPS).length;
export function improves(result,m,prior,old){
  if(m.top>old.top+EPS||m.pmcs>old.pmcs)return false;
  if(m.pmcs<old.pmcs)return true;
  const delta=heightSum(result)-heightSum(prior);
  const lifts=raised(result.placements)-raised(prior.placements);
  const peaks=tall(result,old.top)-tall(prior,old.top);
  return delta<=EPS&&lifts<=0&&peaks<=0&&(delta< -EPS||lifts<0||peaks<0||
    m.bilateral>old.bilateral||m.meanOffset<old.meanOffset-EPS||m.meanHeight<old.meanHeight-EPS);
}

// Repack only the selected decks. Retain the instance IDs in all other
// slots, translating their global Y origin only when closing a gap.
function splicePlan(result,selected,boxes,count){
  const placements=[];
  let allocated=0,k=0;
  for(const p of result.pallets){
    const replace=selected.has(p.index);
    if(replace&&k>=count)continue;
    const items=replace?boxes.filter(b=>b.palletIndex===k):p.items;
    for(const b of items)placements.push(move(b,allocated));
    if(replace)k++;
    allocated++;
  }
  return {placements,allocated,unplaced:result.unplaced};
}

// A bounded geometric repair can also combine unrelated items when
// catalogue generation reached its diversity or tower limit.
export function* sparseRepairs({result,metrics:m},kernel,stats){
  const budget=workBudget(10000);
  const volume=p=>p.items.reduce((sum,b)=>sum+b.w*b.l*b.h,0);
  const sorted=result.pallets.slice().sort((a,b)=>volume(a)-volume(b));
  for(const size of [2,3,4]){
    if(size>sorted.length)return;
    const selected=new Set(sorted.slice(0,size).map(p=>p.index));
    const pieces=sorted.slice(0,size).flatMap(p=>p.items.map(b=>kernel.byIdMap.get(b.id)));
    for(const policy of ['low-top','cluster']){
      const raw=buildLayout({...kernel,budget,pieces,cap:size-1,policy});
      stats.work=budget.counters.work;
      if(!raw)return;
      if(raw.unplaced.length)continue;
      const boxes=centerBoxes(raw.placements,raw.allocated,result,kernel.basis,m);
      yield splicePlan(result,selected,boxes,raw.allocated);
    }
  }
}

function centerBoxes(boxes,count,result,basis,m){
  if(m.meanHeight!=null)for(const fn of [centerLayout,balanceStacks]){
    const pallets=Array.from({length:count},(_,index)=>({index,items:boxes.filter(b=>b.palletIndex===index)}));
    boxes=fn({placements:boxes,pallets,config:result.config},basis)??boxes;
  }
  return boxes;
}

// Destroy two to four decks, then partition their exact demand again.
// The pattern catalogue is shared with strip filling, never serialized.
export function* rebuildGroups({result,metrics:m},{groups,patterns},basis,stats){
  if(!patterns)return;
  const byId=new Map();
  groups.forEach((g,i)=>g.forEach(p=>byId.set(p.item.instanceId,i)));
  const index=groups.map(()=>[]);
  const exact=new Map();
  for(const p of patterns){
    if(p.top>m.top+EPS||(m.worstOffset!=null&&p.offset>m.worstOffset+EPS))continue;
    index[p.ids[0]].push(p);
    exact.set(p.ids.join(','),p);
  }
  for(const list of index)list.sort((a,b)=>b.ids.length-a.ids.length);
  const copies=new Map();
  const decks=result.pallets.map(p=>{
    const d=m.decks.find(d=>d.index===p.index),e=d.estimate;
    return {p,ids:p.items.map(b=>byId.get(b.id)).sort((x,y)=>x-y),top:height(p),
      both:+d.fitsBoth,offset:e?.offset??0,z:e?(e.center.z-m.meanHeight)*e.total:0,
      volume:p.items.reduce((v,b)=>v+b.w*b.l*b.h,0)};
  }).sort((a,b)=>a.volume-b.volume).filter(d=>{
    d.key=d.ids.join(',');
    copies.set(d.key,(copies.get(d.key)??0)+1);
    return copies.get(d.key)<=4;
  });
  const seen=new Set(),choices=[],plan=[];
  let limit=stats.probes;
  // Skipping identical neighborhoods avoids re-solving copies of a pattern.
  function search(group){
    const key=group.map(d=>d.key).sort().join('|');
    if(seen.has(key))return;
    seen.add(key);
    stats.groups++;
    const ids=group.flatMap(d=>d.ids).sort((a,b)=>a-b);
    const sum=fn=>group.reduce((s,d)=>s+fn(d),0);
    const offset=sum(d=>d.offset-(m.meanOffset??0)),z=sum(d=>d.z);
    const lifts=sum(d=>raised(d.p.items)),both=sum(d=>d.both);
    const total=sum(d=>d.top),peaks=sum(d=>+(d.top>=m.top-EPS));
    let best;
    function visit(left,slots,h,r,b,o,v,t){
      if(!left.length){
        if(b<both||o>offset+EPS||v>z+EPS)return;
        const saved=group.length-plan.length;
        if(!saved&&(h>total+EPS||r>lifts||t>peaks||
          (h>=total-EPS&&r===lifts&&t===peaks&&b===both&&o>=offset-EPS&&v>=z-EPS)))return;
        const score=[saved,total-h,lifts-r,peaks-t,b-both,offset-o,z-v];
        if(!best||compare({score},best)<0)best={score,plan:plan.slice(),group};
        return;
      }
      if(!slots||b+slots<both)return;
      const list=slots===1?[exact.get(left.join(','))]:index[left[0]];
      for(const p of list){
        if(stats.probes>=limit)return;
        stats.probes++;
        if(!p||p.ids.length>left.length)continue;
        const rest=[];
        let j=0;
        for(const i of left)if(i===p.ids[j])j++;else rest.push(i);
        if(j!==p.ids.length)continue;
        plan.push(p);
        visit(rest,slots-1,h+p.top,r+p.ids.length-1-!!p.b-!!p.c,b+p.both,
          o+p.offset-(m.meanOffset??0),v+(p.mass?(p.centerZ-m.meanHeight)*p.mass:0),t+(p.top>=m.top-EPS));
        plan.pop();
      }
    }
    visit(ids,group.length,0,0,0,0,0,0);
    if(best)choices.push(best);
  }
  function combine(group,start,n){
    if(group.length===n)return search(group);
    for(let i=start;i<=decks.length-n+group.length;i++){
      if(stats.probes>=limit||seen.size>=450)return;
      combine([...group,decks[i]],i+1,n);
    }
  }
  // Reserve probes for larger neighborhoods even on diverse inputs.
  for(const [size,quota] of [[2,45000],[3,95000],[4,70000]]){
    limit+=quota;
    combine([],0,size);
  }
  function compare(a,b){
    for(let i=0;i<a.score.length;i++){
      const diff=b.score[i]-a.score[i];
      if(Math.abs(diff)>EPS)return diff;
    }
    return 0;
  }
  for(const {group,plan} of choices.sort(compare).slice(0,3)){
    const ids=new Set(group.flatMap(d=>d.p.items.map(b=>b.id)));
    const subset=groups.map(g=>g.filter(p=>ids.has(p.item.instanceId)));
    const local=materialize(subset,plan,result);
    const boxes=centerBoxes(local.placements,plan.length,result,basis,m);
    yield splicePlan(result,new Set(group.map(d=>d.p.index)),boxes,plan.length);
  }
}
