export const EPS=0.00001;
export const validBox=p=>!!p&&['x','y','z','w','l','h'].every(k=>Number.isFinite(p[k]))&&[p.w,p.l,p.h].every(v=>v>0);
export function margins(p,d){
  return {leftMargin:p.x-d.edge,rightMargin:d.width-d.edge-p.x-p.w,frontMargin:p.y-d.edge,rearMargin:d.length-d.edge-p.y-p.l};
}
export function intersection(a,b){
  const overlaps=['x','y','z'].map((k,i)=>Math.min(a[k]+a[['w','l','h'][i]],b[k]+b[['w','l','h'][i]])-Math.max(a[k],b[k]));
  const touching=overlaps.filter(v=>Math.abs(v)<=EPS).length;
  return {type:overlaps.some(v=>v < -EPS)?'separation':['collision','face','edge','corner'][touching],overlaps};
}
export function union(rects){
  const xs=[...new Set(rects.flatMap(r=>[r.x1,r.x2]))].sort((a,b)=>a-b);
  let area=0;
  for(let i=1;i<xs.length;i++){
    const [left,right]=[xs[i-1],xs[i]];
    const spans=rects.filter(r=>r.x1<=left&&r.x2>=right).sort((a,b)=>a.y1-b.y1);
    let end=-Infinity;
    for(const r of spans){area+=(right-left)*Math.max(0,r.y2-Math.max(r.y1,end));end=Math.max(end,r.y2)}
  }
  return area;
}
export function support(p,lower,states,rows){
  const foot=p.w*p.l;
  const floor=Math.abs(p.z)<=EPS;
  if(floor||p.z<0)return {status:floor?'PASS':'FAIL',supportIds:[],supportArea:floor?foot:0,coverage:floor?1:0};
  const rects=[],supportIds=[];
  let prohibited=false,unknown=false;
  for(const q of lower){
    if(q.palletId!==p.palletId||q.z>=p.z||Math.abs(q.z+q.h-p.z)>EPS)continue;
    const r={x1:Math.max(q.x,p.x),x2:Math.min(q.x+q.w,p.x+p.w),y1:Math.max(q.y,p.y),y2:Math.min(q.y+q.l,p.y+p.l)};
    if(r.x2<=r.x1||r.y2<=r.y1)continue;
    rects.push(r);supportIds.push(q.id);
    const permission=rows.get(q.rowId)?.stackable;
    prohibited ||= permission===false||states.get(q)==='FAIL';
    unknown ||= permission!==true||states.get(q)!=='PASS';
  }
  const area=union(rects);
  // Only floating-point summation error is tolerated in area; a real uncovered strip fails.
  const full=area>0&&foot-area<=Number.EPSILON*Math.max(1,foot)*Math.max(8,4*rects.length);
  return {status:!full||prohibited?'FAIL':unknown?'UNKNOWN':'PASS',supportIds,supportArea:area,coverage:area/foot};
}
