import { NUMERICAL_EPS_MM as EPS } from '../geometry/pmc-geometry.mjs';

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

/** Single-layer side contact, in millimetres. Count an interval on each edge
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
  const packageMm=lengths.reduce((sum,length)=>sum+length,0);
  const footprintMm=(aligned(box.x,boundary.x0)?box.l:0)+(aligned(x1,boundary.x1)?box.l:0)+
    (aligned(box.y,boundary.y0)?box.w:0)+(aligned(y1,boundary.y1)?box.w:0);
  const normalized=Math.min(1,(packageMm+boundaryWeight*footprintMm)/(2*(box.w+box.l)));
  return {packageMm,footprintMm,physicalRestraintMm:null,normalized};
}

export function planContact(groups, boundary) {
  let packageMm=0, footprintMm=0;
  for (const boxes of groups) for (let i=0;i<boxes.length;i++) {
    const contact=footprintContact(boxes[i],boxes.slice(0,i),boundary);
    packageMm+=contact.packageMm;
    footprintMm+=contact.footprintMm;
  }
  return {packageMm,footprintMm,physicalRestraintMm:null};
}
