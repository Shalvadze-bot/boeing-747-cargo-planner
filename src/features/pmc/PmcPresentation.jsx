import React from 'react';
import {balanceBasis,moments} from '../../packing/p04/stability.mjs';
import {sideArea} from '../../packing/next/compact-stacks.mjs';
import { Cube, CaretDown } from '@phosphor-icons/react';
import { PMC } from '../../pmc-engine.mjs';
import { contourArea, contourOutline } from '../../pmc-right-contour.mjs';
import { ViewSwitch } from '../../PmcPlanView.jsx';

export const format = (n, d = 1) => Number.isFinite(n) ? n.toLocaleString('tr-TR', { maximumFractionDigits: d }) : '—';
const profileMargin = 210 * PMC.margin / PMC.width; // Display scale only; base-edge clearance.

export function PmcProfile({ mirrored }) {
  // In the nose-to-tail schematic, increasing pallet X points toward the right outer wall.
  const screenX = x => 45 + 210 * x / PMC.width;
  const screenZ = z => 170 - 140 * z / PMC.maxHeight;
  const high = screenX(mirrored ? PMC.width : 0);
  const shoulder = screenX(mirrored ? PMC.width - PMC.shoulderX : PMC.shoulderX);
  const low = screenX(mirrored ? 0 : PMC.width);
  const lowTop = screenZ(PMC.lowHeight);
  const outline = contourOutline(mirrored).map(([x,z],i) => (i?'L':'M')+screenX(x)+' '+screenZ(z)).join(' ')+' Z';

  return <figure className="pmc-profile-diagram">
    <svg viewBox="0 0 300 209" role="img" aria-label={mirrored?"A330F aynalı palet kesiti":"A330F palet kesiti"}>
      <path className="pmc-profile-outline" d={outline}
        fill="#283544" stroke="#8ca0b8" strokeWidth="1.5"/>
      <g className="pmc-base-clearance" aria-label="8,5 cm kenar boşluğu yalnızca tabanda; yükseklikten çıkarılmaz">
        <path d={`M${45+profileMargin} 170 H${255-profileMargin}`} fill="none" stroke="#ffbc24" strokeDasharray="4 4"/>
        <path d={`M45 170 H${45+profileMargin} M${255-profileMargin} 170 H255`} fill="none" stroke="#ffbc24" strokeWidth="4"/>
        <path d={`M${45+profileMargin} 165 V175 M${255-profileMargin} 165 V175`} fill="none" stroke="#ffbc24"/>
      </g>
      <path d="M45 185 H255" stroke="#5e7187"/>
      <g fill="#c1cddd" fontSize="12" textAnchor="middle">
        <text x="150" y="202">96″ / 243,84 cm</text>
        <text x={(high+shoulder)/2} y="12" fontSize="10">{format(PMC.shoulderX/2.54,2)}″ / {format(PMC.shoulderX,2)} cm</text>
        <text x={(shoulder+low)/2} y="47" fontSize="10">Bombeli dış kesit</text>
        <text transform={`translate(${high + (mirrored ? -13 : 13)} 100) rotate(-90)`} fontSize="10">{format(PMC.maxHeight/2.54,2)}″ / {format(PMC.maxHeight,2)} cm</text>
        <text x={low} y={lowTop-19} fontSize="10" fill="#ffce64">{format(PMC.lowHeight/2.54,2)}″ / {format(PMC.lowHeight,2)} cm</text>
      </g>
    </svg>
  </figure>;
}

function DisplaySwitch({label,checked,onChange,title}) {
  return <label className="pmc-checkbox pmc-display-switch" title={title}>
    <input type="checkbox" role="switch" aria-label={label} checked={checked}
      onChange={event=>onChange(event.target.checked)}/>{label}
  </label>;
}

export function PmcToolbar({
  zoomControls, placementAction, exportAction, planView, setPlanView,
  selectedPallet, setSelectedPallet, setSelectedItemId, configForResult, result,
  showContour, setShowContour, labels, setLabels, showDimensions, setShowDimensions, partMeasures, setPartMeasures,
}) {
    return <div className="pmc-command-scroll" tabIndex={0} aria-label="Palet planı araçları">
      <div className="pmc-command-bar pmc-scene-toolbar">
        <h2 className="pmc-command-title"><span>01</span> {planView} palet planı</h2>
        <div className="pmc-command-group pmc-command-pallet"><Cube size={18} aria-hidden="true"/>
          <select aria-label="Görüntülenecek palet" value={selectedPallet ?? 'all'} onChange={e=>{setSelectedPallet(e.target.value==='all'?null:Number(e.target.value));setSelectedItemId(null);}}>
            <option value="all" disabled={!!configForResult.longCargo && !(result?.positionModel==='P14_RESERVED_ORIGINS' && result.pallets.length>1)}>Tüm paletler</option>
            {(result?.pallets || []).map(p=><option key={p.index} value={p.index}>PMC {String(p.index+1).padStart(2,'0')} · {p.items.length} parça</option>)}
            {!result?.pallets?.length && <option value="0">PMC 01 · 0 parça</option>}
          </select><CaretDown size={14} aria-hidden="true"/>
        </div>
        <div className="pmc-command-group"><ViewSwitch view={planView} onChange={setPlanView} label="PMC 2D / 3D görünümü"/></div>
        <div className="pmc-command-group pmc-command-checks">
          <DisplaySwitch label="Kontur" checked={showContour} onChange={setShowContour}/>
          <DisplaySwitch label="Etiketler" checked={labels} onChange={setLabels}/>
          {planView==='3D' && <DisplaySwitch label="Parça ölçüleri" checked={partMeasures} onChange={setPartMeasures}
            title="g: genişlik · u: uzunluk · y: yükseklik. Küçük parçayı seçerek büyütün."/>}
          <DisplaySwitch label="Palet ölçüleri" checked={showDimensions} onChange={setShowDimensions} title="Palet ve kontur ölçüleri"/>
        </div>
        {placementAction && <div className="pmc-command-group pmc-command-place">{placementAction}</div>}
        <div className="pmc-command-group pmc-scene-tools">{exportAction}{zoomControls}</div>
      </div>
    </div>;
}

