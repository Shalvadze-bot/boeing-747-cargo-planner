import React,{useEffect,useRef,useState} from 'react';
import {authFetch} from '../device-session.mjs';
import {currentProfileSession} from '../profiles/profile-session.mjs';
import {compare,fields} from './compare.mjs';
import {checkSuite} from './checks.mjs';
import {samples} from './scenarios.mjs';
import './benchmarks.css';

const labels={same:'Aynı',gain:'İyileşti',changed:'Plan değişti',review:'İncele',loss:'Gerileme',skip:'Karşılaştırılamaz',error:'Hata'};
const fmt=(n,digits=2)=>n==null?'—':n.toLocaleString('tr-TR',{maximumFractionDigits:digits});
const value=(n,unit)=>n==null?'—':unit==='%'?'%'+fmt(n):fmt(n)+(unit?' '+unit:'');
const status=state=><span className={'bm-state bm-'+state}>{labels[state]}</span>;

function Device({report}){
  const active=useRef(null);
  const [progress,setProgress]=useState(null),[results,setResults]=useState(null),[error,setError]=useState('');
  function stop(){
    const current=active.current;
    if(current){clearTimeout(current.timer);current.worker.terminate();active.current=null;}
  }
  useEffect(()=>stop,[]);
  function cancel(){stop();setProgress(null);setError('Test durduruldu.');}
  function run(){
    if(active.current)return;
    setResults(null);setError('');setProgress({label:'Motor hazırlanıyor',done:0,total:1});
    function fail(){stop();setProgress(null);setError('Test tamamlanamadı. Sayfayı yenileyip yeniden deneyin.');}
    try{
      const worker=new Worker(new URL('./runner.worker.mjs',import.meta.url),{type:'module'});
      active.current={worker,timer:setTimeout(fail,120000)};
      worker.onmessage=({data})=>{
        if(active.current?.worker!==worker)return;
        if(data.progress){setProgress(data.progress);return;}
        if(!data.results){fail();return;}
        setResults(checkSuite(report,data.results,report.version));setProgress(null);stop();
      };
      worker.onerror=worker.onmessageerror=()=>{if(active.current?.worker===worker)fail();};
      worker.postMessage({profile:currentProfileSession()});
    }catch{fail();}
  }
  const count=Object.keys(samples).length;
  return <section className="bm-device">
    <div className="bench-head"><h3>Cihaz testi</h3>
      <button type="button" className={progress?'bench-launch':'primary'} onClick={progress?cancel:run}>
        {progress?'Durdur':'Testi başlat'}</button></div>
    <p>{count} örnek senaryo cihazınızda çalışır. Sonuçlar V{report.version} referansıyla karşılaştırılır. Kayıtlı yükleriniz kullanılmaz.</p>
    {progress&&<div role="status">{progress.label} · {progress.done}/{progress.total}
      <progress max={progress.total} value={progress.done}/></div>}
    {error&&<p role="status">{error}</p>}
    {results&&<>
      <h3 role="status">{results.filter(x=>x.state==='same').length} / {count} sonuç referansla aynı</h3>
      <table><thead><tr><th>Senaryo</th><th>PMC</th><th>Medyan</th><th>Sonuç</th></tr></thead>
      <tbody>{results.map(r=><tr key={r.key}><th>{r.label}</th><td>{fmt(r.pmcs)}</td>
        <td>{value(r.ms,'ms')}</td><td>{status(r.state)}</td></tr>)}</tbody></table>
      <p>Cihaz süresi, sürüm ölçümlerinden ayrı tutulur. Her senaryoda bir ısınma turundan sonra üç tekrar yapılır.</p>
    </>}
  </section>;
}

