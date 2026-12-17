import {pieceAt} from './focus-label.mjs';

const format=new Intl.NumberFormat('tr-TR',{maximumFractionDigits:2,useGrouping:false});
// Labels belong to the input edges. Only their projected positions rotate.
export function measurements(item,row){
  const placed=[item.w,item.l,item.h];
  if(!row)return placed.map((n,i)=>'guy'[i]+format.format(n)+'cm');
  const original=[row.width,row.length,row.height].map(v=>Number(String(v).replace(',','.')));
  const faces={upright:[0,1,2],'side-width':[2,1,0],'side-length':[0,2,1]};
  const preferred=faces[item.orientationFace];
  for(const [a,b,c] of [preferred,...Object.values(faces)].filter(Array.isArray)){
    for(const order of [[a,b,c],[b,a,c]]){
      if(order.every((k,i)=>Math.abs(original[k]-placed[i])<.001)){
        return order.map(k=>'guy'[k]+format.format(original[k])+'cm');
      }
    }
  }
  return null;
}

export function edgeLabel(a,b,text) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  let angle=Math.atan2(dy,dx)*180/Math.PI;
  if(angle>=90)angle-=180;
  if(angle< -90)angle+=180;
  return {x:(a[0]+b[0])/2,y:(a[1]+b[1])/2,angle,text};
}

const intersects=(a,b)=>Math.abs(a.x-b.x)<a.rx+b.rx && Math.abs(a.y-b.y)<a.ry+b.ry;

// Use the placed X/Y/Z spans, including rotations. Check the actual projected
// edge rather than the physical box size, since zoom and foreshortening vary.
export function measureEdges(faces,project,view,selected,captions,scale,heightCut=Infinity,pieceMap) {
  const hit=pieceAt(faces);
  const occupied=captions.map(([x,y])=>({x,y:y-5,rx:39,ry:11}));
  const size=Math.max(13,14/scale);
  const items=new Set(faces.map(f=>f.item).filter(Boolean).reverse());
  const labels=[];
  for(const item of [selected,...items]){
    if(!item||!items.delete(item)||item.z+item.h>heightCut)continue;
    const spans=[item.w,item.l,item.h], base=[item.x,item.y,item.z];
    const source=pieceMap?.get(item.id)?.row;
    if(pieceMap&&!source)continue;
    const names=measurements(item,source);
    if(!names)continue;
    // Try the three edges meeting at the nearest top corner, then the
    // remaining outlines of the visible faces. Never label a hidden edge.
    const point=bits=>project(base.map((n,i)=>n+((view[i]>=0)!==Boolean(bits&(1<<i))?spans[i]:0)));
    const centre=project(base.map((n,i)=>n+spans[i]/2));
    const start=labels.length;
    for(let axis=0;axis<3;axis++){
      const text=names[axis],half=size*(text.length*.327+.18);
      for(const flip of [0,1,2,4]){
        if(flip===(1<<axis))continue;
        const a=point(flip),b=point(flip|(1<<axis));
        const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
        if(len<2*half+size*.68)continue;
        const label=edgeLabel(a,b,text);
        const {x,y}=label;
        const rx=(Math.abs(dx)*half+Math.abs(dy)*size*.64)/len;
        const ry=(Math.abs(dy)*half+Math.abs(dx)*size*.64)/len;
        const bounds={x,y,rx,ry};
        if(x<rx+3||x>897-rx||y<ry+3||y>507-ry||occupied.some(r=>intersects(bounds,r)))continue;
        const inward=Math.sign(dx*(centre[1]-y)-dy*(centre[0]-x))||1;
        let clear=true;
        for(let k=-half;k<=half;k+=3){
          const px=x+dx*k/len,py=y+dy*k/len;
          if(!hit(item,px-dy*inward*2/len,py+dx*inward*2/len)){
            clear=false;break;
          }
        }
        if(!clear)continue;
        occupied.push(bounds);
        labels.push({...label,size,id:item.id});
        break;
      }
    }
    // Do not leave a lone fragment on a tiny box. Two edges remain useful
    // for top and front views, with all three available on selection.
    if(labels.length-start===1){labels.pop();occupied.pop();}
  }
  return labels;
}