export function PmcPlanSummary({result,placements,palletCount,totalRequested,configForResult}) {
  const volume = placements.reduce((sum, p) => sum + p.w * p.l * p.h / 1e6, 0);
  const overhangs = placements.filter(p => p.overhangCm > 0);
  const envelopeArea = contourArea(PMC.margin,PMC.width-PMC.margin);
  const clippedVolume = placements.reduce((sum, item) => sum + (item.touchedPallets || [item.palletIndex]).reduce((v, index) => v + item.w * item.h * Math.max(0, Math.min(item.y + item.l, (index + 1) * PMC.length - PMC.margin) - Math.max(item.y, index * PMC.length + PMC.margin)), 0), 0);
  const utilization = palletCount ? clippedVolume / (envelopeArea * PMC.usableLength * palletCount) * 100 : 0;

  const long=configForResult.longCargo;
  const percent=Math.max(0,Math.min(100,utilization));
  return <section className="pmc-plan-summary" aria-label="Plan özeti">
    <h3>Plan özeti</h3>
    <div className="pmc-overview">
      <div className="pmc-ring" title="Net taban üzerindeki A330F kesitinin geometrik zarfına oran. Kenar boşluklarına taşan hacim dahil değildir.">
        <svg viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r="36"/>
          {!long&&<circle cx="40" cy="40" r="36" pathLength="100" strokeDasharray={percent+' 100'} transform="rotate(-90 40 40)"/>}
        </svg>
        <b>{long?'—':'%'+format(utilization,1)}</b>
        <span>Doluluk</span>
      </div>
      <div className="pmc-results-stats">
        <div><span>{long?'Fiziksel PMC':'Palet'}</span><strong>{palletCount}<small> PMC</small></strong></div>
        <div><span>Parça</span><strong>{placements.length}<small> / {result?.summary?.requestedCount ?? totalRequested}</small></strong></div>
        <div><span>Hacim</span><strong>{format(volume,2)}<small> m³</small></strong></div>
      </div>
    </div>
    {long&&<div className="pmc-overhang-count"><span>Kenar taşması</span>
      <strong className={overhangs.length?'pmc-amber-text':''}>{overhangs.length}{overhangs.length>0?' inceleme':''}</strong>
    </div>}
  </section>;
}

export function PrioritySwitch({config,disabled,onChoose,labelledBy}) {
  const compact=config.layoutPriority==='compact';
  return <div role="group" aria-labelledby={labelledBy} aria-label={labelledBy?undefined:'Dizilim önceliği'}>
      <button type="button" disabled={disabled} title="Yükün ağırlık merkezini hedefe yaklaştırır." aria-pressed={!compact} onClick={()=>compact&&onChoose('balance')}>Ağırlık merkezi</button>
      <button type="button" disabled={disabled} title="Parçaları birbirine yaklaştırır. Merkez sapması artabilir." aria-pressed={compact} onClick={()=>!compact&&onChoose('compact')}>Kompakt</button>
    </div>;
}

export function LayoutPriority({config,result,disabled,stale,selectedPallet,onChoose,rows}) {
  const compact=config.layoutPriority==='compact';
  const measures=React.useMemo(()=>{
    if(!result||stale)return null;
    const decks=result.pallets.filter(d=>selectedPallet==null||d.index===selectedPallet);
    if(!decks.length)return null;
    const basis=balanceBasis(config);
    const offsets=decks.map(d=>moments(d.items,d.index,basis)?.offset);
    const area=decks.reduce((a,d)=>a+sideArea(d.items,d.index),0)/10000;
    return {offset:offsets.every(Number.isFinite)?Math.max(...offsets):null,area};
  },[result,stale,selectedPallet,config]);
  const incomplete=rows.some(r=>!(Number(r.weight)>0));
  return <div className="pmc-priority">
    <span>Dizilim önceliği</span>
    <PrioritySwitch {...{config,disabled,onChoose}}/>
    <small>{compact?'Yan yüzeyleri yaklaştırır. Merkez sapması artabilir.':'Yükün ağırlık merkezini hedefe yaklaştırır.'}</small>
    {incomplete&&<small className="pmc-amber-text">Ağırlığı eksik paletlerde merkez hesaplanamaz.</small>}
    {stale?<small role="status" className="pmc-amber-text">Uygulamak için “Paletlere yerleştir”e basın.</small>:measures&&
      <div className="pmc-priority-stats" aria-live="polite">
        <b>{selectedPallet==null?'Tüm paletler':'PMC '+String(selectedPallet+1).padStart(2,'0')} · Tahmin</b>
        <div title="Kutu merkezleri ve girilen ağırlıklarla hesaplanan yatay hedef uzaklığı. Dara bilgisi tam ise palet de dahil edilir.">
          <span>{selectedPallet==null?'En büyük sapma':'Merkez sapması'}</span><strong>{measures.offset==null?'Bilinmiyor':format(measures.offset,2)+' cm'}</strong>
        </div>
        <div title="Yüklerin birbirine temas eden dikey yüzeylerinin toplam alanı."><span>Yan temas</span><strong>{format(measures.area,2)} m²</strong></div>
      </div>}
  </div>;
}
