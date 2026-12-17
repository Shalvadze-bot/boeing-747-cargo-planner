import {stable,EPS} from '../next/spatial.mjs';
import {rank} from '../p04/search.mjs';
import {foundationBetter} from '../next/foundation-quality.mjs';
import {chooseRedistribution,chooseLayerFirst,layerCandidate} from '../next/redistribution-quality.mjs';
import {selectedTotals} from './manifest.mjs';

// Preserve a deterministic search budget. Exhausting it is not evidence that
// there is no better set. Every returned subset must still be fully repacked.
export function capacityReason(groups,flight){
  if(!flight)return null;
  const m=selectedTotals(groups),base=flight.existingMass;
  if(m.netKg==null)return 'PIECE_MASS_REQUIRED';
  if(m.netKg+base.netKg>flight.limits.netKg+EPS)return 'NET_KG';
  if(m.volumeM3+base.volumeM3>flight.limits.volumeM3+EPS)return 'VOLUME_M3';
  if(m.netKg+base.grossKg>flight.limits.grossKg+EPS)return 'GROSS_KG';
  if(flight.bound){
    const equipment=flight.supply(0);
    // Every non-empty plan has a first PMC. Ignoring all additional tares
    // makes the comparison conservative even if equipment varies by PMC.
    const minimum=m.netKg+equipment.tareKg+equipment.auxiliaryKg+equipment.epsKg;
    if(!flight.bound.zones.length)return 'INSUFFICIENT_POSITIONS';
    if(minimum>flight.bound.grossKg+EPS)return 'AVAILABLE_ZONE_CAPACITY';
  }
  return null;
}
export function removalChoices(manifest,pinned,flight,max){
  const eligible=manifest.list.filter(g=>!pinned.has(g.awb));
  const all=manifest.list;
  const sets=new Map();
  const threshold=eligible.length<=10;
  const consider=items=>{
    if(!items.length||items.length===all.length)return;
    const names=items.map(g=>g.awb).sort(stable),key=JSON.stringify(names);
    if(sets.has(key))return;
    const skip=new Set(names);
    const keep=all.filter(g=>!skip.has(g.awb));
    if(capacityReason(keep,flight))return;
    const totals=selectedTotals(keep);
    sets.set(key,{held:names,key,...totals});
  };
  if(threshold){
    for(let mask=1;mask<(1<<eligible.length);mask++)consider(eligible.filter((_,i)=>mask&(1<<i)));
  }else{
    // Large inputs: keep singles, pairs and different cumulative removals.
    // No partial AWB is ever considered, even in a budget-limited search.
    for(const [i,g] of eligible.entries()){
      consider([g]);
      for(const other of eligible.slice(i+1))consider([g,other]);
    }
    for(const key of ['count','volumeM3','netKg']){
      const order=[...eligible].sort((a,b)=>(a[key]??0)-(b[key]??0)||stable(a.awb,b.awb));
      for(const sorted of [order,[...order].reverse()])for(let i=3;i<=sorted.length;i++)
        consider(sorted.slice(0,i));
    }
  }
  const values=[...sets.values()];
  // Interleave rankings. No exchange rate between kilograms, pieces and m³.
  const lists=['netKg','volumeM3','count','groups'].map(k=>[...values].sort((a,b)=>
    (k==='groups'?a.held.length-b.held.length:(b[k]??0)-(a[k]??0))||
    a.held.length-b.held.length||b.count-a.count||stable(a.key,b.key)));
  const unique=new Map();
  for(let n=0;n<values.length&&unique.size<max;n++)for(const list of lists)
    if(unique.size<max)unique.set(list[n].key,list[n].held);
  return {options:[...unique.values()],eligible:sets.size,bounded:!threshold||values.length>max};
}

export function floorWaste(result){
  let area=0;
  for(const deck of result.pallets){
    const base=deck.items.filter(b=>b.z<EPS);
    if(!base.length)return Infinity;
    const w=Math.max(...base.map(b=>b.x+b.w))-Math.min(...base.map(b=>b.x));
    const l=Math.max(...base.map(b=>b.y+b.l))-Math.min(...base.map(b=>b.y));
    area+=Math.max(0,w*l-base.reduce((s,b)=>s+b.w*b.l,0));
  }
  return area/10000;
}
export const goals=['recommended','compact','balance','count'];
function score(c,goal){
  const {metrics:m,shipments:s,flight:f}=c;
  const stability=[m.inversions,m.peak,m.sum];
  const balance=[f?.drift??0,m.worstOffset??0,m.meanOffset??0,m.meanHeight??0];
  const grouping=[s.extraPallets,s.mixed];
  const approach=[m.pmcs,...grouping,c.wasteM2,m.top];
  if(goal==='balance')return [...balance,...stability,...approach];
  if(goal==='compact')return [m.pmcs,...stability,...grouping,c.wasteM2,...balance,m.top];
  if(goal==='count')return [-s.delivered.count,...stability,...approach,...balance];
  // Capacity is handled as a Pareto filter before this ranking. Prefer
  // grouping at equal capacity, without elevating an unstable layout.
  return [...stability,...approach,...balance,m.raised,-m.bilateral];
}
export function bestFor(candidates,goal){
  const pool=goal==='balance'?candidates.filter(c=>c.metrics.meanOffset!=null):candidates;
  if(!pool.length)return null;
  const winner=list=>list.reduce((a,b)=>rank(score(a,goal),score(b,goal))<=0?a:b);
  if(goal!=='recommended')return winner(pool);
  const previous=pool.filter(c=>!layerCandidate(c));
  const old=previous.filter(c=>!c.id?.startsWith('foundation-v67-'));
  if(!old.length)return winner(pool);
  const normal=old.filter(c=>!c.id?.startsWith('foundation-'));
  let best=winner(normal.length?normal:old);
  const comparable=(c,b)=>JSON.stringify(c.shipments.held)===JSON.stringify(b.shipments.held)&&
    c.shipments.delivered.count===b.shipments.delivered.count&&
    c.shipments.extraPallets<=b.shipments.extraPallets&&
    c.shipments.mixed<=b.shipments.mixed&&
    (c.flight?.drift??0)<=(b.flight?.drift??0)+EPS;
  for(const c of old.filter(c=>c.id?.startsWith('foundation-'))){
    if(comparable(c,best)&&foundationBetter(c,best))best=c;
  }
  // Only compare the same whole-AWB set; all candidates already passed the
  // manifest, geometry, and (if applicable) whole-flight validator.
  if(best.result.placements.some(b=>b.z>EPS))
    best=chooseRedistribution(previous.filter(c=>comparable(c,best)),best).best;
  if(pool.some(layerCandidate))return chooseLayerFirst(pool.filter(c=>comparable(c,best)),best);
  return best;
}
export function frontier(candidates){
  return candidates.filter(a=>!candidates.some(b=>{
    const x=a.shipments.delivered,y=b.shipments.delivered;
    if(x.netKg==null||y.netKg==null)return false;
    return y.netKg>=x.netKg-EPS&&y.volumeM3>=x.volumeM3-EPS&&
      (y.netKg>x.netKg+EPS||y.volumeM3>x.volumeM3+EPS);
  }));
}
export function goalSet(candidates){
  const nonDominated=frontier(candidates);
  return Object.fromEntries(goals.map(g=>[g,bestFor(g==='count'?candidates:nonDominated,g)]));
}
