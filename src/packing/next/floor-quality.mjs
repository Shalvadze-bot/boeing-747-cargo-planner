// These are horizontal floor-plane measurements, not usable 3D volume,
// load-bearing contact, restraint, or a statement of physical safety.
import {PMC} from '../../pmc-engine.mjs';
import {EPS} from './spatial.mjs';

const key = n => Math.round(n / EPS);
function deckQuality(boxes,index) {
  const x0=PMC.margin, y0=index*PMC.length+PMC.margin;
  const w=PMC.usableWidth, l=PMC.usableLength;
  const floor=boxes.filter(b=>b.z<=EPS).map(b=>(
    [Math.max(0,b.x-x0),Math.min(w,b.x+b.w-x0),Math.max(0,b.y-y0),Math.min(l,b.y+b.l-y0)]
  )).filter(([a,b,c,d])=>b-a>EPS&&d-c>EPS);
  // Called only for a validated layout: footprints have disjoint interiors.
  const occupied=floor.reduce((n,[a,b,c,d])=>n+(b-a)*(d-c),0);
  if(floor.length>96)return {occupied,largest:null};
  const xs=[...new Set([0,key(w),...floor.flatMap(([a,b])=>[key(a),key(b)])])].sort((a,b)=>a-b);
  const ys=[...new Set([0,key(l),...floor.flatMap(([, ,c,d])=>[key(c),key(d)])])].sort((a,b)=>a-b);
  const xi=new Map(xs.map((v,i)=>[v,i])),yi=new Map(ys.map((v,i)=>[v,i]));
  const mask=Array.from({length:ys.length-1},()=>new Uint8Array(xs.length-1));
  for(const [a,b,c,d] of floor) for(let j=yi.get(key(c));j<yi.get(key(d));j++)
    mask[j].fill(1,xi.get(key(a)),xi.get(key(b)));
  // Largest free rectangle. Coordinate-compressed columns use actual widths;
  // a monotonic stack finds the widest span for each running free height.
  const h=new Float64Array(xs.length-1);
  let largest=0;
  for(let j=0;j<mask.length;j++){
    const stack=[];
    for(let i=0;i<=h.length;i++){
      if(i<h.length)h[i]=mask[j][i]?0:h[i]+(ys[j+1]-ys[j]);
      const height=i<h.length?h[i]:0;
      let start=i;
      while(stack.length&&stack.at(-1)[1]>height){
        const [at,old]=stack.pop();
        largest=Math.max(largest,(xs[i]-xs[at])*old*EPS**2);
        start=at;
      }
      if(height>0&&(!stack.length||stack.at(-1)[1]<height))stack.push([start,height]);
    }
  }
  return {occupied,largest};
}

export function floorQuality(result) {
  if(result.config?.longCargo||result.config?.allowOverhang)return null;
  const groups=new Map();
  for(const b of result.placements){
    if(!groups.has(b.palletIndex))groups.set(b.palletIndex,[]);
    groups.get(b.palletIndex).push(b);
  }
  if(!groups.size)return null;
  const measures=[...groups].map(([i,boxes])=>deckQuality(boxes,i));
  const area=PMC.usableWidth*PMC.usableLength*measures.length;
  const occupied=measures.reduce((n,b)=>n+b.occupied,0);
  return {
    floorCoveragePct:100*Math.min(1,occupied/area),
    largestFreeFloorM2:measures.some(b=>b.largest===null)?null:
      Math.max(...measures.map(b=>b.largest))/10000,
  };
}
