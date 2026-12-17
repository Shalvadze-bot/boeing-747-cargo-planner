import {PMC} from '../../pmc-engine.mjs';
import {EPS} from './spatial.mjs';
import {roofRange} from './mep.mjs';

// Count repeats in one free rectangle only. Other maximal rectangles may
// overlap it. This is a preference, never evidence of support or a valid fit.
export function layerKey(option,space,deck,piece,mirrored,pass){
  const {point:b,inversion,contact,supportIds}=option;
  const layer=1+Math.max(0,...supportIds.map(id=>deck.links.get(id).layer));
  if(layer>pass.depth)return null;
  const range=roofRange(b.z+b.h,mirrored);
  const width=Math.min(space.x1,range.right)-Math.max(space.x0,range.left);
  const length=space.y1-space.y0;
  const across=Math.floor((width+EPS)/b.w);
  const count=across*Math.floor((length+EPS)/b.l);
  const x=mirrored?PMC.width-b.x-b.w:b.x;
  const base=[layer,inversion];
  const previous=deck.boxes.find(a=>a.rowId===piece.item.id&&deck.links.get(a.id).layer===layer);
  const match=previous&&previous.w===b.w&&previous.l===b.l&&previous.h===b.h;
  if(layer===1){
    if(pass.uniform&&previous&&!match)return null;
    const h=pass.heights.get(piece);
    // Keep non-bearing loads at the edges to preserve continuous surfaces
    // inside. Test both a wide base and an intermediate permitted face.
    if(!piece.canSupport)return [...base,Math.abs(b.h-h),b.w,b.y,deck.boxes.length%2?-x:x];
    return [...base,Math.abs(b.h-h),-count,-across,-b.w,-b.y,x,-contact];
  }
  const repeat=[-Number(!!match),-count];
  return [...base,...(pass.dense?[...repeat,b.z+b.h]:[b.z+b.h,...repeat]),-b.w,-b.y,x,-contact];
}

// A pass cannot use a box it just placed to start another layer. Try every
// deferred piece before increasing support depth. Heights can vary within
// a layer, including on pallets with a curved roof.
export function layeredLayout(build,kernel,pieces,start,maxLayer,ground=[]){
  let fixed=ground;
  const pinned=new Set(fixed.map(b=>b.id));
  let remaining=pieces.filter(p=>!pinned.has(p.item.instanceId));
  const heights=new Map(remaining.map(p=>{
    const h=[...new Set(p.faces.map(f=>f.h))].sort((a,b)=>a-b);
    return [p,h[start.mid?Math.floor((h.length-1)/2):0]];
  }));
  for(let depth=ground.length?2:1;depth<=maxLayer&&remaining.length;depth++){
    const attempt=(base,pending,uniform)=>{
      const opts={...kernel.opts,stack:depth>1,layerPass:{depth,heights,dense:start.dense,uniform}};
      return build({...kernel,opts,fixed:base,pieces:pending,policy:'foundation-v67-level'});
    };
    let raw=attempt(fixed,remaining,depth===1);
    // Fill gaps with any other permitted face before opening the next layer.
    if(depth===1&&raw?.unplaced.length)
      raw=attempt(raw.placements,raw.unplaced.map(b=>kernel.byIdMap.get(b.id)),false);
    if(!raw||raw.placements.length===fixed.length)return null;
    if(!raw.unplaced.length||depth===maxLayer)return raw;
    fixed=raw.placements;
    remaining=raw.unplaced.map(b=>kernel.byIdMap.get(b.id));
  }
  return null;
}
