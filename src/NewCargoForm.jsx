import {DocumentView,ImportMetrics} from './ImportPreview.jsx';
import {FileText,ArrowsLeftRight,ArrowsClockwise} from '@phosphor-icons/react';
import React,{useEffect,useRef,useState} from 'react';
import {checkManifestRow} from './manifest-parser.mjs';
import {ORDERS} from './cargo-import-parser.mjs';
import {DEFAULT_CONFIG} from './pmc-engine.mjs';
import {defaultCargoColor} from './features/pmc/use-cargo-manifest.mjs';
import {readManifestPreview} from './features/pmc/read-manifest-preview.mjs';
import {compareTotals} from './features/pmc/dimension-table.mjs';
import './new-cargo-form.css';
const types={pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',csv:'text/csv',jpeg:'image/jpeg',jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
const columns=[['name','Yük adı'],['a','1. ölçü'],['b','2. ölçü'],['c','3. ölçü'],['quantity','Adet'],['weight','Parça kg']];
function previewDefaults(row){
 return {...row,order:row.order||row.headerOrder||'LWH',unit:row.unit||(row.mixedUnits?'':'cm')};
}
function checkForImport(row,index){
 const input={...previewDefaults(row),name:row.name?.trim().slice(0,60)||('Yük '+(index+1))};
 const result=checkManifestRow(input);
 if(!result.row&&input.weight){
  const withoutWeight=checkManifestRow({...input,weight:''});
  if(withoutWeight.row)return {...withoutWeight,ignoredWeight:true};
 }
 return result;
}
export function importedPayload(rows){
 const results=rows.map(checkForImport).filter(r=>r.row);
 if(!results.length||rows.length>100)throw Error('En az bir geçerli yük satırı gerekli.');
 if(results.reduce((n,r)=>n+r.row.quantity,0)>200)throw Error('Tek paletleme hesabı en fazla 200 parça destekler. Listeyi bölün.');
 return {version:1,aircraft:null,recovery:[],pmc:{version:1,rows:results.map((r,i)=>({...r.row,id:'K'+String(i+1).padStart(2,'0'),color:defaultCargoColor(i)})),config:{...DEFAULT_CONFIG}}};
}
export function NewCargoForm({picker,name,setName,busy,onCreate,onCancel}){
 const fileKey=useRef(0);
 const listRef=useRef(null),summaryRef=useRef(null),tableRef=useRef(null);
 const revealAfterRead=useRef(false),addedIndex=useRef(null);
 function reveal(ref){
  ref.current?.focus({preventScroll:true});
  ref.current?.scrollIntoView?.({block:'start'});
 }
 const fallback=useRef(null),input=picker??fallback;
 const [file,setFile]=useState(null);
 const [rows,setRows]=useState(null),[warn,setWarn]=useState(''),[error,setError]=useState(''),[progress,setProgress]=useState(''),[reading,setReading]=useState(false);
 const [first,setFirst]=useState('1'),[last,setLast]=useState('');
 useEffect(()=>{
  if(reading||!rows)return;
  if(revealAfterRead.current){
   revealAfterRead.current=false;
   if(tableRef.current)tableRef.current.scrollTop=tableRef.current.scrollLeft=0;
   reveal(listRef);
  }else if(addedIndex.current!==null){
   const field=tableRef.current?.querySelectorAll('tbody tr')[addedIndex.current]?.querySelector('input');
   addedIndex.current=null;
   field?.focus({preventScroll:true});
   field?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }
 },[reading,rows]);
 function changeRange(set,value){
  if(edited.current&&!window.confirm('Sayfa aralığını değiştirmek önizlemedeki düzeltmeleri siler. Devam edilsin mi?'))return;
  resetPreview();
  set(value);
 }
 const controller=useRef(null),edited=useRef(false);
 const [expected,setExpected]=useState(null);
 const [summary,setSummary]=useState(null);
 function resetPreview(){
  edited.current=false;setRows(null);setWarn('');setError('');setSummary(null);setExpected(null);
 }
 useEffect(()=>()=>controller.current?.abort(),[]);
 function choose(f){if(!f||blocked)return;resetPreview();setFirst('1');setLast('');const ext=f.name.split('.').at(-1).toLowerCase();if(!types[ext]){setFile(null);setError('Desteklenmeyen dosya türü.');return}if(f.size>15*1024*1024||!f.size){setFile(null);setError('Dosya boş veya 15 MB sınırını aşıyor.');return}if(!name.trim()||name===file?.name.replace(/\.[^.]+$/,'').slice(0,80))setName(f.name.replace(/\.[^.]+$/,'').slice(0,80));
 fileKey.current++;setFile(new File([f],f.name,{type:types[ext]}));}
 async function read(){
  if(!file||reading||controller.current)return;
  if(edited.current&&!window.confirm('Yeniden okuma, önizlemede yaptığınız değişiklikleri sıfırlar. Devam edilsin mi?'))return;
  setReading(true);setError('');
  const abort=new AbortController();controller.current=abort;
  try{
   const data=await readManifestPreview(file,{signal:abort.signal,progress:setProgress,firstPage:Number(first),lastPage:last?Number(last):null});
   if(abort.signal.aborted)return;
   revealAfterRead.current=true;edited.current=false;setSummary(data.pages);setExpected(data.expected);
   setRows(data.rows.map(previewDefaults));setWarn([data.warning,data.capped&&!data.pages?'Okuma sınırına ulaşıldı veya belgenin tamamı doğrulanamadı. Eksik satırları kontrol edin.':''].filter(Boolean).join(' '));
  }catch(e){if(!abort.signal.aborted)setError(e.message)}finally{if(controller.current===abort)controller.current=null;if(!abort.signal.aborted){setReading(false);setProgress('');}}
 }
 function update(i,k,v){edited.current=true;setRows(prev=>prev.map((r,j)=>i===j?{...r,[k]:v}:r))}
 const checks=rows?.map(checkForImport)??[],total=checks.reduce((n,r)=>n+(r.row?.quantity??0),0);
 const comparison=compareTotals(checks,expected);
 const skipped=checks.flatMap((r,i)=>r.row?[]:[i+1]);
 const valid=rows?.length<=100&&total>0&&total<=200;
 const submit=e=>{e.preventDefault();if(reading||busy)return;if(valid){try{onCreate(name.trim()||file?.name.replace(/\.[^.]+$/,'').slice(0,80)||'Yeni yük listesi',importedPayload(rows))}catch(e){setError(e.message)}}};
 const blocked=busy||reading;
 return <form className="create-project-form cargo-import-form" onSubmit={submit}>
  <div className="import-split" ref={summaryRef} tabIndex={-1}>
   <section className="doc-card" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();choose(e.dataTransfer.files[0])}}>
    <input ref={input} type="file" hidden aria-label="Dosya seç" accept=".pdf,.xlsx,.csv,.jpg,.jpeg,.png,.webp" disabled={blocked} onChange={e=>{choose(e.target.files[0]);e.target.value=''}}/>
    {file?<><header><FileText size={21}/><strong title={file.name}>{file.name}</strong>
     <button type="button" disabled={blocked} onClick={()=>input.current.click()}><ArrowsLeftRight size={16}/>Değiştir</button></header>
     <DocumentView key={fileKey.current} file={file} rows={rows}/></>:
     <button type="button" className="doc-drop" disabled={blocked} onClick={()=>input.current.click()}><FileText size={34}/>Dosyayı sürükleyin veya seçin<small>PDF, Excel (.xlsx), CSV, JPEG, PNG, WebP</small></button>}
   </section>
   <section className="import-summary">
    <div><h2>Dosya önizleme</h2><p>Belgeyi inceleyin ve yük listesini oluşturun.</p></div>
    <label>Liste adı<input autoFocus maxLength="80" value={name} onChange={e=>setName(e.target.value)} placeholder="İsteğe bağlı"/></label>
    <div className="import-range">
     {file?.type==='application/pdf'&&<>Sayfa aralığı
      <input aria-label="İlk sayfa" type="number" min="1" max="24" required disabled={blocked} value={first} onChange={e=>changeRange(setFirst,e.target.value)}/>–
      <input aria-label="Son sayfa" type="number" min={Number(first)||1} max="24" placeholder="Son" disabled={blocked} value={last} onChange={e=>changeRange(setLast,e.target.value)}/></>}
     {rows&&!reading&&<button type="button" className="show-import-rows" onClick={()=>reveal(listRef)}>Taranan yükleri göster · {rows.length} satır ↓</button>}
    </div>
    {!rows&&<small>Cihazda okuma · En fazla 24 sayfa ve 100 satır</small>}
    {rows&&!reading&&<ImportMetrics expected={expected} checks={checks} total={total} comparison={comparison}/>}
    {rows&&!reading&&warn&&<details><summary>Okuma uyarıları</summary><p>{warn}</p></details>}
    {total>200&&<p role="alert">En fazla 200 parça aktarılabilir. Listeyi bölün.</p>}
  {reading&&<p role="status">{progress||'Dosya okunuyor…'}</p>}
  {error&&<p className="cloud-error" role="alert">{error}</p>}
  <div className="cargo-import-actions"><button type="button" className="text-btn" disabled={busy} onClick={()=>{controller.current?.abort();onCancel()}}>Vazgeç</button>
   <button type="button" disabled={blocked||!file} onClick={read}><ArrowsClockwise size={17}/>{reading?'Okunuyor…':rows?'Tekrar oku':'Dosyayı oku ve yükleri göster'}</button>
   {rows&&<button className="primary" disabled={blocked||!valid}>{busy?'Oluşturuluyor…':'Oluştur ve aç'}</button>}</div>
   </section>
  </div>
  {rows&&!reading&&<section className="cargo-import-preview" ref={listRef} tabIndex={-1} aria-labelledby="scanned-heading">
  <div className="scan-heading">
    <h3 id="scanned-heading">Taranan yükler · {rows.length} satır</h3>
    <button type="button" onClick={()=>reveal(summaryRef)}>↑ Belgeye dön</button>
  </div>
  <p role="status">Aktarılacak · {checks.length-skipped.length} satır · {total} parça
    {expected?.pieces!=null&&<span className={expected.pieces!==total?'cargo-import-warning':''}> · Belgede {expected.pieces} parça{expected.pieces!==total&&(' · '+Math.abs(expected.pieces-total)+' parça '+(expected.pieces>total?'eksik':'fazla'))}</span>}
  </p>
  {warn&&<details className="cargo-import-warning"><summary>Okuma uyarıları</summary><p>{warn}</p></details>}
  {total>200&&<p className="cargo-import-warning" role="alert">En fazla 200 parça aktarılabilir. Listeyi bölün.</p>}
  {skipped.length>0&&<p className="cargo-import-warning" role="alert">{skipped.length} satır aktarılmayacak. Satır numaraları {skipped.join(', ')}. Eksik veya hatalı ölçüleri ve adedi kontrol edin.</p>}
  {checks.some(r=>r.ignoredWeight)&&<p className="cargo-import-warning">Geçersiz ağırlıklar boş bırakılacak.</p>}
  <p>Simülasyonda tüm yönler, 90° dönüş ve istif açık. Dik kalması gereken veya üstüne yük konamayan parçaları yerleştirmeden önce İzinler bölümünden kısıtlayın.</p>
  <div className="cargo-import-scroll" ref={tableRef}><table aria-label="Taranan yükler"><thead><tr><th>No</th>{columns.map(([k,label])=><th key={k}>{label}</th>)}<th>Sıra</th><th>Birim</th><th>Kontrol</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i} className={checks[i].errors.length||checks[i].ignoredWeight||r.warning||!r.weight?'needs-review':''}><td>{i+1}</td>{columns.map(([k,label])=><td key={k}><input aria-label={label+' '+(i+1)} value={r[k]??''} maxLength={k==='name'?60:32} onChange={e=>update(i,k,e.target.value)}/></td>)}<td><select aria-label={'Ölçü sırası '+(i+1)} value={r.order??''} onChange={e=>update(i,'order',e.target.value)}>{ORDERS.map(o=><option key={o}>{o}</option>)}</select></td><td><select aria-label={'Birim '+(i+1)} value={r.unit??''} onChange={e=>update(i,'unit',e.target.value)}>{r.mixedUnits&&<option value="">Seçin</option>}{['cm','mm','m','in'].map(u=><option key={u}>{u}</option>)}</select></td><td><details><summary>{checks[i].errors.length?'Atlanacak':checks[i].ignoredWeight?'Kg geçersiz':r.warning||!r.weight?'İncele':'Kaynak'}</summary><p>{checks[i].errors.join(' · ')} {r.warning} {!r.weight?'Ağırlık bilinmiyor.':''}</p><small>{r.source}</small></details><button type="button" onClick={()=>{edited.current=true;setRows(prev=>prev.filter((_,j)=>j!==i))}}>Sil</button></td></tr>)}</tbody></table></div>
  <div className="scan-footer"><button type="button" disabled={rows.length>=100} onClick={()=>{edited.current=true;addedIndex.current=rows.length;setRows(prev=>[...prev,{name:'',a:'',b:'',c:'',quantity:'',weight:'',order:'LWH',unit:'cm'}])}}>+ Satır ekle</button>
  <button type="submit" className="primary" disabled={blocked||!valid}>{busy?'Oluşturuluyor…':'Oluştur ve aç'}</button></div>
  <details><summary>Ölçüler ve okuma ayrıntıları</summary>
  <p>Üç ölçü ve adet yeterli. Varsayılan birim cm, sıra uzunluk × genişlik × yükseklik (LWH).</p>
  {summary&&<small>Seçilen aralık · {first}–{Number(first)+summary.total-1} · {summary.total} sayfa · Cihazda denenen {summary.local}</small>}
  <p>Ölçüleri ve ağırlıkları belgeyle karşılaştırın. </p>
  </details>
  </section>}
 </form>;
}
