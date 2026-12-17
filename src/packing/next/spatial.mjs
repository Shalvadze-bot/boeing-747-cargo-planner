// Centimetres everywhere in the local solver. The index is deliberately
// conservative. The narrow phase below is identical with or without it.
export const EPS=1e-6;
export const round=n=>Math.round(n*1e6)/1e6;
export const stable=(a,b)=>a<b?-1:a>b?1:0;
export const axes=[['x','w'],['y','l'],['z','h']];
export function boundsOK(b) {
  return !!b && axes.every(([a,d])=>Number.isFinite(b[a]) && Number.isFinite(b[d]) &&
    b[d]>EPS && Number.isFinite(b[a]+b[d]));
}
export const overlapsXY=(a,b)=>a.x<b.x+b.w-EPS && a.x+a.w>b.x+EPS &&
  a.y<b.y+b.l-EPS && a.y+a.l>b.y+EPS;
export const intersects=(a,b)=>overlapsXY(a,b) && a.z<b.z+b.h-EPS && a.z+a.h>b.z+EPS;

export class Grid3D {
  #buckets=new Map();
  #records=new Map();
  #step;
  constructor(cellCm=50) {
    if(!Number.isFinite(cellCm)||cellCm<1||cellCm>500)throw new RangeError('Grid step');
    this.#step=cellCm;
  }
  #limits(box,pad=0) {
    if(!boundsOK(box))throw new RangeError('Grid bounds');
    const ranges=axes.map(([a,d])=>[Math.floor((box[a]-pad)/this.#step),Math.floor((box[a]+box[d]+pad)/this.#step)]);
    if(!ranges.flat().every(Number.isSafeInteger)||ranges.reduce((n,[lo,hi])=>n*(hi-lo+1),1)>100000)
      throw new RangeError('Grid capacity');
    return ranges;
  }
  #scan([[x0,x1],[y0,y1],[z0,z1]],visit) {
    for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++)visit(x+':'+y+':'+z);
  }
  insert(box) {
    if(typeof box?.id!=='string'||!box.id||this.#records.has(box.id))throw new Error('Duplicate or invalid grid ID');
    this.#store(box,this.#limits(box));
  }
  #store(box,ranges) {
    const copy=Object.freeze({...box});
    this.#records.set(box.id,{copy,ranges});
    this.#scan(ranges,key=>{
      if(!this.#buckets.has(key))this.#buckets.set(key,new Set());
      this.#buckets.get(key).add(copy);
    });
  }
  remove(id) {
    const item=this.#records.get(id);
    if(!item)return false;
    this.#scan(item.ranges,key=>{
      const bucket=this.#buckets.get(key);
      bucket.delete(item.copy);
      if(!bucket.size)this.#buckets.delete(key);
    });
    return this.#records.delete(id);
  }
  update(box) {
    if(!this.#records.has(box?.id))return false;
    const ranges=this.#limits(box); // fail before discarding the old position
    this.remove(box.id);
    this.#store(box,ranges);
    return true;
  }
  query(box) {
    const matches=new Set();
    this.#scan(this.#limits(box,EPS),key=>{
      const bucket=this.#buckets.get(key);
      if(bucket)for(const b of bucket)matches.add(b);
    });
    return [...matches];
  }
}

// Exact union of clipped projections. Also returns the uncovered rectangular
// strips for EPS cutting. Intersecting inputs cannot create extra bearing area.
export function cover(rect,boxes,{gaps=false}={}) {
  const x0=rect.x,x1=x0+rect.w,y0=rect.y,y1=y0+rect.l;
  const spans=boxes.filter(b=>overlapsXY(rect,b)).map(b=>({id:b.id,
    x0:Math.max(x0,b.x),x1:Math.min(x1,b.x+b.w),y0:Math.max(y0,b.y),y1:Math.min(y1,b.y+b.l)}));
  const xs=[...new Set([x0,x1,...spans.flatMap(s=>[s.x0,s.x1])])].sort((a,b)=>a-b);
  let area=0,full=true;
  const missing=[];
  for(let i=1;i<xs.length;i++) {
    const x=xs[i-1],w=xs[i]-x;
    if(w<=EPS)continue;
    const intervals=spans.filter(s=>s.x0<=x+EPS&&s.x1>=xs[i]-EPS).sort((a,b)=>a.y0-b.y0);
    let end=y0;
    function gap(hi) {
      if(hi<=end+EPS)return;
      full=false;
      if(gaps) {
        const prev=missing.findLast(s=>Math.abs(s.x+s.w-x)<=EPS && Math.abs(s.y-end)<=EPS && Math.abs(s.y+s.l-hi)<=EPS);
        if(prev)prev.w+=w;
        else missing.push({x,y:end,w,l:hi-end});
      }
    }
    for(const s of intervals) {
      gap(s.y0);
      area+=Math.max(0,s.y1-Math.max(end,s.y0))*w;
      end=Math.max(end,s.y1);
    }
    gap(y1);
  }
  return {area,full,spans,missing};
}
