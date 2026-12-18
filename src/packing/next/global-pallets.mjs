import {heightSum} from './voids.mjs';
import {families,enumerate,coordinates,materialize,relax} from './repeated-patterns.mjs';
import {PMC,contourHeight} from '../../pmc-engine.mjs';
import {balanceStacks,centerLayout,measureLayout} from '../p04/stability.mjs';
import {EPS} from './spatial.mjs';

// At most one percent above the incumbent, always inside the active profile.
// Search coefficients diversify candidates only. Admission checks are mandatory.
const HEIGHT_FACTOR=1.01, MAX_PROBES=100000;
const prices=[[.20,.5],[.25,.5],[.25,.25],[.15,.25],[.2,.75]];
export function* globalLayouts(pieces,{result,metrics:m},basis,stats,voids=false,cache){
  const groups=families(pieces);
  if(groups.length>24)return;
  const counts=groups.map(g=>g.length);
  const top=Math.min(PMC.maxHeight,m.top*(voids?1:HEIGHT_FACTOR));
  const patterns=enumerate(groups,{...m,top},basis,stats,true,true,voids);
  const weighted=m.meanHeight!=null;
  const available=[];
  for(const p of patterns){
    if(p.top>top+EPS)continue;
    if(weighted){
      let boxes=materialize(groups,[p],result).placements;
      const asPlan=()=>({placements:boxes,pallets:[{index:0,items:boxes}],config:result.config});
      for(const fn of [centerLayout,balanceStacks])boxes=fn(asPlan(),basis)??boxes;
      const q=measureLayout(asPlan(),basis);
      if(!q||!Number.isFinite(q.meanHeight)||q.worstOffset>m.worstOffset+EPS||q.inversions>m.inversions)continue;
      p.both=q.bilateral===1;
      p.offset=q.meanOffset;
      p.mass=q.decks[0].estimate.total;
      p.centerZ=q.meanHeight;
      p.z=(q.meanHeight-m.meanHeight)*q.decks[0].estimate.total;
      p.inv=q.inversions;
    }else{
      p.both=coordinates(p,0).every(({point:b})=>b.z+b.h<=contourHeight(b.x,true)+EPS);
      p.offset=p.z=p.inv=0;
    }
    available.push(p);
  }
  if(!available.length)return;
  stats.patterns=available.length;
  if(cache)Object.assign(cache,{groups,patterns:available.slice()});
  stats.runs=[];
  // An auxiliary demand row reserves at least the existing number of
  // two-sided pallets. A column may consume one unit only if it fits both.
  // The artificial singleton initializes the simplex and is never materialized.
  if(!weighted&&m.bilateral){
    const id=counts.length;
    counts.push(m.bilateral);
    available.push(...available.filter(p=>p.both).map(p=>({...p,ids:[...p.ids,id]})),
      {ids:[id],artificial:true});
  }
  const scale=weighted?m.decks.reduce((s,d)=>s+d.estimate.total,0)/m.pmcs*PMC.maxHeight:1;
  const totalHeight=heightSum(result);
  const plans=[];
  // Try the pure pallet objective first, then charge for unused space
  // under each deck's top. Loaded volume stays constant across plans.
  const trials=weighted?prices:voids?[[0,0],[0,.5],[0,.3]]:[[0,0]];
  for(const [bonus,z] of trials){
    const st={pivots:0,probes:0};
    stats.runs.push(st);
    const cost=weighted?available.map(p=>1-(p.both?bonus:0)+p.offset/PMC.length+z*p.z/scale):
      z?available.map(p=>1+z*(p.top??0)/PMC.maxHeight):null;
    const dual=relax(counts,available,st,cost);
    if(!dual)continue;
    // A plan with the same deck count must improve the total height.
    // Convert the relaxed objective back into a lower bound on count
    // at that height budget. A pure count pass also tries smaller plans.
    if(!weighted&&z){
      const units=dual.rhs.reduce((a,b)=>a+b,0);
      const low=dual.rhs.reduce((sum,x,i)=>sum+x*cost[dual.basis[i]],0);
      dual.adjust=low-units-z*totalHeight/PMC.maxHeight;
    }
    const plan=repair(available,counts,dual,m,voids?m.pmcs:m.pmcs-1,st,!weighted);
    if(plan)plans.push(plan);
  }
  const worst=plan=>Math.max(...plan.map(p=>p.offset));
  const height=plan=>plan.reduce((sum,p)=>sum+p.top,0);
  plans.sort((a,b)=>a.length-b.length||(voids?height(a)-height(b):0)||worst(a)-worst(b));
  for(const plan of plans)yield materialize(groups,plan,result);
}

