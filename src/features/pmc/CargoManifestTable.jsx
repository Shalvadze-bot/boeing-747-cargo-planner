import React from 'react';
import { Trash, SlidersHorizontal, X, CaretDown } from '@phosphor-icons/react';
import { defaultCargoColor } from './use-cargo-manifest.mjs';

const orientationOptions = [['all','Tüm yönler'],['upright','Dik'],['side-width','Genişlik üzerine yatırılabilir'],['side-length','Uzunluk üzerine yatırılabilir']];
const OrientationOptions = () => orientationOptions.map(([value,label]) => <option key={value} value={value}>{label}</option>);
const measurements = [
  ['length','uzunluk','Uzunluk'], ['width','genişlik','Genişlik'], ['height','yükseklik','Yükseklik'],
  ['quantity','adet','Adet'], ['weight','ağırlık','kg / parça']
];

function palletLabel(part) {
  if(part.piece)return 'PMC '+String(part.piece.palletIndex+1).padStart(2,'0');
  return part.unplaced?'Yerleşemedi':'—';
}

function PieceCode({parts,activeId,blocked,onLocate}) {
  if(!parts.length)return '—';
  const first=parts[0];
  const active=parts.find(p=>p.id===activeId);
  if(parts.length===1)return <button type="button" className="pmc-piece-link"
    aria-pressed={!!active} disabled={!first.piece||blocked} onClick={()=>onLocate(first.id)}
    title={first.piece?first.row.name+' · 3D planda göster':palletLabel(first)}>{first.id}</button>;
  const range=first.id+'–'+parts.length;
  return <span className="piece-picker">
    <select className="pmc-piece-link" data-selected={!!active} aria-label={range+' · Parça seç'}
    disabled={blocked||!parts.some(p=>p.piece)} value={active?.id??''}
    onChange={e=>onLocate(e.target.value)}>
    <option disabled value="">{range}</option>
    {parts.map(p=><option key={p.id} value={p.id} disabled={!p.piece}>{p.id} · {palletLabel(p)}</option>)}
    </select>
    <span className="piece-caption" aria-hidden="true">{active?.id??range}<CaretDown size={13}/></span>
  </span>;
}

function PalletSummary({parts,activeId,blocked,onLocate}) {
  const groups=new Map();
  for(const part of parts){
    const label=palletLabel(part);
    if(!groups.has(label))groups.set(label,[]);
    groups.get(label).push(part);
  }
  return <div className="pallet-groups">{Array.from(groups,([label,items])=>{
    const title=label+(parts.length>1&&label!=='—'?' ×'+items.length:'');
    if(!items[0].piece)return <span key={label}>{title}</span>;
    return <button type="button" key={label} disabled={blocked}
      aria-pressed={items.some(p=>p.id===activeId)} title={items.map(p=>p.id).join(', ')}
      onClick={()=>onLocate(items[0].id)}>{title}</button>;
  })}</div>;
}

function PermissionPanel({rows,target,setRows,close,disabled,host}) {
  const dialog=React.useRef(null);
  const [changes,edit]=React.useState({});
  const bulk=target.all;
  const scope=bulk?rows:rows.filter(r=>r.id===target.id);
  const prefix=bulk?'Tümü':'Yük '+(rows.indexOf(scope[0])+1);
  const title=bulk?'Tüm izinler':target.code+' · İzinler';
  const common=field=>{
    const values=scope.map(row=>field==='orientationMode'?
      Object.keys(row.pieceOrientations??{}).length?'saved':row.orientationMode||'upright':!!row[field]);
    return values.every(v=>v===values[0])?values[0]:null;
  };
  const value=key=>Object.hasOwn(changes,key)?changes[key]:common(key);
  const update=(key,v)=>edit(prev=>({...prev,[key]:v}));
  React.useLayoutEffect(()=>{
    const node=dialog.current;
    const sync=()=>{
      const modal=host.current.clientWidth<1130;
      if(node.open&&node.classList.contains('floating')===modal)return;
      node.close?.();
      node.classList.toggle('floating',modal);
      if(modal&&node.showModal)node.showModal();
      else node.setAttribute('open','');
    };
    sync();
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(sync):null;
    observer?.observe(host.current);
    node.querySelector('button')?.focus({preventScroll:true});
    if(!node.classList.contains('floating'))node.scrollIntoView?.({block:'nearest'});
    return ()=>{observer?.disconnect();node.close?.();};
  },[host]);
  const toggle=(key,label,description)=>{
    const checked=value(key);
    return <label title={description}>{label}
      <input type="checkbox" aria-label={prefix+' '+(key==='stackable'?'üstüne yük konabilir':'tabanda döndürülebilir')}
        ref={el=>{if(el)el.indeterminate=checked===null}} checked={checked===true}
        onChange={event=>update(key,event.target.checked)}/>
    </label>;
  };
  function apply(){
    if(disabled)return;
    setRows(prev=>prev.map(row=>{
      if(!bulk&&row.id!==target.id)return row;
      const next={...row,...changes};
      if(Object.hasOwn(changes,'orientationMode'))next.pieceOrientations={};
      return next;
    }));
    close();
  }
  return <dialog ref={dialog} className="permission-panel" aria-label={title}
    onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();close()}}}>
    <header><h3>{title}</h3><button type="button" aria-label="İzinleri kapat" onClick={close}><X size={19}/></button></header>
    <p>{bulk?rows.length+' yük satırı · Yalnızca değiştirdiğiniz izinler uygulanır.':scope[0].name}</p>
    <fieldset disabled={disabled}>
      {toggle('allowRotation','90° çevir','Tabanda 90° döndürür. Yükseklik korunur.')}
      <label>Yön izni<select aria-label={prefix+' yön izni'} value={value('orientationMode')??'mixed'}
        onChange={e=>update('orientationMode',e.target.value)}>
        <option value="mixed" disabled>Farklı yönler</option>
        <option value="saved" disabled>Özel yönler (kayıtlı)</option><OrientationOptions/>
      </select></label>
      {toggle('stackable','Üstüne yük','Bu yükün üstüne başka yük konmasına izin verir. Ezilme dayanımı hesaplanmaz.')}
    </fieldset>
    {changes.orientationMode&&scope.some(r=>Object.keys(r.pieceOrientations??{}).length>0)&&
      <p role="status">Yeni yön izni, parçaların özel yön ayarlarının yerini alacak.</p>}
    {!disabled&&<footer><button type="button" className="primary" disabled={!Object.keys(changes).length} onClick={apply}>Uygula</button></footer>}
  </dialog>;
}


