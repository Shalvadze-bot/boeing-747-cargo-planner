import React from 'react';
import { Package, Stack, LockSimple } from '@phosphor-icons/react';
import AircraftScene from '../../DeferredAircraftScene.jsx';
import { fit } from '../../engine.mjs';

const fmt = n => n.toLocaleString('tr-TR');
const I = ({as:C,...props}) => <C size={20} weight="regular" {...props}/>;
// Top view uses a centered 66 m square as its shared drawing surface.
const slotStyle=s=>({
  left:50+s.station/66*100+'%',
  width:s.l/66+'%',
  top:'calc(50% + '+s.lateral/66*100+'cqw)',
  height:s.w/66+'cqw',
});
export function AircraftCanvas({
  cargo,plan,locked,selected,deck,setDeck,view,setView,modal,focusedSlot,setSelected,
  choosePosition,move,active,hover,setHover,beginDrag,selectedCargo,
}) {
  return <section className="canvas-panel panel"><div className="canvas-toolbar"><div className="deck-tabs"><button className={deck==='main'?'active':''} onClick={()=>setDeck('main')}><I as={Package}/> Ana Güverte</button><button className={deck==='lower'?'active':''} onClick={()=>setDeck('lower')}><I as={Stack}/> Alt Güverte</button></div><div className="view-toggle"><button className={view==='3d'?'active':''} aria-pressed={view==='3d'} onClick={()=>setView('3d')}>3D uçak</button><button className={view==='top'?'active':''} aria-pressed={view==='top'} title="2D uçak görünümü" onClick={()=>setView('top')}>Üstten</button><button className={view==='side'?'active':''} onClick={()=>setView('side')}>Dağılım</button></div></div><div className="canvas-info"><span>{deck==='main'?'ANA GÜVERTE':'ALT GÜVERTE'} · {active.length} PALET KONUMU</span><small>96 × 125 in · {deck==='main'?'18 yan yana + 4 arka tekli':'4 ön + 4 arka'}</small></div>
{view==='3d'?modal==='preview'?null:<AircraftScene cargo={cargo} plan={plan} locked={locked} selected={selected} deck={deck} focusedSlot={focusedSlot} onSelect={setSelected} onPosition={choosePosition} onPlace={move} onTopView={()=>setView('top')}/>:view==='top'?<div className="aircraft-stage"><img draggable={false} className="aircraft-image" src={`${import.meta.env.BASE_URL}assets/a330-plan.svg`} alt="Üstten şematik A330-243F, burun solda"/><div className="slot-grid">{active.map(s=>{const id=plan[s.id],p=cargo.find(c=>c.id===id),valid=selectedCargo&&fit(selectedCargo,s);return <button key={s.id} style={slotStyle(s)} aria-label={s.label+(p?' '+p.id:' boş pozisyon')} title={s.label+' · Demo '+fmt(s.max)+' kg · '+s.l+' × '+s.w+' × '+s.h+' cm'} className={'slot '+(p?'occupied ':'')+(id===selected||s.id===focusedSlot?'chosen ':'')+(hover===s.id?(valid?'drop-valid':'drop-invalid'):'')} data-slot={s.id} draggable={false} onPointerDown={e=>{if(p)beginDrag(e,id);}} onDragStart={e=>{e.dataTransfer.setData('text/plain',id);setSelected(id);}} onDragOver={e=>{e.preventDefault();setHover(s.id);}} onDragLeave={()=>setHover(null)} onDrop={e=>{e.preventDefault();setHover(null);move(e.dataTransfer.getData('text/plain'),s.id);}} onClick={()=>choosePosition(s.id)}>{p&&<img draggable={false} src={`${import.meta.env.BASE_URL}assets/pallet.png`} alt=""/>}<span>{s.label}</span>{p&&<small>{p.id}</small>}{locked.includes(s.id)&&<LockSimple className="lock" size={12}/>}</button>;})}</div><div className="nose-label">BURUN</div><div className="tail-label">KUYRUK</div></div>:<div className="distribution"><h3>Boyuna yük dağılımı</h3><p>Yalnızca yüklerin göreli konumu; uçak ağırlık merkezi değildir.</p><div className="bars">{[...new Set(active.map(s=>s.col))].map(col=>{const row=active.filter(s=>s.col===col),weight=row.reduce((sum,s)=>sum+(cargo.find(c=>c.id===plan[s.id])?.weight||0),0);return <div key={col}><b>{fmt(weight)} kg</b><div className="bar-track"><div style={{height:Math.max(weight/row.reduce((sum,s)=>sum+s.max,0)*100,1)+'%'}}/></div><small>{row.length===1?row[0].label:row[0].label.slice(0,-1)}</small></div>;})}</div></div>}
<div className="mobile-positions">{active.map(s=><button key={s.id} className={plan[s.id]===selected||s.id===focusedSlot?'chosen':''} onClick={()=>choosePosition(s.id)}><b>{s.label}</b><small>{plan[s.id]||'Boş'}</small></button>)}</div><div className="legend"><span><i className="legend-fill"/> Yüklü palet</span><span><i className="legend-empty"/> Boş pozisyon</span><span><i className="legend-selected"/> Seçili palet</span><span className="legend-lock"><I as={LockSimple} size={14}/> Sabit</span></div></section>;
}
