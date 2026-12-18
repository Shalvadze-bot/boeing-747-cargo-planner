// An optional, bounded alternative to the incumbent. No manifest names, ids
// or particular package dimensions participate in the search.
import {PMC} from '../../pmc-engine.mjs';
import {slenderness} from '../p04/stability.mjs';
import {roofRange} from './mep.mjs';
import {placed} from './kernel.mjs';
import {EPS} from './spatial.mjs';

const MAX_GROUPS=24, MAX_TOWERS=1500, MAX_PATTERNS=3000;
const MAX_PIVOTS=96, MAX_PROBES=100000;

// A group can span source rows, but only when every geometry, load and
// permission is interchangeable. Keep the actual instances for the final pass.
function families(pieces){
  const groups=new Map();
  for(const p of pieces){
    const key=JSON.stringify([p.faces,p.kg,p.canSupport,p.item.stackable,p.item.maxStackLoadKg]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(p);
  }
  return [...groups.values()];
}

// Build single-base towers. A pair of identical boxes can share the top
// surface. Both must be supported by the same base, with no bridging.
function enumerate(groups,limits,basis,stats){
  const faces=[];
  for(const [id,[piece]] of groups.entries())for(const face of piece.faces){
    const {w,l,h}=face;
    if(w>PMC.usableWidth+EPS||l>PMC.usableLength+EPS||h>limits.top+EPS||
       slenderness(face)>limits.peak+EPS)continue;
    const roof=roofRange(h);
    if(roof&&w<=roof.right-PMC.margin+EPS)faces.push({id,face});
  }
  const towers=[];
  function extend(boxes){
    if(towers.length>=MAX_TOWERS)return;
    towers.push(boxes);
    const parent=boxes.at(-1);
    if(boxes.length>=4||!groups[parent.id][0].canSupport)return;
    const z=parent.top;
    for(const {id,face} of faces){
      if(towers.length>=MAX_TOWERS)break;
      const top=z+face.h;
      if(top>limits.top+EPS||face.l>parent.face.l+EPS||face.w>parent.face.w+EPS)continue;
      const remaining=groups[id].length-boxes.filter(b=>b.id===id).length;
      if(remaining<=0)continue;
      const roof=roofRange(top);
      if(!roof||face.w>roof.right-PMC.margin+EPS)continue;
      const slot={id,face,z,top,y:0,room:roof.right-PMC.margin-face.w,parent:boxes.length-1};
      extend([...boxes,slot]);
      if(remaining>=2&&2*face.l<=parent.face.l+EPS&&towers.length<MAX_TOWERS)
        towers.push([...boxes,slot,{...slot,y:face.l}]);
    }
  }
  for(const {id,face} of faces)
    extend([{id,face,z:0,top:face.h,y:0,room:roofRange(face.h).right-PMC.margin-face.w,parent:-1}]);
  stats.towers=towers.length;
  if(towers.length>=MAX_TOWERS){stats.limited=true;return [];}
  const {maxGross,tare}=basis.input;
  const patterns=new Map();
  const counts=new Uint8Array(groups.length);
  function record(a,b,dx,dy){
    counts.fill(0);
    let kg=0,top=0,room=Infinity;
    const ids=[];
    for(const tower of b?[a,b]:[a]){
      let above=0;
      for(let i=tower.length-1;i>=0;i--){
        const slot=tower[i],id=slot.id,p=groups[id][0];
        if(++counts[id]>groups[id].length)return;
        const limit=p.item.maxStackLoadKg;
        if(limit!=null&&i<tower.length-1&&tower[i+1].parent===i&&
            (!Number.isFinite(above)||above>limit+EPS))return;
        if(p.kg==null&&maxGross!=null)return;
        kg+=p.kg??0;
        above+=p.kg??Infinity;
        ids.push(id);
        top=Math.max(top,slot.top);
        room=Math.min(room,slot.room-(tower===b?dx:0));
      }
    }
    if(room < -EPS||maxGross!=null&&kg+(tare??0)>maxGross+EPS)return;
    const key=ids.sort((i,j)=>i-j).join(',');
    const previous=patterns.get(key);
    if(!previous||top<previous.top)
      patterns.set(key,{a,b,dx,dy,ids,top,room});
  }
  // Reject incompatible footprints before visiting their individual boxes.
  const spans=towers.map(t=>Math.min(...t.map(b=>b.room)));
  for(const a of towers){
    record(a,null,0,0);
    const {w,l}=a[0].face;
    for(let j=0;j<towers.length;j++){
      const b=towers[j];
      if(l+b[0].face.l<=PMC.usableLength+EPS)record(a,b,0,l);
      if(w<=spans[j]+EPS)record(a,b,w,0);
      if(patterns.size>MAX_PATTERNS){stats.limited=true;return [];}
    }
  }
  return [...patterns.values()];
}

// Fractional set packing. Start with one singleton per piece, then price each
// pattern by the number of singletons saved. Basis columns stay nonnegative
// through the ratio test. Fractional solutions NEVER become physical cargo.
function choose(counts,patterns,cap,stats){
  const m=counts.length,n=patterns.length;
  const basis=counts.map((_,i)=>patterns.findIndex(p=>p.ids.length===1&&p.ids[0]===i));
  if(basis.includes(-1))return null;
  const matrix=counts.map(()=>new Float64Array(n));
  const gain=new Float64Array(n),rhs=counts.slice();
  patterns.forEach(({ids},j)=>{
    gain[j]=ids.length-1;
    for(const i of ids)matrix[i][j]++;
  });
  const tol=1e-8;
  for(;stats.pivots<MAX_PIVOTS;stats.pivots++){
    let enter=-1,value=tol;
    for(let i=0;i<n;i++)if(gain[i]>value){enter=i;value=gain[i];}
    if(enter<0)break;
    let leave=-1,ratio=Infinity;
    for(let i=0;i<m;i++){
      const x=matrix[i][enter];
      if(x>tol&&rhs[i]/x<ratio){leave=i;ratio=rhs[i]/x;}
    }
    if(leave<0||ratio< -tol)return null;
    const pivot=matrix[leave],scale=pivot[enter];
    basis[leave]=enter;
    rhs[leave]=ratio;
    for(let i=0;i<n;i++)pivot[i]/=scale;
    for(let h=0;h<=m;h++){
      if(h===leave)continue;
      const row=h===m?gain:matrix[h],factor=row[enter];
      if(Math.abs(factor)<tol)continue;
      if(h<m)rhs[h]-=rhs[leave]*factor;
      for(let i=0;i<n;i++)row[i]-=pivot[i]*factor;
    }
  }
  if(stats.pivots===MAX_PIVOTS){stats.limited=true;return null;}
  const left=counts.slice(),chosen=[];
  for(let i=0;i<m;i++){
    if(!Number.isFinite(rhs[i])||rhs[i]< -tol||rhs[i]>cap+tol)return null;
    for(let k=1;k<=rhs[i]+tol;k++){
      const pattern=patterns[basis[i]];
      for(const id of pattern.ids)if(--left[id]<0)return null;
      chosen.push(pattern);
    }
  }
  // Round down and cover the residual demand with whole patterns, starting
  // with the least flexible family. Backtrack only within the shared cap.
  const lists=left.map(()=>[]);
  patterns.forEach(({ids},j)=>{
    for(const id of new Set(ids))lists[id].push(j);
  });
  for(const list of lists)list.sort((a,b)=>gain[b]-gain[a]||patterns[b].ids.length-patterns[a].ids.length);
  const order=left.map((_,i)=>i).sort((a,b)=>lists[a].length-lists[b].length);
  function finish(slots){
    const id=order.find(i=>left[i]>0);
    if(id==null)return true;
    if(slots<=0)return false;
    for(const j of lists[id]){
      if(++stats.probes>MAX_PROBES){stats.limited=true;return false;}
      const p=patterns[j];
      for(const i of p.ids)left[i]--;
      if(p.ids.every(i=>left[i]>=0)&&finish(slots-1)){chosen.push(p);return true;}
      for(const i of p.ids)left[i]++;
    }
    return false;
  }
  const start=Math.ceil(rhs.reduce((a,b)=>a+b,0)-tol);
  for(let target=start;target<=cap&&!stats.limited;target++)
    if(finish(target-chosen.length))return chosen;
  return null;
}

export function repeatedLayout(pieces,incumbent,basis,stats){
  const groups=families(pieces);
  Object.assign(stats,{groups:groups.length,towers:0,patterns:0,pivots:0,probes:0,limited:false});
  if(groups.length>MAX_GROUPS||!groups.some(g=>g.length>=2))return null;
  const patterns=enumerate(groups,incumbent.metrics,basis,stats);
  stats.patterns=patterns.length;
  if(!patterns.length)return null;
  const plan=choose(groups.map(g=>g.length),patterns,incumbent.metrics.pmcs-1,stats);
  if(!plan)return null;
  const placements=[],used=groups.map(()=>0);
  for(const [index,{a,b,dx,dy,room}] of plan.entries()){
    const w=Math.max(a[0].face.w,dx+(b?.[0].face.w??0));
    const l=Math.max(a[0].face.l,dy+(b?.[0].face.l??0));
    const x0=PMC.margin+Math.min(room,(PMC.usableWidth-w)/2);
    const y0=index*PMC.length+(PMC.length-l)/2;
    function append(tower,offsetX,offsetY){
      const ids=[],left=[];
      for(const {id,face,parent,y,z} of tower){
        const piece=groups[id][used[id]++];
        // Center a narrower upper tier within its own support, stopping at
        // the contour. The stack above may need the same inboard clearance.
        let local=x0+offsetX;
        if(parent>=0){
          const spare=tower[parent].face.w-face.w;
          const outer=Math.min(...tower.slice(ids.length).map(s=>s.room));
          local=left[parent]+Math.min(spare/2,Math.max(0,PMC.margin+outer-left[parent]));
        }
        left.push(local);
        const x=incumbent.result.config.mirrored?PMC.width-local-face.w:local;
        const point={...face,x,y:y0+y+offsetY,z};
        const supportIds=parent<0?[]:[ids[parent]];
        placements.push(placed({point,supportIds},{index},piece));
        ids.push(piece.item.instanceId);
      }
    }
    append(a,0,0);
    if(b)append(b,dx,dy);
  }
  return {placements,allocated:plan.length,unplaced:incumbent.result.unplaced};
}
