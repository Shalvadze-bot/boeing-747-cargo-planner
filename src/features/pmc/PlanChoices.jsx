import React from 'react';
import { Stack, SlidersHorizontal, CaretDown, Warning } from '@phosphor-icons/react';
import { format } from './PmcPresentation.jsx';

const tabs = [{id:'plan',label:'Plan',Icon:Stack},{id:'settings',label:'Ayarlar',Icon:SlidersHorizontal}];

export function SidebarTabs({active, onChange, prefix}) {
  function navigate(event) {
    const next = {ArrowRight:1-active,ArrowLeft:1-active,Home:0,End:1}[event.key];
    if (next == null) return;
    event.preventDefault();
    onChange(next);
    event.currentTarget.children[next].focus();
  }
  return <div className="pmc-tabs" role="tablist" aria-label="Palet paneli" onKeyDown={navigate}>
    {tabs.map(({id,label,Icon},index)=>
      <button key={id} type="button" role="tab" aria-selected={active===index}
        tabIndex={active===index?0:-1} id={prefix+'-tab-'+id} aria-controls={prefix+'-'+id}
        onClick={()=>onChange(index)}><Icon size={18} aria-hidden="true"/>{label}</button>)}
  </div>;
}

const metrics = {mass:'Ağırlık',volume:'Hacim',count:'Parça'};
export function PalletDistribution({result,rows,selected,onSelect,visible}) {
  const list=React.useRef(null);
  const [metric,setMetric]=React.useState('mass');
  React.useLayoutEffect(()=>{
    const node=list.current,active=node?.querySelector('button[aria-pressed=true]');
    if(!visible||!active)return;
    const reveal=()=>{
      const outer=node.getBoundingClientRect(),inner=active.getBoundingClientRect();
      if(inner.top<outer.top)node.scrollTop+=inner.top-outer.top;
      else if(inner.bottom>outer.bottom)node.scrollTop+=inner.bottom-outer.bottom;
    };
    reveal();
    if(typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(reveal);
    observer.observe(node);
    return ()=>observer.disconnect();
  },[selected,result,visible,metric]);
  const byRow = new Map(rows.map(r=>[r.id,r]));
  const groups = new Map(result.pallets.map(p=>[p.index,[]]));
  // Each piece belongs to its starting pallet. An overhang does not duplicate mass.
  for (const box of result.placements) groups.get(box.palletIndex)?.push(box);
  const pallets=[...groups].map(([index,boxes])=>{
    const sources=boxes.map(b=>byRow.get(b.rowId));
    const unique=field=>[...new Set(sources.map(r=>r?.[field]).filter(Boolean))].join(' / ');
    const mass=boxes.every(b=>Number.isFinite(b.weight)&&b.weight>0)
      ? boxes.reduce((sum,b)=>sum+b.weight,0) : null;
    const volume=boxes.reduce((sum,b)=>sum+b.w*b.l*b.h/1e6,0);
    return {index,mass,volume,count:boxes.length,destination:unique('destination'),awb:unique('awb')};
  });
  const max=Math.max(0,...pallets.map(p=>p[metric]??0));
  const description='Çubuklar, seçilen ölçütte en yüksek bilinen palet değerine göredir.';
  return <section className="pmc-options" aria-label="Palet dağılımı">
    <div className="pmc-distribution-heading">
      <h3>Palet dağılımı</h3>
      <div className="pmc-metric">
        <select value={metric} aria-label="Palet karşılaştırma ölçütü" title={description} onChange={e=>setMetric(e.target.value)}>
          {Object.entries(metrics).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <CaretDown size={13} aria-hidden="true"/>
      </div>
    </div>
    <div ref={list} className="pmc-distribution" aria-description={description}>
      {pallets.map(p=>{
        const {index,mass,volume,count,destination,awb}=p;
        const values={count:count+' parça',volume:format(volume,3)+' m³',mass:mass===null?'kg eksik':format(mass,2)+' kg'};
        const secondary=['count','volume','mass'].filter(key=>key!==metric).map(key=>values[key]).join(' · ');
        return <button type="button" key={index} aria-pressed={selected===index} onClick={()=>onSelect(index)}>
          <span className="pmc-pallet-name" title={destination||undefined}>PMC {String(index+1).padStart(2,'0')}{destination && ' · '+destination}</span>
          <strong>{values[metric]}</strong>
          <small>{secondary}</small>
          {awb&&<small className="pmc-awb" title={awb}>{awb}</small>}
          <span aria-hidden="true" className={'pmc-meter'+(p[metric]==null?' unknown':'')} title={description}>
            {p[metric]!=null&&<i style={{width:(max?100*p[metric]/max:0)+'%'}}/>}
          </span>
        </button>;
      })}
    </div>
  </section>;
}

// Use the original manifest order (length, width, height). An unplaced
// package has no assigned orientation. Never infer dimensions from its name.
export function UnplacedCargo({items,rows}){
  const byId=new Map(rows.map(row=>[row.id,row]));
  const count=items.reduce((sum,item)=>sum+(Number(item.quantity)||1),0);
  const entries=items.map(item=>{
    const row=byId.get(item.rowId??String(item.id).replace(/:\d+$/,''));
    const sizes=[row?.length,row?.width,row?.height].map(Number);
    const dimensions=sizes.every(n=>Number.isFinite(n)&&n>0)
      ? sizes.map(n=>format(n,3)).join(' × ')+' cm' : '';
    return {item,dimensions,color:row?.color};
  });
  const first=entries[0];
  return <details className="pmc-unplaced">
    <summary>
      <Warning size={16} aria-hidden="true"/> Yerleşemeyen parçalar
      <b>{count}</b>
      <span className="pmc-unplaced-preview" title={[first.item.name,first.dimensions].filter(Boolean).join(' · ')}>
        {first.color&&<i style={{backgroundColor:first.color}}/>}
        <strong>{first.item.id||first.item.name}</strong>
        <span>{first.dimensions||first.item.name}</span>
        {count>1&&<small>+{count-1}</small>}
      </span>
    </summary>
    <ul>{entries.map(({item,dimensions},i)=><li key={i}>
      <strong>{[item.id,item.name].filter(Boolean).join(' · ')}{item.quantity>1&&` · ${item.quantity} adet`}</strong>
      {dimensions&&<div>{dimensions}</div>}
      {item.reason}
    </li>)}</ul>
  </details>;
}
