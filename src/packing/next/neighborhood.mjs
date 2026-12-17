import {PMC} from '../../pmc-engine.mjs';
import {subtract} from '../p04/search.mjs';
import {intersects,stable} from './spatial.mjs';

export function randomFrom(seed) {
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('Invalid seed');
  let state=seed;
  return ()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
}
const byId=(a,b)=>stable(a.id,b.id);
const area=b=>b.w*b.l;
const deckArea=d=>d.items.reduce((n,b)=>n+(b.z===0?area(b):0),0);
const gapArea=r=>(r.x1-r.x0)*(r.y1-r.y0);
function fragmented(deck) {
  const origin=deck.index*PMC.length;
  const spaces=deck.items.filter(b=>b.z===0).reduce(subtract,[{x0:PMC.margin,x1:PMC.width-PMC.margin,
    y0:origin+PMC.margin,y1:origin+PMC.length-PMC.margin}]);
  return {deck,spaces:spaces.sort((a,b)=>gapArea(b)-gapArea(a))};
}
function distance(b,gap) {
  return Math.max(0,b.x-gap.x1,gap.x0-b.x-b.w)+Math.max(0,b.y-gap.y1,gap.y0-b.y-b.l);
}

// The full upper dependency closure must be rebuilt. Locking even a single
// upper piece also freezes its supporting chain, including shared supports.
export function frozenChain(boxes,locked) {
  const frozen=new Set(locked);
  for(const b of [...boxes].sort((a,b)=>b.z-a.z))
    if(frozen.has(b.id))for(const id of b.supportIds)frozen.add(id);
  return frozen;
}
export function liftedClosure(boxes,roots) {
  const removed=new Set(roots);
  for(const b of [...boxes].sort((a,b)=>a.z-b.z))
    if(b.supportIds.some(id=>removed.has(id)))removed.add(b.id);
  return removed;
}

export const destroyNames=['empty-final','low-utilization','fragmented-region','unplaced-obstruction','related-packages','upper-group'];
export const repairNames=['best-fit','mass','cluster','count','low-top','cavity'];

// P08. Probe real missing pieces at admissible extreme points. A blocker is
// only a removal suggestion. Repair never bypasses the candidate validator.
function obstruction({plan,missing,canMove,probe}) {
  let best=null;
  for(const p of missing.slice(0,3))for(const d of plan.pallets)for(const face of p.faces) {
    if(face.w>PMC.usableWidth||face.l>PMC.usableLength||face.h>PMC.maxHeight)continue;
    const edge=plan.config.mirrored?PMC.width-PMC.margin-face.w:PMC.margin;
    const y0=PMC.length*d.index+PMC.margin;
    for(const y of [y0,y0+PMC.usableLength-face.l,...d.items.slice(0,6).map(b=>b.y)]) {
      if(!probe())return [];
      const test={...face,x:edge,y,z:0};
      const hits=d.items.filter(b=>intersects(test,b));
      if(!hits.length||!hits.every(canMove)||hits.length>5)continue;
      if(!best || hits.length<best.length)best=hits;
    }
  }
  return best??[];
}
export function removeGroup({plan,missing,byIdMap,locked=new Set(),name,random,probe=()=>true}) {
  const frozen=frozenChain(plan.placements,locked);
  const canMove=b=>!frozen.has(b.id);
  const available=plan.placements.filter(canMove);
  const decks=plan.pallets.filter(d=>d.items.some(canMove));
  if(!available.length)return {removed:new Set()};
  const count=2+Math.floor(random()*4);
  let roots=[],cap;
  switch(name) {
    case 'empty-final': {
      const last=plan.pallets.at(-1);
      if(last.index>0 && last.items.every(canMove)){
        roots=last.items;
        cap=last.index;
      }
      break;
    }
    case 'low-utilization': {
      const sparse=decks.sort((a,b)=>deckArea(a)-deckArea(b)||b.index-a.index)[0];
      roots=sparse.items.filter(canMove).sort((a,b)=>area(b)-area(a)||byId(a,b)).slice(0,count);
      break;
    }
    case 'fragmented-region': {
      const {deck,spaces}=decks.map(fragmented).sort((a,b)=>b.spaces.length-a.spaces.length)[0];
      if(spaces.length)roots=deck.items.filter(canMove).sort((a,b)=>
        distance(a,spaces[0])-distance(b,spaces[0])||byId(a,b)).slice(0,count);
      break;
    }
    case 'unplaced-obstruction':
      roots=obstruction({plan,missing,canMove,probe});
      break;
    case 'related-packages': {
      const anchor=available[Math.floor(random()*available.length)];
      const similarity=b=>Math.abs(b.w-anchor.w)+Math.abs(b.l-anchor.l)+Math.abs(b.h-anchor.h);
      roots=available.filter(b=>byIdMap.get(b.id)?.faces.length===byIdMap.get(anchor.id)?.faces.length)
        .sort((a,b)=>similarity(a)-similarity(b)||byId(a,b)).slice(0,count);
      break;
    }
    case 'upper-group':
      roots=available.filter(b=>b.z>0).sort((a,b)=>b.z+b.h-a.z-a.h||byId(a,b)).slice(0,count);
      break;
    default: throw new RangeError('Unknown destroy operator');
  }
  const removed=liftedClosure(plan.placements,roots.map(b=>b.id));
  if([...removed].some(id=>frozen.has(id)))throw Error('Locked support');
  return {removed,cap};
}

// P12. First cover the operators, then draw independently from both reward
// distributions. Non-improvements never replace a validated incumbent. Use
// only deterministic work counters, not machine speed, to stop an iteration.
export function adaptation(seed,adaptive) {
  const random=randomFrom(seed);
  const init=names=>Object.fromEntries(names.map(k=>[k,{weight:1,tries:0,wins:0}]));
  const destroy=init(destroyNames),repair=init(repairNames);
  function pick(table,i) {
    const keys=Object.keys(table);
    if(!adaptive||i<keys.length)return keys[i%keys.length];
    let target=random()*keys.reduce((n,k)=>n+table[k].weight,0);
    for(const k of keys)if((target-=table[k].weight)<=0)return k;
    return keys.at(-1);
  }
  function reward(stat,value) {
    stat.tries++;
    if(value>0)stat.wins++;
    if(adaptive)stat.weight=Math.max(.2,Math.round((.72*stat.weight+.28*value)*1e6)/1e6);
  }
  return {random,destroy,repair,
    next(i) {
      // Rotate the fixed repair order across cycles as well.
      const d=pick(destroy,i),r=pick(repair,adaptive?i:(i+Math.floor(i/repairNames.length))%repairNames.length);
      return {d,r,update(value) {reward(destroy[d],value);reward(repair[r],value);}};
    }};
}
