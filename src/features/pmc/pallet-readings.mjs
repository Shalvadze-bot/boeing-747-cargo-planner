// Display only. The renderer and solver keep their continuous longitudinal axis.
export function palletBounds(piece,pitch){
  const {x,z,w,l,h}=piece;
  const y=Number.isFinite(piece.localY)?piece.localY:piece.y-(piece.palletIndex??0)*pitch;
  return {start:[x,y,z],end:[x+w,y+l,z+h]};
}

const number=new Intl.NumberFormat('tr-TR',{maximumFractionDigits:2});
export function coordinateText(values){
  return values.map((v,i)=>'XYZ'[i]+' '+number.format(Math.abs(v)<.005?0:v)).join(' · ');
}

export function poseText(p,row){
  if(!row)return '';
  const [w,l,h]=[row.width,row.length,row.height].map(v=>Number(String(v).replace(',','.')));
  const variants=[
    ['upright',w,l,h,'Dik'],
    ['side-width',h,l,w,'Yan yatırıldı · Genişlik dikey'],
    ['side-length',w,h,l,'Yan yatırıldı · Uzunluk dikey']
  ];
  const same=(a,b)=>Math.abs(a-b)<.001;
  const matches=[];
  for(const [face,x,y,z,name] of variants){
    if(!same(p.h,z)||(p.orientationFace&&p.orientationFace!==face))continue;
    if(same(p.w,x)&&same(p.l,y))matches.push(name);
    else if(same(p.w,y)&&same(p.l,x))matches.push(name+' · Tabanda 90°');
  }
  return matches.length===1?matches[0]:'Yön belirlenemedi';
}