function ColumnToggle({rows,setRows,field,disabled,children}) {
  const count=rows.filter(row=>row[field]).length;
  const all=count>0&&count===rows.length;
  const mixed=count>0&&!all;
  const action=children+' · '+(all?'Tüm işaretleri kaldır':'Tümünü işaretle');
  return <label className="cargo-toggle" title={action}>
    {children}
    <input type="checkbox" checked={all} disabled={disabled||!rows.length} aria-label={action}
      ref={node=>{if(node)node.indeterminate=mixed}}
      onChange={event=>{
        const value=event.target.checked;
        setRows(previous=>previous.map(row=>row[field]===value?row:{...row,[field]:value}));
      }}/>
  </label>;
}
export function CargoManifestTable({ rows, setRows, updateRow, links, activeId, onLocate, blocked, viewOnly }) {
  const scroll=React.useRef(null);
  React.useEffect(()=>{
    const box=scroll.current;
    const target=box?.querySelector('.pmc-linked-row .pmc-piece-link');
    if(!target)return;
    const rect=target.getBoundingClientRect(),frame=box.getBoundingClientRect();
    box.scrollTop+=rect.top-frame.top+(rect.height-box.clientHeight)/2;
    box.scrollLeft=0;
  },[activeId]);
  const host=React.useRef(null);
  const [target,setTarget]=React.useState(null);
  const close=()=>{setTarget(null);target?.trigger?.focus({preventScroll:true});};
  const rowKeys=JSON.stringify(rows.map(r=>[r.id,r.quantity]));
  React.useEffect(()=>{setTarget(null)},[rowKeys]);
  const toggleProps={rows,setRows,disabled:viewOnly||blocked};
  const rotation=<ColumnToggle {...toggleProps} field="allowRotation">90° çevir</ColumnToggle>;
  const stacking=<ColumnToggle {...toggleProps} field="stackable">Üstüne yük</ColumnToggle>;
  return <div className="permission-layout" ref={host}>
    <div className="manifest-data">
    {rows.length>0&&<div className="permission-bar">
      <span>U · Uzunluk　G · Genişlik　Y · Yükseklik</span>
      <button type="button" disabled={blocked} aria-expanded={!!target?.all}
        onClick={e=>target?.all?close():setTarget({all:true,trigger:e.currentTarget})}>
        Tüm izinler <CaretDown size={14}/></button>
    </div>}
    <div ref={scroll} className="pmc-table-scroll">
    <table className="pmc-input-table" aria-label="Yük listesi ve sevkiyat bilgileri">
      <thead><tr>
        <th>Parça</th><th className="cargo-name">Yük adı</th><th className="cargo-pallet">Palet</th><th className="awb-col">AWB</th><th className="arrival-col">Varış</th>
        {measurements.map(([key,,heading],i) => <th key={key} title={heading} aria-label={heading} className={key}>{['U','G','Y','Adet','kg'][i]}</th>)}
        <th className="rotation" title="Yalnızca tabanda 90° döndürür. Yükseklik ve dik konum korunur.">{rotation}</th>
        <th className="orientation" title="Satırdaki tüm parçaların izin verilen yönünü seçin.">Yön izni</th>
        <th className="stack" title="İşaretli yük başka bir parçayı üstünde taşıyabilir. Ezilme dayanımı hesaplanmaz.">{stacking}</th>
        <th className="permissions-col" aria-label="İzinler" title="İzinler"><SlidersHorizontal size={15} aria-hidden="true"/></th>
        <th className="delete"><span className="pmc-sr-only">Sil</span></th>
      </tr></thead>
      <tbody>{rows.map((row,index) => {
        const prefix = 'Yük ' + (index + 1);
        const custom = Object.keys(row.pieceOrientations ?? {}).length > 0;
        const editing=target?.id===row.id;
        const parts=links?.byRow.get(row.id)??[];
        const active=parts.some(p=>p.id===activeId);
        const locate=parts.find(p=>p.piece);
        return <tr key={row.id} data-row-id={row.id} className={editing?'permission-selected':active?'pmc-linked-row':''}
          onClick={event=>{if(locate&&!blocked&&!event.target.closest('input,select,button,label'))onLocate(locate.id)}}>
          <td data-label="Parça"><PieceCode {...{parts,activeId,blocked,onLocate}}/></td>
          <td data-label="Yük adı" className="cargo-name"><div className="pmc-name-input">
            <input disabled={viewOnly} aria-label={prefix+' rengi'} type="color" value={/^#[0-9a-f]{6}$/i.test(row.color) ? row.color : defaultCargoColor(index)}
              onChange={e => updateRow(row.id, 'color', e.target.value)}/>
            <input disabled={viewOnly} aria-label={prefix+' adı'} value={row.name} title={row.name} maxLength="60" onChange={e => updateRow(row.id, 'name', e.target.value)}/>
          </div></td>
          <td data-label="Palet" className="cargo-pallet"><PalletSummary {...{parts,activeId,blocked,onLocate}}/></td>
          <td data-label="AWB" className="awb-col">
            <input disabled={viewOnly} aria-label={prefix+' AWB'} value={row.awb??''} maxLength={64} title={row.awb || 'İsteğe bağlı'}
              onChange={e=>updateRow(row.id,'awb',e.target.value.toUpperCase())}/>
          </td>
          <td data-label="Varış" className="arrival-col">
            <input disabled={viewOnly} aria-label={prefix+' varış'} value={row.destination??''} maxLength={3} placeholder="IST"
              onChange={e=>updateRow(row.id,'destination',e.target.value.toUpperCase())}/>
          </td>
          {measurements.map(([key,label,heading]) => <td data-label={heading} key={key}>
            <input disabled={viewOnly} aria-label={prefix+' '+label} type="number" min={key === 'quantity' ? 1 : 0.01} step={key === 'quantity' ? 1 : 'any'}
              placeholder={key === 'weight' ? 'İsteğe bağlı' : ''} value={row[key] ?? ''} onChange={e => updateRow(row.id, key, e.target.value)}/>
          </td>)}
          <td data-label="90° çevir"><input disabled={viewOnly||blocked} type="checkbox" aria-label={prefix+' 90° çevir'} checked={row.allowRotation}
            onChange={e => updateRow(row.id, 'allowRotation', e.target.checked)}/></td>
          <td data-label="Yön izni" className="orientation"><select disabled={viewOnly||blocked} aria-label={prefix+' satır yön izni'} value={custom ? 'saved' : row.orientationMode || 'upright'}
            onChange={e=>updateRow(row.id, 'orientationMode', e.target.value)}>
            {custom&&<option value="saved" disabled>Özel yönler (kayıtlı)</option>}<OrientationOptions/>
          </select></td>
          <td data-label="Üstüne yük"><input disabled={viewOnly||blocked} type="checkbox" aria-label={prefix+' üstüne yük'} checked={row.stackable}
            onChange={e => updateRow(row.id, 'stackable', e.target.checked)}/></td>
          <td className="permissions-col"><button type="button" className="pmc-icon-button" aria-label={prefix+' izinleri'}
            aria-expanded={editing} title="Yük izinlerini aç" disabled={blocked}
            onClick={e=>editing?close():setTarget({id:row.id,code:parts.length>1?row.id+':1–'+parts.length:parts[0]?.id??row.id,trigger:e.currentTarget})}>
            <SlidersHorizontal size={19}/></button></td>
          <td><button disabled={viewOnly} type="button" className="pmc-icon-button" aria-label={prefix+' sil'}
            onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))}><Trash size={17}/></button></td>
        </tr>;
      })}</tbody>
    </table>
    </div>
    </div>
    {target&&rows.length>0&&(target.all||rows.some(r=>r.id===target.id))&&
      <PermissionPanel key={target.id??'bulk'} {...{rows,target,setRows,close,host}} disabled={viewOnly||blocked}/>}
  </div>;
}