// In a count-only search reduced costs bound the remaining number of decks.
// With mass data, first keep the integral portion of the priced solution,
// then cover the residual exactly while tracking offset and vertical moments.
function repair(patterns,counts,{basis,gain,rhs,tol,adjust=0},m,limit,stats,countOnly){
  const left=counts.slice(),fixed=[];
  const bound=rhs.reduce((a,b)=>a+b,0)+adjust;
  if(countOnly&&bound>limit+tol)return null;
  if(!countOnly)for(let i=0;i<basis.length;i++){
    if(!Number.isFinite(rhs[i])||rhs[i]< -tol||rhs[i]>limit+tol)return null;
    const p=patterns[basis[i]];
    for(let k=1;k<=rhs[i]+tol;k++){
      for(const id of p.ids)if(--left[id]<0)return null;
      fixed.push(p);
    }
  }
  if(fixed.length>limit)return null;
  const lists=counts.map(()=>[]);
  patterns.forEach((p,j)=>{
    if(p.artificial)return;
    if((!countOnly||gain[j]+limit-bound>=-tol)&&p.ids.every(id=>left[id]))for(const id of new Set(p.ids))lists[id].push(j);
  });
  const times=new Float64Array(patterns.length);
  basis.forEach((j,i)=>times[j]=rhs[i]);
  for(const list of lists)list.sort((a,b)=>Math.abs(gain[b]-gain[a])>tol?gain[b]-gain[a]:times[b]-times[a]||patterns[b].ids.length-patterns[a].ids.length);
  const needs=patterns.map(p=>[...new Set(p.ids)].map(id=>[id,p.ids.filter(k=>id===k).length]));
  const fits=j=>needs[j].every(([i,n])=>left[i]>=n);
  const order=counts.map((_,i)=>i).sort((a,b)=>lists[a].length-lists[b].length);
  const chosen=fixed.slice();
  const seen=new Map();
  let scans=0;
  function fill(slots,both,offset,z,inv,slack){
    if(slots<both||inv>m.inversions)return false;
    let id=order.find(i=>left[i]);
    const key=[slots,...left].join(',');
    const prev=seen.get(key);
    if(prev&&(countOnly||prev.offset<=offset&&prev.z<=z&&prev.inv<=inv&&prev.both<=both))return false;
    seen.set(key,{offset,z,inv,both});
    if(countOnly){
      // Choose the least flexible remaining family after each assignment.
      let min=Infinity;
      for(const i of order)if(left[i]){
        let count=0;
        for(const j of lists[i]){
          if(++scans>2000000){stats.limited=true;return false;}
          if(slack+gain[j]<-tol||!fits(j))continue;
          if(++count>=min)break;
        }
        if(!count)return false;
        if(count<min){min=count;id=i;}
      }
    }
    if(id==null)return both<=0&&offset<=EPS&&z<=EPS;
    if(!slots)return false;
    for(const j of lists[id]){
      if(stats.limited||stats.probes>=MAX_PROBES){stats.limited=true;return false;}
      stats.probes++;
      if(slack+gain[j]<-tol||!fits(j))continue;
      const p=patterns[j];
      for(const i of p.ids)left[i]--;
      if(fill(slots-1,both-p.both,offset+p.offset-(m.meanOffset??0),z+p.z,inv+p.inv,slack+gain[j])){
        chosen.push(p);return true;
      }
      for(const i of p.ids)left[i]++;
    }
    return false;
  }
  const sum=k=>fixed.reduce((s,p)=>s+p[k],0);
  for(let n=Math.max(fixed.length,Math.ceil(bound-tol));n<=limit&&!stats.limited;n++)
    if(fill(n-fixed.length,m.bilateral-sum('both'),sum('offset')-fixed.length*(m.meanOffset??0),sum('z'),sum('inv'),countOnly?n-bound:Infinity))return chosen;
  return null;
}
