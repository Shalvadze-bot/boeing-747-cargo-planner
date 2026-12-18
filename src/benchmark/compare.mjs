// Keep quality, repeatability and timing separate. A faster invalid or
// incomplete plan can never hide a quality regression.
export const fields=[
  ['placed','Yerleşen parça',1],['pmcs','Palet sayısı',-1],
  ['height','Ortalama yükseklik',-1,'cm'],['top','En yüksek palet',-1,'cm'],
  ['floor','Taban doluluğu',1,'%'],['raised','Üst kattaki parçalar',-1],
  ['layers','En fazla kat',-1],['inversions','Ağır parça üstte',-1],
  ['meanOffset','Ortalama merkez sapması',-1,'cm'],['worstOffset','En büyük merkez sapması',-1,'cm'],
  ['meanHeight','Ağırlık merkezi yüksekliği',-1,'cm']
];
export function compare(before,after,{timing=true}={}){
  if(!before||!after)return {state:'skip',reason:'Bu sürümde test yok.'};
  if(!before.input||before.input!==after.input||!before.profile||before.profile!==after.profile||
      before.requested!==after.requested)return {state:'skip',reason:'Girdi veya profil farklı.'};
  const changes={},loss=[],gain=[];
  for(const [key,label,sign] of fields){
    const x=before[key],y=after[key];
    if(x==null||y==null){
      if(x!=null)loss.push(label+' eksik');
      continue;
    }
    if(!Number.isFinite(x)||!Number.isFinite(y))return {state:'error',reason:'Ölçüm geçersiz.'};
    const d=y-x;
    changes[key]=Math.abs(d)>1e-6?d:0;
    if(changes[key])(d*sign>0?gain:loss).push(label);
  }
  if(before.placed===after.placed&&before.placedIds!==after.placedIds)loss.push('Parça kimlikleri farklı');
  const state=changes.placed<0?'loss':changes.placed>0?'review':loss.length?'review':
    gain.length?'gain':before.plan!==after.plan?'changed':'same';
  const slow=timing&&after.ms>before.ms*1.25&&after.ms-before.ms>50;
  return {state,changes,loss,gain,slow};
}
