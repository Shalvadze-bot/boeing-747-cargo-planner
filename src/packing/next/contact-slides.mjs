import {contourHeight,supportCoverage} from '../../pmc-engine.mjs';
import {moments,travel} from '../p04/stability.mjs';
import {EPS,round,stable} from './spatial.mjs';

// Project actual shared faces. Only contacts across the moving boundary
// change: all descendants translate together and retain their internal poses.
function contact(moving,rest){
  let floor=0,total=0;
  for(const a of moving)for(const b of rest){
    const z=Math.min(a.z+a.h,b.z+b.h)-Math.max(a.z,b.z);
    if(z<=EPS)continue;
    const x=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
    const y=Math.min(a.y+a.l,b.y+b.l)-Math.max(a.y,b.y);
    const edge=Math.abs(x)<=EPS&&y>EPS?y:Math.abs(y)<=EPS&&x>EPS?x:0;
    total+=edge*z;
    if(a.z<=EPS&&b.z<=EPS)floor+=edge;
  }
  return {floor,total};
}

// Each root can move with its entire load. Do not pull one support out
// from under a bridge or change which boxes bear another box's weight.
function branches(items){
  const sorted=[...items].sort((a,b)=>a.z-b.z||stable(a.id,b.id));
  const out=[];
  for(const root of sorted){
    if(root.supportIds.length>1)continue;
    const ids=new Set([root.id]);
    let bridge=false;
    for(const next of sorted){
      if(!next.supportIds.some(id=>ids.has(id)))continue;
      if(!next.supportIds.every(id=>ids.has(id))){bridge=true;break;}
      ids.add(next.id);
    }
    if(!bridge&&ids.size<items.length)out.push({root:root.id,ids});
  }
  return out;
}

export function slideForContact(items,index,mirrored,basis,priority='balance'){
  if(items.length<2)return null;
  const initial=moments(items,index,basis);
  const both=items.every(b=>b.z+b.h<=Math.min(contourHeight(b.x,true),contourHeight(b.x+b.w,false))+EPS);
  const groups=branches(items);
  let boxes=items;
  // Limit work on very large manifests. The complete proposal goes through
  // the regular independent geometry, support, balance and mechanics checks.
  const limit=Math.min(12,Math.max(2,Math.floor(600/items.length)));
  for(let step=0;step<limit;step++){
    let best=null;
    const byId=new Map(boxes.map(b=>[b.id,b]));
    for(const {root,ids} of groups){
      const base=byId.get(root),parent=byId.get(base.supportIds[0]);
      if(base.z>EPS&&!parent)continue;
      const moving=boxes.filter(b=>ids.has(b.id)),rest=boxes.filter(b=>!ids.has(b.id));
      const old=contact(moving,rest);
      for(const [axis,size] of [['x','w'],['y','l']]){
        let {lo,hi}=travel(moving,rest,axis,index,mirrored,both);
        if(parent){
          lo=Math.max(lo,parent[axis]-base[axis]);
          hi=Math.min(hi,parent[axis]+parent[size]-base[axis]-base[size]);
        }
        if(lo>EPS||hi< -EPS||lo>hi)continue;
        for(const delta of [lo,hi]){
          if(Math.abs(delta)<=EPS)continue;
          const shifted=moving.map(b=>({...b,[axis]:round(b[axis]+delta)}));
          const next=contact(shifted,rest);
          const gain=next.total-old.total;
          if(gain<=EPS||next.floor+EPS<old.floor||best&&gain<=best.gain+EPS)continue;
          if(parent){
            const coverage=supportCoverage(shifted.find(b=>b.id===root),rest);
            if(!coverage.fullySupported||coverage.supportIds.length!==1||coverage.supportIds[0]!==parent.id)continue;
          }
          const replacement=new Map(shifted.map(b=>[b.id,b]));
          const trial=boxes.map(b=>replacement.get(b.id)??b);
          if(initial){
            const estimate=moments(trial,index,basis);
            if(priority!=='compact'&&estimate.offset>initial.offset+EPS)continue;
            // Only the preference may change. Never trade a declared limit for contact.
            if(basis.hasCgLimit){
              const {minX,maxX,minY,maxY,maxZ}=basis.input;
              const {x,y,z}=estimate.center;
              if(!basis.hasTare||x<(minX??-Infinity)-EPS||x>(maxX??Infinity)+EPS||
                  y<(minY??-Infinity)-EPS||y>(maxY??Infinity)+EPS||z>(maxZ??Infinity)+EPS)continue;
            }
          }else if(basis.hasCgLimit)continue;
          best={gain,trial};
        }
      }
    }
    if(!best)break;
    boxes=best.trial;
  }
  return boxes===items?null:boxes;
}
