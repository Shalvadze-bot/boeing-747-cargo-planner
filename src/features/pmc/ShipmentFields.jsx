import React,{useEffect,useRef,useState} from 'react';
import {calculationWorker} from '../../profiles/calculation-worker.mjs';

const number=n=>n==null?'—':n.toLocaleString('tr-TR',{maximumFractionDigits:3});
const limits=[['netKg','Net sınır (kg)'],['volumeM3','Hacim (m³)'],['grossKg','Brüt sınır (kg)'],
  ['tareKg','Dara / PMC (kg)'],['auxiliaryKg','Ek malzeme / PMC (kg)'],['epsKg','EPS / PMC (kg)']];

function Comparison({report}){
  if(report.error)return <p role="alert">{report.error}</p>;
  return <div role="status">
    <p>{report.complete?'Tüm yükler için seçenek bulundu.':report.plans.length?'Bekletme önerileri var. Hiçbir yük çıkarılmadı.':'Bu sınırlarla tam yerleşim bulunamadı.'}</p>
    {report.plans.map(p=><div className="shipment-option" key={p.id}>
      <strong>{p.id===report.goals.recommended?'Sistem önerisi':p.id}</strong>
      {' · '}{p.shipments.delivered.count} parça · {p.metrics.pmcs} PMC · {number(p.shipments.delivered.netKg)} kg net · {number(p.shipments.delivered.volumeM3)} m³
      {p.shipments.held.length>0&&<p>Bekletme önerisi · {p.shipments.held.join(', ')}</p>}
      {p.shipments.pallets.map(x=>{
        const a=p.flight?.assignments.find(y=>y.index===x.index);
        return <p key={x.index}>PMC {x.index+1} · {x.destinations.join(' / ')} · {x.awbs.join(', ')}
          {a&&' · '+a.position+' · '+a.rotation+'° · '+number(a.grossKg)+' kg brüt'}</p>;
      })}
      {p.flight?.legs?.length>1&&p.flight.legs.map(l=><p key={l.stage}>Etap {l.stage+1} · {number(l.total.grossKg)} kg brüt</p>)}
    </div>)}
    {!report.complete&&report.reasons.map(reason=><p key={reason.code}>{reason.text}</p>)}
    <p>Yalnızca simülasyon. Yerleşim ve uçak kayıtları değiştirilmedi.</p>
  </div>;
}

// This optional capacity study never passes a proposal to a save or transfer handler.
function FlightReview({rows,config}){
  const [report,setReport]=useState(null),[pending,setPending]=useState(false);
  const active=useRef(null);
  const dispose=()=>{if(active.current){clearTimeout(active.current.timer);active.current.worker.terminate();active.current=null;}};
  useEffect(()=>()=>dispose(),[]);
  function reset(){dispose();setReport(null);setPending(false);}
  function run(e){
    e.preventDefault();reset();
    const fields=new FormData(e.currentTarget);
    const file=fields.get('profile');
    const values=Object.fromEntries(limits.map(([k])=>[k,fields.get(k)===''?null:Number(fields.get(k))]));
    const options={allowMixedDestinations:config.allowMixedDestinations===true};
    const flight=Object.values(values).some(v=>v!==null);
    if(flight){
      const {netKg,volumeM3,grossKg,tareKg,auxiliaryKg,epsKg}=values;
      if(netKg==null||volumeM3==null||tareKg==null)
        return setReport({error:'Net sınır, hacim ve palet darasını girin.'});
      options.flight={limits:{netKg,volumeM3,grossKg},tareKg,auxiliaryKg:auxiliaryKg??0,epsKg:epsKg??0};
    }
    if(!flight&&!file?.size)return setReport({error:'Uçuş sınırlarını girin veya bir uçuş profili seçin.'});
    if(flight&&file?.size)return setReport({error:'Uçuş profili kullanırken elle girilen sınırları temizleyin.'});
    if(file?.size>1024*1024)return setReport({error:'Uçuş profili en fazla 1 MB olabilir.'});
    let worker;
    try{worker=calculationWorker('pmc',()=>new Worker(new URL('../../pmc-worker.mjs',import.meta.url),{type:'module'}));}
    catch{return setReport({error:'Hesaplama açılamadı.'});}
    setPending(true);
    const finish=data=>{if(active.current?.worker===worker){dispose();setPending(false);setReport(data);}};
    active.current={worker,timer:setTimeout(()=>finish({error:'Arama süresi doldu. Plan korunuyor.'}),60000)};
    worker.onmessage=({data})=>finish(data);
    worker.onerror=()=>finish({error:'Uçuş hesaplanamadı.'});
    const send=()=>worker.postMessage({reviewOnly:{rows,config,options}});
    if(!file?.size)return send();
    file.text().then(text=>{
      if(active.current?.worker!==worker)return;
      const data=JSON.parse(text);
      const profile=data.options??data;
      if(!profile.flight)throw Error();
      options.flight=profile.flight;
      options.stops=profile.stops;
      send();
    }).catch(()=>finish({error:'Uçuş profili okunamadı. Dosyadaki uçuş bilgilerini kontrol edin.'}));
  }
  return <details><summary>Uçuş kapasitesini karşılaştır</summary>
    <p>Bağımsız simülasyon. Açık uçağın mevcut yükleri otomatik alınmaz. Ek malzeme ve EPS boşsa 0 kg kabul edilir. Çoklu durak ve alt güverte için uygun profil gerekir.</p>
    <form onChange={reset} onSubmit={run}>
      <div className="shipment-limits">{limits.map(([key,label])=><label key={key}>{label}
        <input name={key} type="number" min={key==='netKg'||key==='grossKg'||key==='volumeM3'?0.001:0} step="any"/></label>)}</div>
      <label>Alternatif uçuş profili (JSON)<input name="profile" type="file" accept=".json,application/json"/></label>
      <button type="submit" className="outline amber" disabled={pending}>{pending?'Hesaplanıyor…':'Uçuşu karşılaştır'}</button>
      {pending&&<button type="button" onClick={reset}>İptal</button>}
    </form>
    {report&&<Comparison report={report}/>}
  </details>;
}

export function ShipmentFields({rows,config,updateConfig,overview,signature,specialMode}){
  const entered=rows.some(r=>r.awb||r.destination||r.awbPieces!=null);
  return <details className="shipment-fields">
    <summary>Gruplama ve uçuş seçenekleri</summary>
    <p>Gruplama için tüm satırlara AWB ve üç harfli varış kodunu girin. Aynı gönderinin satırlarında aynı AWB’yi kullanın.</p>
    <label className="pmc-checkbox"><input type="checkbox" checked={config.allowMixedDestinations===true}
      onChange={e=>updateConfig('allowMixedDestinations',e.target.checked)}/>Destinasyonlar karışabilir</label>
    {overview?.shipments?.pallets.map(x=><p key={x.index}>PMC {x.index+1} · {x.destinations.join(' / ')} · {x.awbs.join(', ')}</p>)}
    {entered&&!specialMode&&<FlightReview key={signature} {...{rows,config}}/>}
  </details>;
}
