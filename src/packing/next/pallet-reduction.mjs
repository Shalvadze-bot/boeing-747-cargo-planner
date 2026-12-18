import {PMC} from '../../pmc-engine.mjs';
import {buildLayout,workBudget} from './kernel.mjs';
import {repeatedLayout} from './repeated-patterns.mjs';
import {EPS} from './spatial.mjs';

const volume=p=>p.items.reduce((sum,b)=>sum+b.w*b.l*b.h,0);
export const move=(b,index)=>index===b.palletIndex?b:{...b,palletIndex:index,touchedPallets:[index],
  y:b.y+(index-b.palletIndex)*PMC.length};

// Dismantle the least occupied decks first. A failed insertion can never
// become part of the incumbent or displace another piece into the backlog.
export function* evacuations({result,metrics},kernel,stats){
  const budget=workBudget(24000);
  const sources=result.pallets.slice().sort((a,b)=>volume(a)-volume(b)||a.index-b.index);
  for(const source of sources.slice(0,6)){
    const fixed=result.placements.filter(b=>b.palletIndex!==source.index)
      .map(b=>move(b,b.palletIndex>source.index?b.palletIndex-1:b.palletIndex));
    const pieces=source.items.map(b=>kernel.byIdMap.get(b.id));
    stats.attempts++;
    const raw=buildLayout({...kernel,fixed,pieces,budget,cap:metrics.pmcs-1,policy:'best-fit'});
    stats.work=budget.counters.work;
    if(raw&&!raw.unplaced.length)yield {...raw,unplaced:result.unplaced};
    if(budget.exhausted)break;
  }
}

// Repack a subset without disturbing the other pallets. Retain the count
// of pallets eligible for either contour within the selected subset.
export function* regroup({result,metrics},pieces,basis,stats){
  const available=result.pallets.slice().sort((a,b)=>volume(a)-volume(b)||a.index-b.index);
  const groups=[available];
  // If the global layout fails its balance test, leave the most
  // populated decks alone, then try redistributing the tallest loads.
  if(metrics.meanHeight!=null&&available.length>=4){
    const top=p=>Math.max(...p.items.map(b=>b.z+b.h));
    groups.push(available.slice().sort((a,b)=>a.items.length-b.items.length)
      .slice(0,Math.ceil(2*available.length/3)));
    groups.push(available.slice().sort((a,b)=>top(b)-top(a))
      .slice(0,Math.ceil(available.length/2)));
  }
  for(const size of [8,5,3])if(size<available.length)groups.push(available.slice(0,size));
  for(const group of groups){
    const ids=new Set(group.map(p=>p.index));
    const instances=new Set(group.flatMap(p=>p.items.map(b=>b.id)));
    const bilateral=metrics.decks.filter(d=>ids.has(d.index)&&d.fitsBoth).length;
    const subset=pieces.filter(p=>instances.has(p.item.instanceId));
    const progress={};
    const raw=repeatedLayout(subset,{result,metrics:{...metrics,pmcs:group.length,bilateral}},basis,progress,true);
    stats.searches.push({size:group.length,...progress});
    if(!raw)continue;
    for(const p of result.pallets)if(!ids.has(p.index)){
      for(const b of p.items)raw.placements.push(move(b,raw.allocated));
      raw.allocated++;
    }
    yield raw;
  }
}

export function keepsBalance(m,old){
  return ['worstOffset','meanOffset','meanHeight'].every(key=>
    Number.isFinite(old[key])&&Number.isFinite(m[key])&&m[key]<=old[key]+EPS);
}
