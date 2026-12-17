// Screen-space mask for the 900 x 510 SVG. Paint in the same order as the
// renderer so a hidden crate never lends its label to a box in front of it.
const step=2, cols=900/step, rows=510/step;
const clamp=(n,limit)=>Math.max(0,Math.min(limit,Math.ceil(n/step-.5)));

function paint(mask,points,value) {
  const ys=points.map(p=>p[1]);
  const last=clamp(Math.max(...ys),rows);
  for(let row=clamp(Math.min(...ys),rows);row<last;row++){
    const y=step*(row+.5);
    let left=Infinity,right=-Infinity;
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length];
      if((a[1]>y)===(b[1]>y))continue;
      const x=a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]);
      left=Math.min(left,x);
      right=Math.max(right,x);
    }
    if(right>left)mask.fill(value,row*cols+clamp(left,cols),row*cols+clamp(right,cols));
  }
}

export function focusLabel(faces,item,protectedPoints=[]) {
  const mask=new Uint8Array(rows*cols);
  let left=900,right=0;
  for(const face of faces){
    if(face.item)for(const [x] of face.points){
      left=Math.min(left,x);
      right=Math.max(right,x);
    }
    paint(mask,face.points,face.item===item?1:0);
  }
  for(const [x,y] of protectedPoints){
    paint(mask,[[x-42,y-19],[x+42,y-19],[x+42,y+10],[x-42,y+10]],0);
  }
  // Prefer a broad, central visible strip, never the hidden geometrical centre.
  const first=mask.indexOf(1);
  if(first<0)return null;
  const last=mask.lastIndexOf(1);
  const mid=(Math.floor(first/cols)+Math.floor(last/cols))/2;
  let best=-Infinity,x1,x2,y;
  for(let r=Math.floor(first/cols);r<=Math.floor(last/cols);r++){
    for(let i=r*cols;i<(r+1)*cols;){
      if(!mask[i]){i++;continue;}
      const start=i;
      while(i<(r+1)*cols&&mask[i])i++;
      const score=i-start-.65*Math.abs(r-mid);
      if(score>best){
        best=score;
        x1=step*(start-r*cols);
        x2=step*(i-r*cols);
        y=step*(r+.5);
      }
    }
  }
  const width=Math.min(180,Math.max(82,34+String(item.id).length*8));
  const room=width+42;
  let toRight=(x1+x2)/2>=450;
  if(right>900-room&&left>=room)toRight=false;
  if(left<room&&right<=900-room)toRight=true;
  const inset=Math.min(22,(x2-x1)*.16);
  const x=toRight?x2-inset:x1+inset;
  const cardX=toRight?Math.min(888-width,right+42):Math.max(12,left-42-width);
  const cardY=Math.max(78,Math.min(452,y));
  const end=toRight?cardX:cardX+width;
  return {x,y,cardX,cardY,width,path:`M${x} ${y} L${(x+end)/2} ${y} L${end} ${cardY}`};
}

// One shared visibility pass for every measured piece, in SVG paint order.
export function pieceAt(faces) {
  const ids=new Map(), mask=new Uint16Array(rows*cols);
  for(const {points,item} of faces){
    if(item&&!ids.has(item))ids.set(item,ids.size+1);
    paint(mask,points,ids.get(item)||0);
  }
  return (item,x,y)=>x>=0&&x<900&&y>=0&&y<510&&
    mask[Math.floor(y/step)*cols+Math.floor(x/step)]===ids.get(item);
}
