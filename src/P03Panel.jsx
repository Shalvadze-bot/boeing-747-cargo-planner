import React from 'react';
import { ShieldCheck } from '@phosphor-icons/react';
import { SBS } from './p03/geometry/pallet-transform.mjs';
import './p03-panel.css';

const LAB_URL = 'https://cargo-planner-p03-validation-lab.jonahshalvadze.chatgpt.site/';
const states = {PASS:'Uygun', FAIL:'İhlal', UNKNOWN:'Belirsiz', PARTIAL:'Eksik yerleşim', NOT_APPLICABLE:'Uygulanmaz'};
const reasons = {
  MISSING_LAYOUT:'Yerleşim hesabı bekleniyor.',
  ENGINE_ERROR:'Yerleşim motoru bir sonuç üretemedi.',
  HISTORICAL_PROFILE_UNVERIFIED:'Kayıtlı planın geometri profili doğrulanamadı.',
  MISSING_OR_UNMATCHED_PROFILE:'Kontur profili veya sürümü doğrulanamadı.',
  MISSING_ORIGINAL_MANIFEST:'Planın özgün yük listesi eksik.',
  MISSING_MANIFEST:'Yük listesi eksik.',
  UNMATCHED_STANDARD_GEOMETRY:'Hesapta kullanılan taban ile seçili profil uyuşmuyor.',
};
function Status({value}) {
  return <span className={'p03-status p03-'+(value || 'UNKNOWN')}>{states[value] || states.UNKNOWN}</span>;
}
function marginText(value) {
  if (!Number.isFinite(value)) return 'Belirsiz';
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 0.001) return (value<0?'−':'+')+'<0,001 mm';
  return (value<0?'−':value>0?'+':'')+magnitude.toLocaleString('tr-TR',{maximumFractionDigits:3})+' mm';
}
function observation(checkId, f) {
  const a=f.actualValue;
  if (checkId==='C05' && Number.isFinite(a?.coverage)) {
    const percentage=(a.coverage*100).toLocaleString('tr-TR',{maximumFractionDigits:3});
    const support=(a.supportIds || []).join(', ');
    return 'Desteklenen taban %'+percentage+(support?' · Alt parçalar '+support:'');
  }
  if (checkId==='C04' && a?.overlaps?.length===3 && a.overlaps.every(Number.isFinite)) {
    return 'Kesişim X × Y × Z: '+a.overlaps.map(n=>n.toLocaleString('tr-TR',{maximumFractionDigits:3})).join(' × ')+' mm';
  }
  return '';
}
function Check({check, placedIds, onItem}) {
  const findings = check.findings || [];
  const relevant = findings.filter(f=>f.status===check.status);
  const groups = new Map();
  for (const f of relevant) {
    const detail=observation(check.checkId,f);
    const key=(f.reasonCode || f.message)+'|'+detail;
    if (!groups.has(key)) groups.set(key,{message:f.message,detail,ids:new Set()});
    for (const id of f.affectedCargoIds || []) groups.get(key).ids.add(id);
  }
  return <details className="p03-check">
    <summary><b>{check.checkId}</b><span>{check.name}</span><Status value={check.status}/></summary>
    <div className="p03-findings">
      {groups.size===0 && <p>Bu kapsamda kaydedilmiş bir bulgu yok.</p>}
      {[...groups].map(([key,g])=><div key={key}><p>{g.message}</p>{g.detail && <p>{g.detail}</p>}
        {g.ids.size>0 && <div className="p03-ids" aria-label="Etkilenen parçalar">{[...g.ids].map(id=>
          placedIds.has(id) && onItem
            ? <button key={id} type="button" title={'Parçayı seç · '+id} onClick={()=>onItem(id)}>{id}</button>
            : <span key={id}>{id}</span>
        )}</div>}</div>)}
      {Number.isFinite(check.signedMargin) && <p>En düşük pay <strong>{marginText(check.signedMargin)}</strong></p>}
    </div>
  </details>;
}
export default function P03Panel({overlay=false,assessment,stale=false,busy=false,selectedPallet=null,onItem,
  targetPosition='',onTargetPosition,rotation=0,onRotation}) {
  const details=React.useRef(null);
  React.useEffect(()=>{
    if(!overlay)return;
    function dismiss(event){
      const panel=details.current;
      if(!panel?.open)return;
      if(event.type==='pointerdown'&&!panel.contains(event.target))panel.open=false;
      if(event.key==='Escape'){
        panel.open=false;
        panel.querySelector('summary')?.focus({preventScroll:true});
      }
    }
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',dismiss);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('keydown',dismiss);
    };
  },[overlay]);
  const report=assessment?.report;
  const ready=!!report && !stale && !busy;
  const selected=Number.isInteger(selectedPallet) && selectedPallet>=0;
  const palletId=selected?'P'+(selectedPallet+1):null;
  const pallet=selected?report?.palletReports?.find(p=>p.id===palletId):null;
  const active=selected?pallet:report;
  const roof=active?.checks?.find(c=>c.checkId==='C07');
  const target=report?.targetReport;
  const placedIds=new Set(assessment?.input?.placements?.map(p=>p.id));
  const title=selected?'PMC '+(selectedPallet+1):'Tüm paletler';
  const reason=assessment?.reason;
  const message=busy?'Geometri kontrol ediliyor…':stale?'Plan değişti. Güncel sonuç için yerleşimi yeniden hesaplayın.':
    reason?(reasons[reason] || 'Bu yerleşim için geometri doğrulanamadı.'):'Yerleşim hesabı bekleniyor.';
  // Accounting and unresolved physical questions apply across the full manifest.
  const shared=new Set(['C01','C06','C08','C10']);
  const checks=(report?.checks || []).map(c=>selected && !shared.has(c.checkId)
    ? pallet?.checks?.find(p=>p.checkId===c.checkId) || {...c,status:'NOT_APPLICABLE',signedMargin:null,findings:[]}
    : c);
  const targetCurrent=ready && target && !!targetPosition && target.positionId===targetPosition
    && target.rotation===rotation && (!selected || target.palletId===palletId);
  return <section className="p03-panel" aria-label="Geometri doğrulaması">
    <details ref={details} className="p03-details">
      <summary className="p03-compact-summary"><ShieldCheck size={17} aria-hidden="true"/><span>Geometri</span>
        <span aria-live="polite">{ready ? <Status value={report.simulationGeometryStatus==='PASS'?active?.simulationGeometryStatus:report.simulationGeometryStatus}/> : <span className="p03-status p03-UNKNOWN">{busy?'Kontrol ediliyor':stale?'Güncel değil':'Bekleniyor'}</span>}</span>
        <span className="p03-details-label">Ayrıntılar</span>
      </summary>
      {!overlay && !ready && <p className="p03-visible-notice">{message}</p>}
    <div className="p03-body" aria-live="polite">
      {ready ? <>
        <div className="p03-metric"><span>{title} · Simülasyon</span><Status value={active?.simulationGeometryStatus}/></div>
        <div className="p03-metric"><span>Plan · {report.placedCount}/{report.requestedCount} parça yerleşti</span>{selected && <Status value={report.simulationGeometryStatus}/>}</div>
        <div className="p03-metric"><span>En düşük tavan payı</span><strong>{marginText(roof?.signedMargin)}</strong></div>
      </> : <p>{message}</p>}
      <div className="p03-metric"><span>Operasyonel onay</span><strong>Doğrulanmadı</strong></div>
    </div>

      {ready && <div className="p03-list">{checks.map(c=><Check key={c.checkId} check={c} placedIds={placedIds} onItem={onItem}/>)}</div>}
      {!ready && reason && <p className="p03-cause">Kayıt kodu <code>{reason}</code></p>}
      <div className="p03-target"><h3>Hedef konum simülasyonu</h3>
        <label>SBS konumu<select value={targetPosition || ''} onChange={e=>onTargetPosition?.(e.target.value)} disabled={!ready || !selected}>
          <option value="">Konum seçin</option>
          {SBS.map(id=><option key={id} value={id}>{id} · {id.endsWith('L')?'Sol':'Sağ'}</option>)}
        </select></label>
        <label>Palet yönü<select value={rotation} disabled={!ready || !selected || !targetPosition} onChange={e=>onRotation?.(Number(e.target.value))}>
          <option value={0}>Mevcut yön · 0°</option><option value={180}>Varsayımsal dönüş · 180°</option>
        </select></label>
        {!selected && <p>Hedef konumu değerlendirmek için bir PMC seçin.</p>}
        {ready && selected && targetPosition && !targetCurrent && <p>Hedef konumun sonucu bekleniyor.</p>}
        {selected && targetCurrent && <div className="p03-target-result"><div className="p03-metric"><span>{target.palletId} → {target.positionId}</span><Status value={target.status}/></div>
          <div className="p03-metric"><span>Hedef tavan payı</span><strong>{marginText(target.signedMargin)}</strong></div>
        </div>}
        {selected && targetPosition && rotation===180 && <p>Yüklü paleti fiziksel olarak döndürme izni UNKNOWN.</p>}
      </div>
      <a className="p03-lab-link" href={LAB_URL} target="_blank" rel="noreferrer">P03 test laboratuvarını aç ↗</a>
    </details>
    {!overlay && !ready && <p className="p03-pending-note" role="status">{message}</p>}
  </section>;
}
