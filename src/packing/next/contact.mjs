const EPS=1e-6;

const aligned=(a,b)=>Math.abs(a-b)<=EPS;

function coveredLength(segments) {
  let end=-Infinity, length=0;
  for (const [start,stop] of segments.sort((a,b)=>a[0]-b[0])) {
    if (stop-start<=EPS) continue;
    length+=Math.max(0,stop-Math.max(end,start));
    end=Math.max(end,stop);
  }
  return length;
}

/** Projected side contact, in centimetres. Count an interval on each edge
 * only once. The usable perimeter is a mathematical packing boundary. */
export function footprintContact(box, neighbours, boundary, boundaryWeight=0.25) {
  const x1=box.x+box.w, y1=box.y+box.l;
  const edges=[[],[],[],[]];
  for (const other of neighbours) {
    if (Math.min(box.z+box.h,other.z+other.h)-Math.max(box.z,other.z)<=EPS) continue;
    const y=[Math.max(box.y,other.y),Math.min(y1,other.y+other.l)];
    const x=[Math.max(box.x,other.x),Math.min(x1,other.x+other.w)];
    if (aligned(box.x,other.x+other.w)) edges[0].push(y);
    if (aligned(x1,other.x)) edges[1].push(y);
    if (aligned(box.y,other.y+other.l)) edges[2].push(x);
    if (aligned(y1,other.y)) edges[3].push(x);
  }
  const lengths=edges.map(coveredLength);
  const packageCm=lengths.reduce((sum,length)=>sum+length,0);
  const footprintCm=(aligned(box.x,boundary.x0)?box.l:0)+(aligned(x1,boundary.x1)?box.l:0)+
    (aligned(box.y,boundary.y0)?box.w:0)+(aligned(y1,boundary.y1)?box.w:0);
  const normalized=Math.min(1,(packageCm+boundaryWeight*footprintCm)/(2*(box.w+box.l)));
  return {packageCm,footprintCm,physicalRestraintCm:null,normalized};
}

export function planContact(groups, boundary) {
  let packageCm=0, footprintCm=0;
  for (const boxes of groups) for (let i=0;i<boxes.length;i++) {
    const contact=footprintContact(boxes[i],boxes.slice(0,i),boundary);
    packageCm+=contact.packageCm;
    footprintCm+=contact.footprintCm;
  }
  return {packageCm,footprintCm,physicalRestraintCm:null};
}

// P07. Physical box faces are not equivalent to touching the mathematical
// footprint. In 3D score only the union in the shared height interval.
import {cover} from './spatial.mjs';
export function faceContact(box,near,boundary) {
  const {x,y,z,w,l,h}=box;
  const edges=[[],[],[],[]];
  for(const b of near) {
    if(aligned(x,b.x+b.w))edges[0].push({x:b.y,y:b.z,w:b.l,l:b.h});
    if(aligned(x+w,b.x))edges[1].push({x:b.y,y:b.z,w:b.l,l:b.h});
    if(aligned(y,b.y+b.l))edges[2].push({x:b.x,y:b.z,w:b.w,l:b.h});
    if(aligned(y+l,b.y))edges[3].push({x:b.x,y:b.z,w:b.w,l:b.h});
  }
  const sideCm2=edges.reduce((sum,list,i)=>sum+(list.length?
    cover({x:i<2?y:x,y:z,w:i<2?l:w,l:h},list).area:0),0);
  const {footprintCm}=footprintContact(box,[],boundary);
  const normalized=Math.min(1,(sideCm2+.25*footprintCm*h)/(2*(w+l)*h));
  return {sideCm2,footprintCm,normalized,physicalRestraintCm2:null};
}
