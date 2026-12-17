import React from 'react';
import { PMC } from './pmc-engine.mjs';
import { balanceProfile, measurePmcBalance } from './pmc-long-balance.mjs';
import PmcScene from './PmcScene';

const port = item => 'PMC ' + (item + 1);

export function ViewSwitch({ view, onChange, label='Plan görünümü' }) {
  return <div className="view-toggle pmc-view-switch" role="group" aria-label={label}>
    {['2D','3D'].map(mode => <button key={mode} type="button" aria-pressed={view===mode}
      className={view===mode?'active':''} onClick={() => onChange(mode)}>{mode}</button>)}
  </div>;
}

function PmcFloorView({ result, pallet, itemId, onItem, onPallet, labels=true, heightCut=Infinity, placementAction, exportAction, renderToolbar }) {
  const indices = pallet == null ? result.pallets.map(p => p.index) : [pallet];
  const items = result.placements.filter(p => p.z < heightCut && (pallet == null ||
    p.palletIndex === pallet || p.touchedPallets?.includes(pallet)));
  const order = [...items].sort((a,b) => Number(a.id===itemId)-Number(b.id===itemId) || a.z-b.z);
  const minX = Math.min(0,...items.map(i=>i.x)) - 13;
  const maxX = Math.max(PMC.width,...items.map(i=>i.x+i.w)) + 13;
  const row = i => result.originRows?.[i] ?? i;
  const minY = Math.min(...indices.map(i=>row(i)*PMC.length),...items.map(i=>i.y),indices.length?Infinity:0) - 15;
  const maxY = Math.max(...indices.map(i=>(row(i)+1)*PMC.length),...items.map(i=>i.y+i.l),indices.length?-Infinity:PMC.length) + 15;
  const layout = [minX,minY,maxX-minX,maxY-minY].join(' ');
  const activate = (event, callback) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); callback(); }
  };
  return <div className="pmc-floor">
    {renderToolbar ? renderToolbar({placementAction,exportAction}) : (placementAction || exportAction) && <div className="pmc-floor-actions">{placementAction}{exportAction}</div>}
    <svg viewBox={layout} role="group" aria-label="PMC yerleşimi, 2D üst görünüm">
      {indices.map(index => <g key={index} role="button" tabIndex={0} aria-label={port(index)+' seç'}
        onClick={()=>onPallet?.(index)} onKeyDown={event=>activate(event,()=>onPallet?.(index))}>
        <rect x={0} y={row(index)*PMC.length} width={PMC.width} height={PMC.length} rx={3} fill="#233346"
          stroke="#8398af" strokeWidth={1.6}/>
        <rect x={PMC.margin} y={row(index)*PMC.length+PMC.margin} width={PMC.usableWidth} height={PMC.usableLength}
          fill="none" stroke="#ffcf68" strokeWidth={1.3} strokeDasharray="4 3"/>
        <text x={4} y={row(index)*PMC.length-3} fill="#c7d5e1" fontSize={7}>{port(index)}</text>
      </g>)}
      {order.map(item => <g key={item.id} role="button" tabIndex={0} aria-pressed={item.id===itemId}
        aria-label={item.name+', '+item.id} onClick={()=>onItem(item.id)} onKeyDown={event=>activate(event,()=>onItem(item.id))}>
        <rect x={item.x} y={item.y} width={item.w} height={item.l} rx={1.5}
          fill={item.color||'#6288a6'} fillOpacity={item.id===itemId?0.98:0.68}
          stroke={item.id===itemId?'#ffe09a':'#101923'} strokeWidth={item.id===itemId?2.5:1}/>
        {labels && <text x={item.x+item.w/2} y={item.y+item.l/2} textAnchor="middle" fill="#09131e"
          fontWeight={700} fontSize={Math.min(7,item.w/8,item.l/4)} pointerEvents="none">{item.id}</text>}
      </g>)}
    </svg>
    <span>Bir parçayı seçmek için üzerine tıklayın.</span>
  </div>;
}

export function PmcWarnings({ result, pallet, itemId }) {
  const selected = result.placements.find(p => p.id === itemId);
  const active = selected?.palletIndex ?? pallet ?? result.pallets[0]?.index;
  const group = result.pallets.find(p => p.index === active);
  const parts = result.placements.filter(p => p.palletIndex === active);
  if (active === undefined || !group) return null;
  const boxes = parts.map(item => ({ ...item,y:item.y-active*PMC.length,item:{row:{weight:item.weight}} }));
  const balance = measurePmcBalance(boxes,balanceProfile(result.config?.pmcBalance));
  const warnings = [
    ...(selected?.reviewRequired ? ['Şematik taşma ve destek teknik inceleme gerektirir.'] : []),
    ...(balance.status === 'outside' ? ['Girilen ağırlık veya denge sınırı aşıldı.'] : []),
    ...(parts.some(item => item.weight==null) ? ['Bazı yüklerin ağırlığı bilinmiyor.'] : []),
  ];
  return warnings.length ? <p className="placement-warning" role="status">{warnings.join(' ')}</p> : null;
}

export function PmcPlanView({ view,result,pallet,itemId,onItem,onPallet,previewMirrored,previewMessage,...options }) {
  // A contour is a property of the verified profile, not of a packing run.
  // Keep the same scene mounted while calculating, without inventing a plan.
  if(!result)return <PmcScene selectedPallet={0} mirrorContour={previewMirrored}
    previewMessage={previewMessage} {...options}/>;
  // Project only the drawing. Source Y, physical IDs and saved coordinates stay intact.
  if (result.config?.longCargo && result.positionModel==='P14_RESERVED_ORIGINS' && result.originRows) {
    result={...result,placements:result.placements.map(b=>({...b,y:b.localY+result.originRows[b.palletIndex]*PMC.length}))};
  }
  return view==='2D' ? <PmcFloorView result={result} pallet={pallet} itemId={itemId}
    onItem={onItem} onPallet={onPallet} labels={options.labels} heightCut={options.heightCut}
    placementAction={options.placementAction} exportAction={options.exportAction} renderToolbar={options.renderToolbar}/> :
    <PmcScene originRows={result.originRows} placements={result.placements} palletCount={Math.max(1,result.pallets.length)} selectedPallet={pallet}
      selectedItemId={itemId} onSelectItem={onItem} onSelectPallet={onPallet}
      mirrorContour={!!result.config?.mirrored} {...options}/>;
}
