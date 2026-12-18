import React from 'react';
import {stackLimits} from '../../packing/next/stack-limits.mjs';
import {mechanics} from '../../packing/next/mechanics.mjs';

const inputs=[
  ['maxLayers','En fazla kat'],
  ['maxFloorKgM2','Taban yükü (kg/m²)'],
  ['maxContactKgM2','Temas yükü (kg/m²)']
];
const number=n=>n==null?'Bilinmiyor':n.toLocaleString('tr-TR',{maximumFractionDigits:2});
function peak(items){
  if(!items.length)return 'Yok';
  if(items.some(x=>x.estimatedKgM2==null))return 'Bilinmiyor';
  return number(Math.max(...items.map(x=>x.estimatedKgM2)))+' kg/m²';
}

function Report({result,rows,selectedPallet,selectedItemId,limits}){
  const report=React.useMemo(()=>{
    try{return mechanics(result,{rows,...limits});}
    catch{return null;}
  },[result,rows,limits]);
  if(!report)return <p role="alert">İstif kontrol edilemedi. Yeniden hesaplayın.</p>;
  const ids=new Set(result.placements.filter(b=>selectedPallet==null||b.palletIndex===selectedPallet).map(b=>b.id));
  const items=report.pieces.filter(p=>ids.has(p.id));
  const selected=items.find(p=>p.id===selectedItemId);
  const unknown=items.filter(p=>p.capacity==='UNKNOWN').length;
  return <>
    {report.violations.length>0&&<p role="alert">İstif sınırı veya destek koşulu sağlanmadı.</p>}
    {items.length>0&&<section aria-label="İstif özeti">
      <strong>{selectedPallet==null?'Tüm paletler':'PMC '+String(selectedPallet+1).padStart(2,'0')}</strong>
      <dl>
        <dt>Kat sayısı</dt><dd>{Math.max(...items.map(p=>p.layer))}</dd>
        <dt>En yüksek taban yükü</dt><dd>{peak(items.filter(p=>p.layer===1))}</dd>
        <dt>En yüksek temas yükü</dt><dd>{peak(items.filter(p=>p.layer>1))}</dd>
      </dl>
      {!!unknown&&<p>{unknown} parçanın üst yükü doğrulanamadı. Ağırlık veya kapasite eksik.</p>}
      {selected&&<><strong>{selected.id} · {selected.layer}. kat</strong>
        <p>Üstündeki yük {selected.conservativeAboveKg==null?'bilinmiyor':number(selected.conservativeAboveKg)+' kg'} · Sınır {selected.limitKg==null?'girilmedi':number(selected.limitKg)+' kg'}</p></>}
    </section>}
  </>;
}

export default function StackSettings({config,setConfig,rows,result,stale,busy,selectedPallet,selectedItemId}){
  const data=config.mechanicalLimits??{};
  const {limits,error}=React.useMemo(()=>{
    try{return {limits:stackLimits(config)};}
    catch(e){return {error:e.message};}
  },[config]);
  function change(key,value){
    setConfig(previous=>{
      const next={...previous,mechanicalLimits:{...previous.mechanicalLimits,[key]:value}};
      if(!value)delete next.mechanicalLimits[key];
      if(!Object.keys(next.mechanicalLimits).length)delete next.mechanicalLimits;
      return next;
    });
  }
  return <details className="stack-settings">
    <summary>Mekanik istif{error?' · Kontrol edin':limits?' · '+Object.keys(limits).length+' sınır':''}</summary>
    <p>Standart PMC için isteğe bağlı sınırlar. Taban ilk kattır. Boş bırakılan sınırlar denetlenmez.</p>
    {inputs.map(([key,label])=><label key={key}>{label}
      <input type="text" inputMode={key==='maxLayers'?'numeric':'decimal'} aria-label={label}
        placeholder="Boş" value={data[key]??''} onChange={e=>change(key,e.target.value)}/>
    </label>)}
    {error?<p role="alert">{error}</p>:stale?<p>Güncellemek için paletlere yerleştirin.</p>:
      !busy&&result?.placements?.length>0&&<Report {...{result,rows,selectedPallet,selectedItemId,limits}}/>}
    {limits?.maxFloorKgM2!=null&&rows.some(r=>!(Number(r.weight)>0))&&
      <p role="alert">Taban sınırı etkin. Ağırlığı eksik parçalar yerleştirilemez.</p>}
    <p>Taban yükü palete, temas yükü alttaki parçaya aktarılır. Değerler temas alanı ortalamasıdır. Birden fazla destekte yük alana göre paylaştırılır. Taşıma kapasitesini satır izinlerinden girin.</p>
    <p>Simülasyon, ambalaj dayanımını ve sabitlemeyi doğrulamaz.</p>
  </details>;
}
