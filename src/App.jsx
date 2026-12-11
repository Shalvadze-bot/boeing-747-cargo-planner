import {cacheSession,assertCacheSession} from './persistence/local-cache.mjs';
import {withLocalWriteLock} from './persistence/write-lock.mjs';
import {PLAN_HISTORY_KEY} from './plan-history.mjs';
import {acceptedAircraftAssignment} from './p03/aircraft-gateway.mjs';
import React,{useState,useEffect,useRef} from 'react';
import {Airplane,Stack,Package,Plus,ArrowCounterClockwise,DownloadSimple,LockSimple,LockSimpleOpen,Trash,MagicWand,X,ArrowsOutCardinal,Info,ArrowRight} from '@phosphor-icons/react';
import { CargoNavbar } from './CargoNavbar';
import PmcPlanner from './PmcPlanner';
import CargoMessenger from './CargoMessenger';
import { aircraftContext, aircraftInspection, optimizeAircraftChat } from './ai-aircraft-context.mjs';
import AircraftScene from './AircraftScene';
import { AircraftPositionInfo } from './AircraftPositionInfo';
import { aircraftSnapshot, cargoKey, readHistory, writeHistory } from './plan-history.mjs';
import {importPmcPallets} from './pmc-aircraft.mjs';
import {createPmcVisualPreview} from './pmc-visual-preview.mjs';
import {AIRCRAFT_STORE,readAircraftState,starterDemos,readDemoRecovery,removeDemosWithRecovery,undoDemoRemoval,saveAircraftState,withAircraftWriteLock} from './demo-recovery.mjs';
import {slots,PROFILE,initialCargo,initialPlan,stats,violations,place,optimize,fit} from './engine.mjs';
import {AIRCRAFT_MODEL,AIRBUS_LAYOUT_SOURCE,slotLabel} from './aircraft-profile.mjs';
const HOME_MODE='pmc';
const fmt=n=>n.toLocaleString('tr-TR');
const I=({as:C,...p})=><C size={20} weight="regular" {...p}/>;
const initial=()=>{try{return readAircraftState(localStorage);}catch{return {cargo:initialCargo,plan:initialPlan,locked:[],storageToken:null,readOnly:true};}};
// Top view uses a centered 66 m square as its shared drawing surface.
const slotStyle=s=>({
  left:50+s.station/66*100+'%',
  width:s.l/66+'%',
  top:'calc(50% + '+s.lateral/66*100+'cqw)',
  height:s.w/66+'cqw',
});
export function App({cloudProjectId,cloudProjectName,viewOnly=false,activityPanel,syncState='saved',onReloadCloud,onGoProjects,onSaveProject}){const [mode,setMode]=useState(HOME_MODE);const [start]=useState(initial);const[cargo,setCargo]=useState(start.cargo),[plan,setPlan]=useState(start.plan),[locked,setLocked]=useState(start.locked||[]),[selected,setSelected]=useState(start.cargo[0]?.id||''),[deck,setDeck]=useState('main'),[view,setView]=useState('3d'),[list,setList]=useState('all'),[notice,setNotice]=useState(start.storageNotice|| (start.previousPlan?'Yük listeniz aktarıldı. Önceki uçak planı tarayıcıda ayrı saklanıyor. A330 üzerindeki atamaları yeniden yapabilirsiniz.':'')),[proposal,setProposal]=useState(null),[busy,setBusy]=useState(false),[modal,setModal]=useState(null),[hover,setHover]=useState(null),[saved,setSaved]=useState(true);
const session=useRef(cacheSession(localStorage));
const currentAircraft=useRef(null);currentAircraft.current={cargo,plan,locked};
const persistedSnapshot=useRef(start.storageToken);
const pmcChatRef=useRef(null);
const [storageConflict,setStorageConflict]=useState(false),[cleanupError,setCleanupError]=useState(''),[cleanupBusy,setCleanupBusy]=useState(false);
const mutationsBlocked=viewOnly||start.readOnly||storageConflict||cleanupBusy;
const originalPlan=useRef({cargo,plan,locked});
const [focusedSlot,setFocusedSlot]=useState(null);
const historyToken=useRef(localStorage.getItem(PLAN_HISTORY_KEY));
const [aircraftHistory,setAircraftHistory]=useState(()=>readHistory().aircraft);
const lastAircraft=aircraftHistory[0];
const olderAircraft=lastAircraft && lastAircraft.cargoKey!==cargoKey(cargo);
const cloudBacked=cloudProjectName!==undefined;
const [recoveryHistory,setRecoveryHistory]=useState(()=>{try{return readDemoRecovery(localStorage);}catch{return [];}});
const demoRecords=starterDemos(cargo),canUndoDemo=recoveryHistory.some(record=>!record.restored);
useEffect(()=>{if(!modal&&!proposal)return;const box=document.querySelector('.dialog');const previous=document.activeElement;box?.querySelector('input,button')?.focus();const key=e=>{if(e.key==='Escape'){if(document.fullscreenElement)return;setModal(null);setProposal(null);}if(e.key==='Tab'){const focusRoot=document.fullscreenElement||box;const nodes=[...focusRoot.querySelectorAll('button:not(:disabled),input,select')];const first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);previous?.focus();};},[modal,proposal]);
const dragRef=useRef(null),suppressClick=useRef(false);
function beginDrag(e,id){if(mutationsBlocked||e.pointerType==='touch'||e.button!==0)return;dragRef.current={id,x:e.clientX,y:e.clientY,moved:false};e.currentTarget.setPointerCapture(e.pointerId);}
function dragMove(e){const d=dragRef.current;if(!d)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>6)d.moved=true;if(d.moved){const el=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-slot]');setHover(el?.dataset.slot||null);}}
function endDrag(e){const d=dragRef.current;dragRef.current=null;setHover(null);if(d?.moved){suppressClick.current=true;const el=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-slot]');if(el)move(d.id,el.dataset.slot);}}
const st=stats(plan,cargo),errors=violations(plan,cargo),c=cargo.find(c=>c.id===selected),position=Object.keys(plan).find(k=>plan[k]===selected),active=slots.filter(s=>s.deck===deck),placed=new Set(Object.values(plan));
useEffect(()=>{const original=originalPlan.current;if(viewOnly||start.readOnly||storageConflict||(cloudBacked&&cargo===original.cargo&&plan===original.plan&&locked===original.locked))return;setSaved(false);let cancelled=false;withAircraftWriteLock(()=>{if(cancelled)return;assertCacheSession(localStorage,session.current);persistedSnapshot.current=saveAircraftState(localStorage,{cargo,plan,locked},persistedSnapshot.current);}).then(()=>{if(!cancelled){setSaved(true);window.dispatchEvent(new window.Event('cargo:local-plan-change'));}}).catch(error=>{if(cancelled)return;setSaved(false);if(error.code==='STALE')setStorageConflict(true);setNotice(error.message);});return()=>{cancelled=true;};},[cargo,plan,locked,storageConflict,viewOnly,cloudBacked]);
useEffect(()=>{const listener=event=>{if((event.key===AIRCRAFT_STORE||event.key==='cargo-cache-session-v1'||event.key===null)&&((event.key===AIRCRAFT_STORE&&event.newValue!==persistedSnapshot.current)||localStorage.getItem(AIRCRAFT_STORE)!==persistedSnapshot.current||cacheSession(localStorage)!==session.current)){setStorageConflict(true);setSaved(false);setProposal(null);setCleanupError('Plan başka bir sekmede değişti. Yenilemeden işlem yapılmaz.');}};window.addEventListener('storage',listener);return()=>window.removeEventListener('storage',listener);},[]);
const commit=p=>{if(mutationsBlocked)return;setPlan(p);setProposal(null);};
function choosePosition(sid){
 setFocusedSlot(sid);
 if(plan[sid])setSelected(plan[sid]);else if(selected)move(selected,sid);
}
async function saveAircraftHistory(update){
 const expected=currentAircraft.current;
 return withLocalWriteLock(()=>{
  assertCacheSession(localStorage,session.current);
  if(currentAircraft.current!==expected)throw new Error('Uçak planı değişti; önceki plan korundu.');
  if(localStorage.getItem(AIRCRAFT_STORE)!==persistedSnapshot.current)throw new Error('Plan başka bir sekmede değişmiş.');
  const h=writeHistory(update,localStorage,historyToken.current);historyToken.current=localStorage.getItem(PLAN_HISTORY_KEY);return h;
 });
}
async function applyAircraftCandidate(candidate) {
 if (mutationsBlocked || !candidate) throw new Error('Uçak planı şu anda düzenlenemiyor.');
 const failed=violations(candidate.plan,cargo,true);
 if(failed.length||locked.some(sid=>candidate.plan[sid]!==plan[sid])) throw new Error('Öneri güncel kısıtları sağlamıyor.');
 if(JSON.stringify(plan)!==JSON.stringify(candidate.plan)){
  const previous=aircraftSnapshot(cargo,plan,locked,deck,selected);
  setAircraftHistory((await saveAircraftHistory(h=>({...h,aircraft:[previous,...h.aircraft]}))).aircraft);
 }
 commit(candidate.plan);setNotice('Önerilen simülasyon planı uygulandı.');
}
async function applyAircraftProposal(){
 try{await applyAircraftCandidate(proposal);}catch(error){setNotice(error.message);}
}
async function restoreAircraftPlan(){
 if(mutationsBlocked||!lastAircraft||olderAircraft)return false;
 const next=lastAircraft;
 const geometry=violations(next.plan,cargo,false);
 if(geometry.length||locked.some(sid=>next.plan[sid]!==plan[sid])||next.locked.some(sid=>!next.plan[sid])){
  setNotice('Önceki uçak planı güncel pozisyon sınırlarında geçerli değil.');return false;
 }
 try{
  setAircraftHistory((await saveAircraftHistory(h=>({...h,aircraft:h.aircraft.slice(1)}))).aircraft);
  setPlan({...next.plan});setLocked([...next.locked]);setDeck(next.deck);setSelected(next.selected);setFocusedSlot(null);
  setNotice(violations(next.plan,cargo,true).length?
   'Önceki uçak planı geri yüklendi. Örnek denge uyarılarını inceleyin.':'Önceki uçak planı ve kilitler geri yüklendi.');
  return true;
 }catch(error){setNotice(error.message);return false;}
}
function move(id,sid){setFocusedSlot(sid);if(mutationsBlocked)return;const old=Object.keys(plan).find(k=>plan[k]===id);if(locked.includes(old)||locked.includes(sid)){setNotice('Sabitlenen paleti taşımak için kilidi kaldırın.');return;}const r=place(plan,cargo,id,sid);if(r.error)setNotice(r.error);else{commit(r.plan);setSelected(id);setNotice(id+' → '+slotLabel(sid)+' yerleştirildi.');}}
function remove(){if(mutationsBlocked)return;if(!position)return;if(locked.includes(position)){setNotice('Önce paletin kilidini kaldırın.');return;}commit(Object.fromEntries(Object.entries(plan).filter(([k])=>k!==position)));setNotice(selected+' yük listesine geri alındı.');}
function suggest(){if(mutationsBlocked)return;setBusy(true);setNotice('');setTimeout(()=>{try{if(localStorage.getItem(AIRCRAFT_STORE)!==persistedSnapshot.current){setStorageConflict(true);setSaved(false);return;}const r=optimize(cargo,plan,locked);if(r.error)setNotice(r.error);else setProposal(r);}catch{setNotice('Tarayıcı kaydı okunamadı; öneri oluşturulmadı. Yeniden deneyebilirsiniz.');}finally{setBusy(false);}},40);}
function download(){const data={...(start.readOnly?{classification:'DIAGNOSTIC',originalRaw:start.originalRaw}:{}),label:'SIMÜLASYON — UÇUŞ OPERASYONLARI İÇİN ONAYLI DEĞİLDİR',aircraftModel:AIRCRAFT_MODEL,profile:'A330-200F palet şeması; yük ve kontur sınırları simülasyon',cargo,plan,locked,positions:slots.filter(s=>plan[s.id]).map(s=>({position:s.label,cargo:plan[s.id]})),summary:stats(plan,cargo),operationalStatus:'UNKNOWN',operationalApproved:false,validationReports:slots.filter(s=>plan[s.id]).map(s=>{const item=cargo.find(c=>c.id===plan[s.id]);return {position:s.label,cargo:item?.id,...(item?.pmc?acceptedAircraftAssignment(item,s):{classification:'LEGACY_SCHEMATIC_UNVERIFIED'})};}),warnings:violations(plan,cargo)};const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='a330-243f-simulasyon-plani.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function importPmc(result,weights,originalRows,currentConfiguration){if(mutationsBlocked)throw new Error('Plan başka bir sekmede değişti. Önce sayfayı yenileyin.');const next=importPmcPallets({cargo,plan,locked,result,weights,originalRows,currentConfiguration});setCargo(next.cargo);setPlan(next.plan);setSelected(next.added[0].id);setProposal(null);setMode('aircraft');setView('3d');setDeck('main');setList('all');setNotice(`${next.added.length} PMC paleti eklendi. ${next.waiting.length ? next.waiting.length+' palet ağırlık, doluluk, hedef kontur veya denge kısıtları nedeniyle bu aramada yerleştirilemedi; bekleyen listesinde korundu.' : 'Boş pozisyonlara dengeli yerleştirildi.'}`);}
function applyRecoveredState(next){persistedSnapshot.current=JSON.stringify(next);setCargo(next.cargo);setPlan(next.plan);setLocked(next.locked);setProposal(null);}
async function deleteDemos(){
 if(busy||mutationsBlocked)return;setCleanupError('');setCleanupBusy(true);
 try{
  const result=await withAircraftWriteLock(()=>{assertCacheSession(localStorage,session.current);return removeDemosWithRecovery(localStorage,{cargo,plan,locked});});
  const nextSelected=result.next.cargo.find(item=>item.id===selected)||result.next.cargo.find(item=>item.pmc?.items?.length)||result.next.cargo[0];
  applyRecoveredState(result.next);setRecoveryHistory(result.history);setSelected(nextSelected?.id||'');setList('all');
  setModal(nextSelected?.pmc?.items?.length?'preview':null);
  setNotice(result.removed+' demo paleti silindi. Özel kayıtlar korundu; silme yedeğinden geri alabilirsiniz.');
 }catch(error){setCleanupError(error.message);if(error.code==='STALE'){setStorageConflict(true);setSaved(false);}}finally{setCleanupBusy(false);}
}
async function undoDemos(){
 if(busy||mutationsBlocked)return;setCleanupBusy(true);
 try{
  const result=await withAircraftWriteLock(()=>{assertCacheSession(localStorage,session.current);return undoDemoRemoval(localStorage,{cargo,plan,locked});});
  applyRecoveredState(result.next);setRecoveryHistory(result.history);setModal(null);
  if(!result.next.cargo.some(item=>item.id===selected))setSelected(result.next.cargo[0]?.id||'');
  setNotice(result.warning||`${result.added} demo paleti geri alındı.${result.conflicts.length?' Aynı kimlikteki özel/düzenlenmiş kayıtlar korunuyor; çakışan kayıtlar yedekte kaldı.':''}${result.unplaced.length?' Dolu veya uygun olmayan eski pozisyonlar değiştirilmedi; ilgili demolar bekliyor.':''}`);
 }catch(error){setNotice(error.message);if(error.code==='STALE'){setStorageConflict(true);setSaved(false);}}finally{setCleanupBusy(false);}
}
function downloadDemoBackup(){
 try{
  const data=readDemoRecovery(localStorage),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download='a330-243f-demo-silme-yedegi.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(error){setNotice(error.message);}
}
function add(e){e.preventDefault();if(mutationsBlocked)return;const f=new FormData(e.currentTarget);const values=['weight','l','w','h'].map(k=>Number(f.get(k)));if(values.some(x=>!Number.isFinite(x)||x<=0)){setNotice('Ölçü ve ağırlık için sıfırdan büyük değer girin.');return;}const id='PAL-'+String(Math.max(...cargo.map(c=>Number(c.id.split('-')[1])||0),0)+1).padStart(2,'0');setCargo([...cargo,{id,name:String(f.get('name')).trim(),weight:values[0],l:values[1],w:values[2],h:values[3],priority:Number(f.get('priority'))}]);setSelected(id);setProposal(null);setModal(null);setNotice(id+' listeye eklendi.');}
const previewScene=modal==='preview'?createPmcVisualPreview({cargo,plan,selected}):null;
return <div className="app" onClickCapture={e=>{if(suppressClick.current){e.preventDefault();e.stopPropagation();suppressClick.current=false;}}} onPointerMove={dragMove} onPointerUp={endDrag} onPointerCancel={()=>{dragRef.current=null;setHover(null);}}><CargoNavbar projectName={cloudProjectName} syncState={syncState} viewOnly={viewOnly}
  onHome={()=>{setMode(HOME_MODE);window.scrollTo(0,0);}} onProjects={onGoProjects} onSave={onSaveProject}/>
{syncState==='conflict'&&<div className="warning cloud-conflict" role="alert"><b>Bulut planında yeni değişiklik var</b><span>Başka bir cihaz bu planı güncelledi. Bu cihazdaki düzenlemeler buluta yazılmadı.</span><button onClick={onReloadCloud}>Buluttaki planı yükle</button></div>}
{syncState==='error'&&<div className="warning cloud-conflict" role="alert"><b>Bulut kaydı tamamlanmadı</b><span>İnternet bağlantısını kontrol edin; bu cihazdaki plan açık kalıyor.</span><button onClick={onSaveProject}>Buluta tekrar kaydet</button></div>}
{storageConflict&&<div className="warning storage-conflict" role="alert"><b>Başka sekmede değişiklik var</b><span>Bu sekmedeki son değişiklik kaydedilmedi; yeni kayıtların üzerine yazılmadı. Yenilemeden önce bu görünümü “Planı indir” ile saklayabilirsiniz.</span><button onClick={()=>window.location.reload()}>Kaydedilmiş planı yenile</button></div>}

<nav className="planner-mode" aria-label="Planlama modu"><button className={mode==='pmc'?'active':''} onClick={()=>setMode('pmc')}><I as={Package}/> PMC · 3D paletleme</button><button className={mode==='aircraft'?'active':''} onClick={()=>setMode('aircraft')}><I as={Airplane}/> Uçak yerleşimi</button></nav>
<div hidden={mode!=='pmc'}><PmcPlanner chatBridge={pmcChatRef} projectId={cloudProjectId} aircraftContext={[st.count,locked.length,st.weight,st.center,st.side]} cloudBacked={cloudBacked} viewOnly={viewOnly} activityPanel={mode==='pmc'?activityPanel:null} onImportAircraft={viewOnly?undefined:importPmc}/></div>
{mode==='aircraft'&&<div className="workspace"><aside className="inventory panel"><div className="panel-heading"><h2><I as={Stack}/> ULD / Paletler</h2><button className="outline amber" disabled={mutationsBlocked} onClick={()=>setModal('add')}><I as={Plus} size={16}/> Ekle</button></div><div className="list-tabs"><button className={list==='all'?'active':''} onClick={()=>setList('all')}>Tümü ({cargo.length})</button><button className={list==='waiting'?'active':''} onClick={()=>setList('waiting')}>Bekleyen ({cargo.length-st.count})</button></div><div className="cargo-list">{cargo.filter(x=>list==='all'||!placed.has(x.id)).map(x=><button key={x.id} className={'cargo '+(x.id===selected?'selected':'')} draggable={false} onPointerDown={e=>beginDrag(e,x.id)} onDragStart={e=>{e.dataTransfer.setData('text/plain',x.id);setSelected(x.id);}} onClick={()=>{setSelected(x.id);const s=slots.find(s=>plan[s.id]===x.id);setFocusedSlot(s?.id??null);if(s)setDeck(s.deck);}}><img draggable={false} src={`${import.meta.env.BASE_URL}assets/pallet.png`} alt=""/><div><strong>{x.id}</strong><small>{x.name}</small><b>{fmt(x.weight)} <span>kg</span></b></div><span className={'state-dot '+(placed.has(x.id)?'green':!slots.some(s=>fit(x,s))?'red':'')} title={placed.has(x.id)?'Yerleştirildi':'Bekliyor'} /></button>)}</div><div className="demo-cleanup"><button className="text-btn" disabled={busy||mutationsBlocked||!demoRecords.length} onClick={()=>{if(busy||mutationsBlocked)return;setCleanupError('');setProposal(null);setModal('delete-demos');}}><I as={Trash} size={16}/> Demo paletlerini sil ({demoRecords.length})</button>{canUndoDemo&&<button className="text-btn" disabled={busy||mutationsBlocked} onClick={undoDemos}><I as={ArrowCounterClockwise} size={16}/> Demo silmeyi geri al</button>}{recoveryHistory.length>0&&<button className="text-btn" onClick={downloadDemoBackup}><I as={DownloadSimple} size={16}/> Silme yedeğini indir</button>}<small>Özel, düzenlenmiş ve kimliği yinelenen paletler korunur. Yük listesi, aynı anda uçakta yerleşen paletlerden bağımsızdır.</small></div><div className="inventory-note"><I as={ArrowsOutCardinal}/><p>Listeyi kaydırın; paleti seçip boş bir pozisyona dokunun. Fareyle sürükleyebilirsiniz.</p></div><button className="text-btn" onClick={()=>setModal('limits')}><I as={Info} size={17}/> Örnek limit profilini incele</button>{activityPanel}</aside>
<main><section className="canvas-panel panel"><div className="canvas-toolbar"><div className="deck-tabs"><button className={deck==='main'?'active':''} onClick={()=>setDeck('main')}><I as={Package}/> Ana Güverte</button><button className={deck==='lower'?'active':''} onClick={()=>setDeck('lower')}><I as={Stack}/> Alt Güverte</button></div><div className="view-toggle"><button className={view==='3d'?'active':''} aria-pressed={view==='3d'} onClick={()=>setView('3d')}>3D uçak</button><button className={view==='top'?'active':''} aria-pressed={view==='top'} title="2D uçak görünümü" onClick={()=>setView('top')}>Üstten</button><button className={view==='side'?'active':''} onClick={()=>setView('side')}>Dağılım</button></div></div><div className="canvas-info"><span>{deck==='main'?'ANA GÜVERTE':'ALT GÜVERTE'} · {active.length} PALET KONUMU</span><small>96 × 125 in · {deck==='main'?'18 yan yana + 4 arka tekli':'4 ön + 4 arka'}</small></div>
{view==='3d'?modal==='preview'?null:<AircraftScene cargo={cargo} plan={plan} locked={locked} selected={selected} deck={deck} focusedSlot={focusedSlot} onSelect={setSelected} onPosition={choosePosition} onPlace={move} onTopView={()=>setView('top')}/>:view==='top'?<div className="aircraft-stage"><img draggable={false} className="aircraft-image" src={`${import.meta.env.BASE_URL}assets/a330-plan.svg`} alt="Üstten şematik A330-243F, burun solda"/><div className="slot-grid">{active.map(s=>{const id=plan[s.id],p=cargo.find(c=>c.id===id),valid=c&&fit(c,s);return <button key={s.id} style={slotStyle(s)} aria-label={s.label+(p?' '+p.id:' boş pozisyon')} title={s.label+' · Demo '+fmt(s.max)+' kg · '+s.l+' × '+s.w+' × '+s.h+' cm'} className={'slot '+(p?'occupied ':'')+(id===selected||s.id===focusedSlot?'chosen ':'')+(hover===s.id?(valid?'drop-valid':'drop-invalid'):'')} data-slot={s.id} draggable={false} onPointerDown={e=>{if(p)beginDrag(e,id);}} onDragStart={e=>{e.dataTransfer.setData('text/plain',id);setSelected(id);}} onDragOver={e=>{e.preventDefault();setHover(s.id);}} onDragLeave={()=>setHover(null)} onDrop={e=>{e.preventDefault();setHover(null);move(e.dataTransfer.getData('text/plain'),s.id);}} onClick={()=>choosePosition(s.id)}>{p&&<img draggable={false} src={`${import.meta.env.BASE_URL}assets/pallet.png`} alt=""/>}<span>{s.label}</span>{p&&<small>{p.id}</small>}{locked.includes(s.id)&&<LockSimple className="lock" size={12}/>}</button>;})}</div><div className="nose-label">BURUN</div><div className="tail-label">KUYRUK</div></div>:<div className="distribution"><h3>Boyuna yük dağılımı</h3><p>Yalnızca yüklerin göreli konumu; uçak ağırlık merkezi değildir.</p><div className="bars">{[...new Set(active.map(s=>s.col))].map(col=>{const row=active.filter(s=>s.col===col),weight=row.reduce((sum,s)=>sum+(cargo.find(c=>c.id===plan[s.id])?.weight||0),0);return <div key={col}><b>{fmt(weight)} kg</b><div className="bar-track"><div style={{height:Math.max(weight/row.reduce((sum,s)=>sum+s.max,0)*100,1)+'%'}}/></div><small>{row.length===1?row[0].label:row[0].label.slice(0,-1)}</small></div>;})}</div></div>}
<div className="mobile-positions">{active.map(s=><button key={s.id} className={plan[s.id]===selected||s.id===focusedSlot?'chosen':''} onClick={()=>choosePosition(s.id)}><b>{s.label}</b><small>{plan[s.id]||'Boş'}</small></button>)}</div><div className="legend"><span><i className="legend-fill"/> Yüklü palet</span><span><i className="legend-empty"/> Boş pozisyon</span><span><i className="legend-selected"/> Seçili palet</span><span className="legend-lock"><I as={LockSimple} size={14}/> Sabit</span></div></section>
<section className="summary panel"><h2><I as={Package}/> Yükleme Özeti <small>(Simülasyon)</small></h2><div className="metrics"><div><small>Toplam yük</small><strong>{fmt(st.weight)} <span>kg</span></strong></div><div><small>Yerleştirilen</small><strong>{st.count}<span> / {cargo.length} palet</span></strong></div><div><small>Boş pozisyon</small><strong>{slots.length-st.count}</strong></div><div><small>Yük listesi yerleşimi</small><strong>{cargo.length?Math.round(st.count/cargo.length*100):0}<span>%</span></strong><progress value={st.count} max={Math.max(1,cargo.length)}/></div></div></section>
<div className="bottom-tools"><span><I as={Info} size={15}/> Konumlar şematiktir. Ağırlık ve yükseklik limitleri örnektir.</span><button className="text-btn" disabled={viewOnly} onClick={()=>setModal('reset')}><I as={ArrowCounterClockwise} size={16}/> Sıfırla</button><button className="text-btn" onClick={download}><I as={DownloadSimple} size={16}/> Planı indir</button>
{lastAircraft&&!viewOnly&&<div className="plan-history"><button className="outline amber" disabled={mutationsBlocked||!!olderAircraft} onClick={restoreAircraftPlan}>Önceki Plana Dön</button>{olderAircraft&&<small>Önceki plan eski. Yük listesi değişti.</small>}</div>}</div></main>
<aside className="details panel"><div className="panel-heading"><h2><I as={Package}/> Seçili Yük</h2></div>{c&&<><div className="selected-cargo"><img draggable={false} src={`${import.meta.env.BASE_URL}assets/pallet.png`} alt="Seçili palet"/><div><h3>{c.id}</h3><p>{c.name}</p><span className={'pill '+(position?'success':'')}>{position?'Yerleştirildi':'Bekliyor'}</span></div></div><dl><div><dt>Pozisyon</dt><dd>{position?slotLabel(position):'—'}</dd></div><div><dt>Ağırlık</dt><dd>{fmt(c.weight)} kg</dd></div><div><dt>Ölçü (cm)</dt><dd>{c.l} × {c.w} × {c.h}</dd></div><div><dt>Öncelik</dt><dd>{['','Normal','Orta','Yüksek'][c.priority]}</dd></div></dl>{c.pmc?.items?.length>0&&<button className="pmc-visual-preview-button outline amber" disabled={busy} onClick={()=>{if(busy)return;setProposal(null);setModal('preview');}}>Yalnız bu PMC’yi görsel önizle</button>}<div className="selected-actions"><button disabled={!position||mutationsBlocked} onClick={()=>{setLocked(locked.includes(position)?locked.filter(x=>x!==position):[...locked,position]);setProposal(null);}}><I as={locked.includes(position)?LockSimple:LockSimpleOpen} size={17}/>{locked.includes(position)?'Kilidi kaldır':'Sabitle'}</button><button disabled={!position||mutationsBlocked} onClick={remove}><I as={Trash} size={17}/> Kaldır</button></div></>}
<AircraftPositionInfo key={focusedSlot||position||selected}
 slot={slots.find(s=>s.id===(focusedSlot||position))}
 cargo={focusedSlot?cargo.find(item=>item.id===plan[focusedSlot]):c}
 locked={locked.includes(focusedSlot||position)}/>
<div className="constraint-status"><div><h3>Örnek kısıt kontrolü</h3><span className={errors.length?'review':'ok'}>{errors.length?'İncele':'Uygun'}</span></div>{errors.length?<ul>{errors.map((x,i)=><li key={i}>{x}</li>)}</ul>:<p>Yerleştirilen yükler, örnek ölçü, ağırlık ve denge kısıtlarını sağlıyor.</p>}<small>Uçuşa uygunluk değerlendirmesi değildir.</small></div><div className="optimizer"><button className="primary" disabled={busy||mutationsBlocked} onClick={suggest}><I as={MagicWand} size={23}/>{busy?'Hesaplanıyor…':'Yerleşimi öner'}</button><p>Öncelik, ağırlık, ölçü ve örnek denge sınırlarına göre öneri oluşturur. Sabitlenen paletleri korur.</p><small>Sezgisel arama · En iyi çözüm garantisi yoktur.</small></div></aside></div>}
{notice&&<div className="toast" role="status"><I as={Info}/><span>{notice}</span><button aria-label="Bildirimi kapat" onClick={()=>setNotice('')}><I as={X} size={18}/></button></div>}
{(modal||proposal)&&<div className="overlay" onClick={()=>{setModal(null);setProposal(null);}}><section className={'dialog '+(modal==='preview'?'preview-dialog':'')} role="dialog" aria-modal="true" aria-label={modal==='preview'?'PMC görsel önizleme':proposal?'Yerleşim önerisi':'Plan işlemleri'} onClick={e=>e.stopPropagation()}><button className="close" aria-label="Kapat" onClick={()=>{setModal(null);setProposal(null);}}><I as={X}/></button>
{modal==='preview'&&previewScene&&<><h2>{previewScene.selected} · Yalnız palet önizlemesi</h2><p>Yalnızca seçili PMC paleti gösterilir. Diğer yükler gizlenir, silinmez. Görsel referans: {slotLabel(previewScene.slotId)}; bu bir plan ataması değildir.</p><AircraftScene {...previewScene} readOnly/><button className="preview-return" onClick={()=>setModal(null)}>Önizlemeyi kapat · plana dön</button></>}
{modal==='delete-demos'&&<><h2>Yalnızca demo paletlerini sil</h2>{cleanupError&&<p className="cleanup-error" role="alert">{cleanupError}</p>}<p>{demoRecords.length} değişmemiş başlangıç demo kaydı kaldırılacak. Özel PMC paletleri, PAL-09 ve düzenlenmiş kayıtlar silinmez. Silmeden önce kurtarma yedeği bu tarayıcıya kaydedilip doğrulanır.</p><ul className="demo-removal-list">{demoRecords.map(item=><li key={item.id}><b>{item.id}</b> · {item.name} · {fmt(item.weight)} kg</li>)}</ul><p>Bu demoların yerleşimleri ve onlara ait kilitler de kaldırılır. “Demo silmeyi geri al” yeni kayıtları koruyarak geri yükler; dolu pozisyonların üzerine yazmaz. Yedek, tarayıcı verileri temizlenirse kaybolabilir; ayrıca indirebilirsiniz.</p><button className="primary" disabled={busy||mutationsBlocked||!demoRecords.length} onClick={deleteDemos}>{demoRecords.length} demo paletini sil</button><button className="text-btn" onClick={()=>setModal(null)}>Vazgeç</button></>}
{modal==='add'&&<><h2>Yeni palet ekle</h2><p>Örnek yük bilgilerini girin. Ölçüler santimetredir.</p><form onSubmit={add}><label>Açıklama<input name="name" required maxLength="50" placeholder="Örn. Genel kargo"/></label><div className="form-grid"><label>Ağırlık (kg)<input name="weight" type="number" min="1" max="100000" required/></label><label>Öncelik<select name="priority"><option value="1">Normal</option><option value="2">Orta</option><option value="3">Yüksek</option></select></label>{[['l','Uzunluk'],['w','Genişlik'],['h','Yükseklik']].map(([key,label])=><label key={key}>{label} (cm)<input name={key} type="number" min="1" max="2000" required/></label>)}</div><button className="primary" disabled={mutationsBlocked} type="submit">Paleti ekle</button></form></>}
{modal==='reset'&&<><h2>Örnek planı yeniden başlat</h2><p>Bu tarayıcıdaki eklenen paletler ve yerleşimler başlangıçtaki örnek plana döner.</p><button className="primary" disabled={mutationsBlocked} onClick={()=>{setCargo(initialCargo);setPlan(initialPlan);setLocked([]);setSelected('PAL-01');setDeck('main');setView('3d');setList('all');setModal(null);setNotice('Örnek plan yüklendi.');}}>Örnek plana dön</button></>}
{modal==='limits'&&<><h2>Örnek limit profili</h2><p>Palet düzeni Airbus’ın A330-200F şemasına dayanır. Uçak istasyon koordinatları şematiktir. Ağırlık ve yükseklik değerleri simülasyon için girilmiştir.</p><p><a href={AIRBUS_LAYOUT_SOURCE} target="_blank" rel="noreferrer">Airbus şemaları · Bölüm 2-6</a></p><table><tbody><tr><th>Ana güverte pozisyonu</th><td>6.000 kg · 260 cm yükseklik</td></tr><tr><th>Alt güverte pozisyonu</th><td>2.000 kg · 150 cm yükseklik</td></tr><tr><th>Toplam / bölge yükü</th><td>60.000 / 22.000 kg</td></tr><tr><th>Boyuna yük merkezi</th><td>Göreli uzunluğun %30–70 arası</td></tr><tr><th>Sol–sağ yük farkı</th><td>Toplam yükün en çok %30'u</td></tr></tbody></table><p>96 × 125 in palet tabanı (243,84 × 317,5 cm) konuma göre 90° döndürülür. Alt güverte görünümü palet düzenini gösterir. Manuel yerleşimde ölçü ve ağırlık ihlalleri engellenir; denge uyarıları plan tamamlanana kadar gösterilir.</p><p>Uçak boş ağırlığı, yakıt, gerçek CG zarfı, zemin/bağlama limitleri, tehlikeli madde ve gerçek yükleme sırası modellenmez.</p></>}
{proposal&&modal!=='preview'&&modal!=='delete-demos'&&(()=>{const ps=stats(proposal.plan,cargo);return <><h2>Yerleşim önerisi</h2><p>Örnek kısıtlara uyan bir plan bulundu. Uygulamadan önce karşılaştırın.</p><div className="compare"><div><small>Mevcut plan</small><strong>{st.count} palet</strong><span>{fmt(st.weight)} kg</span></div><I as={ArrowRight}/><div><small>Önerilen plan</small><strong>{ps.count} palet</strong><span>{fmt(ps.weight)} kg</span></div></div><p className="ok">Örnek ölçü, ağırlık ve denge kontrolleri sağlandı.</p>{proposal.unplaced.length>0&&<div className="unplaced"><h3>Yerleştirilemeyenler ({proposal.unplaced.length})</h3>{proposal.unplaced.map(x=><p key={x.id}><b>{x.id}</b> — {x.reason}</p>)}</div>}<p className="muted">Sezgisel arama sonucu; matematiksel olarak en iyi çözüm olduğu garanti edilmez. Uçuş operasyonları için onaylı değildir.</p><button className="primary" disabled={mutationsBlocked} onClick={applyAircraftProposal}>Öneriyi uygula</button></>})()}
</section></div>}
{cloudProjectId&&!viewOnly&&<CargoMessenger key={cloudProjectId} projectId={cloudProjectId} mode={mode} pmcRef={pmcChatRef} hidden={!!(modal||proposal)}
 aircraft={{
  key:()=>JSON.stringify([cargo,plan,locked]), context:()=>aircraftContext({cargo,plan,locked,selected,focusedSlot}),
  inspect:includeWaiting=>aircraftInspection({cargo,plan},includeWaiting),
  optimize:signal=>optimizeAircraftChat({cargo,plan,locked},signal),
  apply:applyAircraftCandidate, restore:restoreAircraftPlan,
  canRestore:!!lastAircraft&&!olderAircraft&&!mutationsBlocked,
 }}/>}
</div>;
}
