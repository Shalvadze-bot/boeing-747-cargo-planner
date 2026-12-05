import { boxRelation } from '../geometry/pmc-geometry.mjs';
import { validateSingleLayerCandidate } from '../geometry/validate-placement.mjs';
import { boxRect, rectArea } from './maximal-space.mjs';
import { stableId } from './single-layer-input.mjs';

const bySize=(a,b)=>a.item.area-b.item.area || stableId(a.box.id,b.box.id);
const sumArea=entries=>entries.reduce((sum,entry)=>sum+entry.item.area,0);

function distance(rect, box) {
  return Math.max(0,rect.x0-box.x1,box.x0-rect.x1)+Math.max(0,rect.y0-box.y1,box.y0-rect.y1);
}

function sampleObstructions({incumbent,groups,footprint,profile,geometry,budget,protectedIds}) {
  const waiting=incumbent.missed.map(miss=>miss.item).sort((a,b)=>b.area-a.area || stableId(a.id,b.id))[0];
  if (!waiting) return [];
  let best=[];
  for (const shape of waiting.orientations) {
    for (const x of [footprint.x0,footprint.x1-shape.w]) for (const y of [footprint.y0,footprint.y1-shape.l]) {
      if (!budget.spend('probes')) return [];
      const candidate={id:waiting.id,x,y,z:0,...shape};
      if (!validateSingleLayerCandidate(candidate,waiting,profile,geometry,[]).eligible) continue;
      for (const group of groups) {
        if (!budget.spend('probes')) return [];
        budget.collisionQueries++;
        budget.collisionNeighbours+=group.entries.length;
        const blocked=group.entries.filter(entry=>{
          budget.exactCollisionChecks++;
          return boxRelation(entry.box,candidate)==='OVERLAP';
        });
        if (!blocked.length || blocked.some(entry=>protectedIds.has(entry.box.id))) continue;
        if (!best.length || blocked.length<best.length || blocked.length===best.length && sumArea(blocked)<sumArea(best)) {
          best=blocked;
        }
      }
    }
  }
  return best;
}

export const destroyOperators = Object.freeze({
  'low-utilization': ({groups,movable}) => {
    const chosen=[...groups].filter(group=>group.entries.some(movable))
      .sort((a,b)=>sumArea(a.entries)-sumArea(b.entries) || a.index-b.index)[0];
    return {removed:chosen?.entries.filter(movable).sort(bySize).slice(0,3)??[]};
  },
  'fragmented-region': ({groups,movable}) => {
    const chosen=[...groups].filter(group=>group.entries.some(movable))
      .sort((a,b)=>b.free.length-a.free.length || a.index-b.index)[0];
    const region=chosen && [...chosen.free].sort((a,b)=>rectArea(b)-rectArea(a))[0];
    return {removed:region ? chosen.entries.filter(movable).sort((a,b)=>
      distance(region,boxRect(a.box))-distance(region,boxRect(b.box)) || bySize(a,b)).slice(0,3) : []};
  },
  'unplaced-obstruction': context => ({removed:sampleObstructions(context)}),
  'related-packages': ({incumbent,movable,nextRandom}) => {
    const entries=incumbent.placements.filter(movable).sort((a,b)=>stableId(a.box.id,b.box.id));
    if (!entries.length) return {removed:[]};
    const anchor=entries[Math.floor(nextRandom()*entries.length)].item;
    const similarity=entry=>Math.abs(entry.item.w-anchor.w)+Math.abs(entry.item.l-anchor.l)+
      Math.abs(entry.item.h-anchor.h);
    return {removed:entries.filter(entry=>entry.item.orientations.length===anchor.orientations.length)
      .sort((a,b)=>similarity(a)-similarity(b) || bySize(a,b)).slice(0,4)};
  },
  'empty-final': ({groups,movable}) => {
    const last=groups.at(-1);
    return last && last.entries.every(movable) ? {removed:last.entries,closedIndex:last.index} : {removed:[]};
  },
});

function randomSource(seed) {
  let state=seed>>>0;
  return ()=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return state/2**32;
  };
}

export function searchNeighborhoods({context,budget,iterationLimit,seed,protectedIds,repair,accept,getIncumbent}) {
  const operators=Object.entries(destroyOperators);
  const nextRandom=randomSource(seed);
  const movable=entry=>!protectedIds.has(entry.box.id);
  const stats={attempted:0,repaired:0,improvements:0,operators:{}};
  for (let index=0;index<iterationLimit && !budget.check();index++) {
    const incumbent=getIncumbent();
    if (!incumbent.placements.length) break;
    const groups=[...incumbent.pallets].map(([index,pallet])=>({index,free:pallet.free,entries:[]}))
      .sort((a,b)=>a.index-b.index);
    const byIndex=new Map(groups.map(group=>[group.index,group]));
    for (const entry of incumbent.placements) byIndex.get(entry.index).entries.push(entry);
    const [name,operator]=operators[index%operators.length];
    const count=stats.operators[name]??={attempts:0,repairs:0,improvements:0};
    count.attempts++;stats.attempted++;
    const {removed,closedIndex}=operator({...context,incumbent,groups,movable,nextRandom,budget,protectedIds});
    if (!removed.length || budget.check()) continue;
    const ids=new Set(removed.map(entry=>entry.box.id));
    const retained=incumbent.placements.filter(entry=>!ids.has(entry.box.id));
    const pending=[...incumbent.missed.map(miss=>miss.item),...removed.map(entry=>entry.item)];
    const layout=repair({name,retained,pending,closedIndex,index});
    if (layout.stopped==='CANCELLED') break;
    stats.repaired++;count.repairs++;
    if (accept(layout)) { stats.improvements++;count.improvements++; }
  }
  return stats;
}