function Summary({scenario,from,to}){
  const {results}=scenario;
  const a=results[from],b=results[to],c=compare(a,b);
  if(!c.changes)return <p role="status">{c.reason} Karşılaştırmak için başka bir sürüm seçin.</p>;
  const duration=b.ms-a.ms;
  return <>
    <div className="bm-title"><h3>{scenario.label}</h3>{status(c.state)}</div>
    <small>Sürümlere göre palet sayısı</small><div className="bm-chart" aria-label="Sürümlere göre palet sayısı">
      {Object.entries(results).map(([v,r])=><div key={v} className={+v===to?'current':+v===from?'ref':''}>
        <strong>{r.pmcs}</strong><i style={{height:Math.max(2,52*r.pmcs/Math.max(1,...Object.values(results).map(x=>x.pmcs)))+'px'}}/>
        <span>V{v}</span></div>)}
    </div>
    <p>{b.placed} / {b.requested} parça yerleşti. {b.unknown>0?'Yerleşen parçaların '+b.unknown+' tanesinin ağırlığı eksik. Denge bilinmiyor.':''}</p>
    {c.loss.length>0&&<p className="bm-alert">Kontrol edilecek ölçütler · {c.loss.join(', ')}</p>}
    <table aria-label="Sürüm ölçümleri"><thead><tr><th>Ölçüt</th><th>V{from}</th><th>V{to}</th><th>Fark</th></tr></thead>
      <tbody>{fields.map(([key,label,sign,unit])=>{
        const d=c.changes[key],delta=d==null?'—':d===0?'0':(d>0?'+':'')+fmt(d,4)+(unit==='%'?' puan':'');
        return <tr key={key}><th>{label}</th><td>{value(a[key],unit)}</td><td>{value(b[key],unit)}</td>
          <td className={d?d*sign>0?'bm-gain':'bm-review':''}>{delta}</td></tr>;
      })}
      <tr><th>Medyan süre</th><td>{value(a.ms,'ms')}</td><td>{value(b.ms,'ms')}</td>
        <td>{duration>0?'+':''}{fmt(duration)}</td></tr>
      </tbody></table>
    {c.slow&&<p className="bm-alert">Süre artışı %25 ve 50 ms eşiklerini aştı. Yeniden ölçün.</p>}
    <p>Yerleşim {a.plan===b.plan?'aynı':'değişti'}. Geometri ve destek kontrolleri geçti. Bilinmeyen değerler çizgiyle gösterilir.</p>
  </>;
}

function History({report}){
  const versions=[...Object.keys(report.source).map(Number),report.version];
  const [from,setFrom]=useState(versions.at(-2)),[to,setTo]=useState(report.version);
  const [key,setKey]=useState(Object.keys(report.cases)[0]);
  const all=Object.entries(report.cases);
  const version=(title,num,set,other)=><label>{title}
    <select value={num} onChange={e=>set(Number(e.target.value))}>
      {versions.map(v=><option key={v} value={v} disabled={v===other}>V{v}</option>)}
    </select></label>;
  return <>
    <div className="bm-controls">
      {version('Referans',from,setFrom,to)}
      {version('Karşılaştır',to,setTo,from)}
      <label>Yük senaryosu<select value={key} onChange={e=>setKey(e.target.value)}>
        {all.map(([name,c])=><option key={name} value={name}>{c.label} · {c.results[report.version].requested} parça</option>)}
      </select></label>
    </div>
    <Summary scenario={report.cases[key]} from={from} to={to}/>
    <h3>Tüm senaryolar</h3>
    <div className="bm-cases">{all.map(([name,c])=>{
      const change=compare(c.results[from],c.results[to]);
      return <button type="button" key={name} aria-pressed={name===key} onClick={e=>{
        setKey(name);e.currentTarget.closest('.bm').querySelector('.bm-controls')?.scrollIntoView?.({block:'start'});
      }}><span>{c.label}</span>{status(change.state)}{change.slow&&<small>Süre arttı</small>}</button>;
    })}</div>
    <p>Her sürüm aynı ortamda, aynı girdilerle ölçüldü. Bir ısınma turu ve {report.runs} ölçüm yapıldı. Süre yalnızca çözücüye aittir. Bir ölçüt gerilerse sonuç incelemeye ayrılır.</p>
    <p>Eşit ağırlıkta her parça 100 kg kabul edildi. Hacim örneğinde metreküp başına 100 kg kullanıldı. İstif sınırları V124 ile başladı.</p>
  </>;
}

export default function Benchmarks(){
  const [report,setReport]=useState(null),[failed,setFailed]=useState(false),[attempt,retry]=useState(0);
  const [device,showDevice]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    authFetch('benchmarks',{cache:'no-store',signal:c.signal}).then(async res=>{
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!data?.cases||!data.source||!data.version)throw Error();
      if(!c.signal.aborted)setReport(data);
    }).catch(()=>{if(!c.signal.aborted)setFailed(true);});
    return ()=>c.abort();
  },[attempt]);
  return <div className="bm">
    <h2>Algoritma testleri</h2>
    {failed?<p role="alert">Ölçümler alınamadı. <button className="bench-launch" onClick={()=>{setFailed(false);retry(n=>n+1);}}>Yeniden dene</button></p>:
      !report?<p role="status">Ölçümler yükleniyor…</p>:<>
        <div className="bm-nav"><button type="button" aria-pressed={!device} onClick={()=>showDevice(false)}>Sürüm geçmişi</button>
          <button type="button" aria-pressed={device} onClick={()=>showDevice(true)}>Cihaz testi</button></div>
        {device?<Device report={report}/>:<History report={report}/>}
      </>}
    <p className="bm-foot">Standart PMC simülasyonu · Uçuş veya yükleme onayı vermez.</p>
  </div>;
}
