import React, {useState} from 'react';
import {TC_MCZ_RECORDED} from './profiles/aircraft-profiles.mjs';
import {inspectResearchBox} from './geometry/tc-mcz-research.mjs';

const initial = {x:'85',y:'85',z:'0',w:'700',l:'1000',h:'600'};
const fields = {x:'X enine konum',y:'Y boyuna konum',z:'Z taban yüksekliği',w:'Genişlik',l:'Uzunluk',h:'Yükseklik'};
const num = (value) => value==='' ? NaN : Number(value);
const number = (value) => new Intl.NumberFormat('tr-TR',{maximumFractionDigits:2}).format(value);

export default function PmcGeometryResearch() {
  const [id,setId] = useState('ABR');
  const [conditional,setConditional] = useState(false);
  const [values,setValues] = useState(initial);
  const position = TC_MCZ_RECORDED.positions.find((p)=>p.id===id);
  const {width,length} = TC_MCZ_RECORDED.deck.usableMm.value;
  const edge = TC_MCZ_RECORDED.deck.edgeMm.value;
  const result = inspectResearchBox(Object.fromEntries(Object.entries(values).map(([key,value])=>[key,num(value)])), id, conditional);
  return <details className="panel pmc-details pmc-research">
    <summary>TC-MCZ geometri araştırması</summary>
    <p><strong>Yalnızca araştırma simülasyonu.</strong> Bu bölüm mevcut planı değiştirmez ve uçağa yerleşim aktarmaz.</p>
    <p>Net taban: {number(width)} × {number(length)} mm. {edge} mm kenar payı her yükseklikte geçerlidir; komşu palete taşma yoktur.</p>
    <label>Pozisyon <select value={id} onChange={(e)=>setId(e.target.value)}>
      {TC_MCZ_RECORDED.positions.map((p)=><option key={p.id} value={p.id}>{p.id}</option>)}
    </select></label>
    <p>Kaynakta kayıtlı pozisyon brüt sınırı (dara dahil): <strong>{number(position.grossLimitKg.value)} kg</strong>. Bu bir uçak toplam taşıma limiti değildir.</p>
    {position.contourFamily==='RR' && <p>RR üst yükseklik kayıtları çelişkili: 2.150 ve 2.200 mm.</p>}
    <p>Gerçek kontur ve PMC destek yüzeyi ofseti doğrulanmadı. Sağ/sol SBS yönü seçilen pozisyondan alınır.</p>
    {position.contourFamily==='SBS' && <label className="pmc-checkbox"><input type="checkbox" checked={conditional} onChange={(e)=>setConditional(e.target.checked)}/> Varsayımlı SBS kontur deneyini göster</label>}
    {conditional && position.contourFamily==='SBS' && <p>Deney: altı basamak, boy boyunca sabit kesit ve sıfır ofset varsayılır.</p>}
    <fieldset>
      <legend>Tek parça geometrik deneme (mm)</legend>
      <div className="pmc-research-fields">{Object.entries(fields).map(([key,label])=><label key={key}>{label}
        <input type="number" step="any" value={values[key]} onChange={(e)=>setValues({...values,[key]:e.target.value})}/>
      </label>)}</div>
    </fieldset>
    <p aria-live="polite">{!result ? 'Geçerli ölçü ve koordinatlar girin.' :
      <>Taban: <strong>{result.footprint==='PASS'?'Sınırlar içinde':'Kenar sınırı aşılıyor'}</strong>.
        {result.roofMm != null && <> Varsayımlı kontur: <strong>{result.simulatedRoof==='PASS'?'İçinde':'Aşılıyor'}</strong> (en düşük yükseklik: {number(result.roofMm)} mm).</>}
        {' '}Gerçek kontur: doğrulanmadı.</>}</p>
  </details>;
}
