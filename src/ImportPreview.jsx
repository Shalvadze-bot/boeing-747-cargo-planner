import React,{useEffect,useState,useRef} from 'react';
import {MagnifyingGlassMinus,MagnifyingGlassPlus,CaretLeft,CaretRight,Warning} from '@phosphor-icons/react';

export function DocumentView({file,rows}){
 const pdf=file.type==='application/pdf',image=file.type.startsWith('image/');
 const [doc,setDoc]=useState(null),[page,setPage]=useState(1),[zoom,setZoom]=useState(1);
 const [url,setUrl]=useState(''),[error,setError]=useState(false),surface=useRef(null);
 useEffect(()=>{
  if(image){
   const src=URL.createObjectURL(file);
   setUrl(src);
   return ()=>URL.revokeObjectURL(src);
  }
  if(!pdf)return;
  let task,closed=false;
  (async()=>{
   const api=await import('pdfjs-dist/legacy/build/pdf.mjs');
   const worker=await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
   const data=new Uint8Array(await file.arrayBuffer());
   if(closed)return;
   api.GlobalWorkerOptions.workerSrc=worker.default;
   task=api.getDocument({data,isEvalSupported:false,useSystemFonts:true});
   const document=await task.promise;
   if(!closed)setDoc(document);
  })().catch(()=>{if(!closed)setError(true)});
  return ()=>{closed=true;task?.destroy().catch(()=>{})};
 },[file,pdf,image]);
 useEffect(()=>{
  if(!doc)return;
  let cancelled=false,render;
  const box=surface.current;
  box.replaceChildren();
  setError(false);
  (async()=>{
   const sheet=await doc.getPage(page);
   if(cancelled)return;
   const {width,height}=sheet.getViewport({scale:1});
   const viewport=sheet.getViewport({scale:Math.min(1600/width,2200/height)});
   const canvas=document.createElement('canvas');
   canvas.width=Math.ceil(viewport.width);
   canvas.height=Math.ceil(viewport.height);
   canvas.setAttribute('aria-label','Belge sayfası '+page);
   render=sheet.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'});
   await render.promise;
   if(!cancelled){box.replaceChildren(canvas);box.parentElement.scrollTo?.(0,0)}
  })().catch(()=>{if(!cancelled)setError(true)});
  return ()=>{cancelled=true;render?.cancel()};
 },[doc,page]);
 if(!pdf&&!image)return <div className="sheet-sample">{rows?.length?
  <table><caption>Okunan satırlar</caption><tbody>{rows.map((r,i)=><tr key={i}><td>{r.name||i+1}</td><td>{r.a} × {r.b} × {r.c} {r.unit}</td><td>{r.quantity} adet</td></tr>)}</tbody></table>:
  'Satırları görüntülemek için dosyayı okuyun.'}</div>;
 return <>
  <div className="doc-scroll">
   {error?<p>Önizleme açılamadı. Dosyayı okumayı deneyin.</p>:pdf&&!doc?<p>Belge açılıyor…</p>:null}
   <div className="doc-surface" ref={surface} style={{width:zoom*100+'%',height:zoom*100+'%'}}>
    {image&&url&&<img src={url} alt="Seçilen belge" onError={()=>setError(true)}/>}
   </div>
  </div>
  <div className="doc-tools">
   <button type="button" aria-label="Uzaklaştır" disabled={zoom<=.5} onClick={()=>setZoom(zoom-.25)}><MagnifyingGlassMinus/></button>
   <button type="button" aria-label="Yakınlaştır" disabled={zoom>=4} onClick={()=>setZoom(zoom+.25)}><MagnifyingGlassPlus/></button>
   <div>
    {doc?.numPages>1&&<button type="button" aria-label="Önceki sayfa" disabled={page<=1} onClick={()=>setPage(page-1)}><CaretLeft/></button>}
    <span aria-live="polite">{pdf&&!doc?'—':page+' / '+(doc?.numPages||1)}</span>
    {doc?.numPages>1&&<button type="button" aria-label="Sonraki sayfa" disabled={page>=doc.numPages} onClick={()=>setPage(page+1)}><CaretRight/></button>}
   </div>
  </div>
 </>;
}

const volumeFormat=new Intl.NumberFormat('tr-TR',{maximumFractionDigits:3});
function Metric({title,count,volume,percent}){
 return <div className="import-metric">
  <div><strong>{title} {count==null?'· Adet bilinmiyor':count+' parça'}</strong>
   {volume!=null&&<span> · {volumeFormat.format(volume)} m³</span>}
   {percent!=null&&<span className="metric-percent">%{Math.round(percent)}</span>}
  </div>
  {percent!=null&&<div className="metric-track"><div style={{width:Math.min(100,percent)+'%'}}/></div>}
 </div>;
}
export function ImportMetrics({expected,checks,total,comparison}){
 const count=expected?.pieces;
 const delta=count==null?0:count-total;
 const volume=checks.reduce((sum,{row:r})=>sum+(r?r.width*r.length*r.height*r.quantity/1e6:0),0);
 const message=delta?Math.abs(delta)+' parça '+(delta>0?'eksik.':'fazla.'):
  expected?.volume!=null&&Math.abs(expected.volume-volume)>(expected.epsilon??1e-6)?'Hacim belgeyle eşleşmiyor.':'';
 return <div className="import-metrics" aria-live="polite">
  {comparison?<Metric title="Belge" count={count} volume={expected.volume} percent={count>0?100:null}/>:<small>Belge toplamı okunamadı.</small>}
  <Metric title="Aktarılacak" count={total} volume={volume} percent={count>0?100*total/count:null}/>
  {message&&<div className="import-delta"><Warning size={21}/><strong>{message}</strong></div>}
 </div>;
}
