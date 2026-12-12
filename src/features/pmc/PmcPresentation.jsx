import React from 'react';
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
    <figcaption>Burundan kuyruğa bakış</figcaption>
    <svg viewBox="0 0 300 209" role="img" aria-label="A330F sağ tarafı şematik palet kesiti">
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
    <div className="pmc-profile-sides"><span>{mirrored?'Sol dış duvar (ayna)':'Uçak orta hattı yönü'}</span><span>{mirrored?'Uçak orta hattı yönü':'Sağ dış duvar'}</span></div>
  </figure>;
}

export function PmcToolbar({
  cameraControl, zoomControls, placementAction, exportAction, planView, setPlanView,
  selectedPallet, setSelectedPallet, setSelectedItemId, configForResult, result,
  showContour, setShowContour, labels, setLabels, showDimensions, setShowDimensions,
}) {
    return <div className="pmc-command-scroll" tabIndex={0} aria-label="Palet planı araçları">
      <div className="pmc-command-bar pmc-scene-toolbar">
        <h2 className="pmc-command-title"><span>01</span> {planView} palet planı</h2>
        <div className="pmc-command-group pmc-command-pallet"><Cube size={18} aria-hidden="true"/>
          <select aria-label="Görüntülenecek palet" value={selectedPallet ?? 'all'} onChange={e=>{setSelectedPallet(e.target.value==='all'?null:Number(e.target.value));setSelectedItemId(null);}}>
            <option value="all" disabled={!!configForResult.longCargo}>Tüm paletler</option>
            {(result?.pallets || []).map(p=><option key={p.index} value={p.index}>PMC {String(p.index+1).padStart(2,'0')} · {p.items.length} parça</option>)}
            {!result?.pallets?.length && <option value="0">PMC 01 · 0 parça</option>}
          </select><CaretDown size={14} aria-hidden="true"/>
        </div>
        <div className="pmc-command-group"><ViewSwitch view={planView} onChange={setPlanView} label="PMC 2D / 3D görünümü"/></div>
        {cameraControl}
        <div className="pmc-command-group pmc-command-checks">
          <label className="pmc-checkbox"><input aria-label="Kontur" type="checkbox" checked={showContour} onChange={e=>setShowContour(e.target.checked)}/>Kontur</label>
          <label className="pmc-checkbox"><input aria-label="Etiketler" type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)}/>Etiketler</label>
          <label className="pmc-checkbox"><input aria-label="Ölçüler" type="checkbox" checked={showDimensions} onChange={e=>setShowDimensions(e.target.checked)}/>Ölçüler</label>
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

  return <section className="pmc-plan-summary" aria-label="Plan özeti">
          <h3>Plan özeti</h3>
          <div className="pmc-results-stats"><div><span>{configForResult.longCargo?'Fiziksel PMC':'Kullanılan palet'}</span><strong>{palletCount}<small> PMC</small></strong></div><div><span>Yerleşen parça</span><strong>{placements.length}<small> / {result?.summary?.requestedCount ?? totalRequested}</small></strong></div><div><span>Yerleşen hacim</span><strong>{format(volume, 2)}<small> m³</small></strong></div><div title="Net taban üzerindeki A330F kesitinin geometrik zarfına oran. Kenar boşluklarına taşan hacim dahil değildir."><span>Geometrik doluluk</span><strong>{configForResult.longCargo ? '—' : format(utilization, 1)}<small>{configForResult.longCargo ? '' : '%'}</small></strong>{!configForResult.longCargo && <progress aria-label="Geometrik doluluk" max="100" value={Math.max(0, Math.min(100, utilization))}/>}</div><div><span>{configForResult.longCargo?'Kenar taşması':'Üst taşma'}</span><strong className={overhangs.length ? 'pmc-amber-text' : ''}>{overhangs.length}<small> inceleme</small></strong></div></div>
        </section>;
}
