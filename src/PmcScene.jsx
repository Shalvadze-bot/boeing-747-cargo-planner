import {palletBounds,coordinateText,poseText} from './features/pmc/pallet-readings.mjs';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import './pmc-scene.css';
import {measureEdges} from './features/pmc/part-measures.mjs';
import {MeasureInset, MeasureText} from './features/pmc/MeasureInset.jsx';
import {focusLabel} from './features/pmc/focus-label.mjs';
import { Minus, Plus, ArrowCounterClockwise } from '@phosphor-icons/react';
import {lateralBounds} from './pmc-long-cargo.mjs';
import {PMC,contourHeight} from './pmc-engine.mjs';
import {contourOutline, PMC_CONTOUR_NAME} from './pmc-right-contour.mjs';

const {width:W,length:L,maxHeight:H,margin:M} = PMC;
const ISO = { yaw: -0.66, pitch: 0.48 };
const fmt = n => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const point = (x, y, z = 0) => [x, y, z];
const average = points => points.reduce((a, p) => a.map((v, i) => v + p[i] / points.length), [0, 0, 0]);
function shade(hex, factor) {
  if (!/^#[\da-f]{6}$/i.test(hex || '')) return hex || '#38bdf8';
  return '#' + [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * factor)).toString(16).padStart(2, '0')).join('');
}
function cuboid(x, y, z, w, l, h) {
  const p = [point(x,y,z),point(x+w,y,z),point(x+w,y+l,z),point(x,y+l,z),point(x,y,z+h),point(x+w,y,z+h),point(x+w,y+l,z+h),point(x,y+l,z+h)];
  return [
    { p: [p[0],p[1],p[5],p[4]], normal: [0,-1,0], light: .72 },
    { p: [p[1],p[2],p[6],p[5]], normal: [1,0,0], light: .87 },
    { p: [p[2],p[3],p[7],p[6]], normal: [0,1,0], light: .78 },
    { p: [p[3],p[0],p[4],p[7]], normal: [-1,0,0], light: .9 },
    { p: [p[4],p[5],p[6],p[7]], normal: [0,0,1], light: 1.13 },
  ];
}

function AxisGuide({project}){
  const [cx,cy]=project([0,0,0]);
  const directions=['X','Y','Z'].map((axis,i)=>{
    const [x,y]=project([0,1,2].map(j=>i===j?1:0));
    return {axis,dx:x-cx,dy:y-cy,color:['#ff8783','#55e0ab','#79bcff'][i]};
  });
  const scale=31/Math.max(...directions.map(d=>Math.hypot(d.dx,d.dy)));
  return <g className="pmc-axis-guide" transform="translate(60 439)" pointerEvents="none"
    role="img" aria-label="Palet eksenleri. X genişlik, Y uzunluk, Z yükseklik.">
    <circle r="49" fill="#091525" fillOpacity=".75" stroke="#394c63"/>
    {directions.map(({axis,dx,dy,color})=>{
      const x=dx*scale,y=dy*scale,len=Math.hypot(x,y);
      if(len<6)return <text key={axis} x="0" y="-5" fill={color} textAnchor="middle">{axis}</text>;
      return <g key={axis}>
        <path d={'M0 0L'+x+' '+y} stroke={color} strokeWidth="1.6"/>
        <path d="M0 0L-6 -3L-6 3Z" transform={`translate(${x} ${y}) rotate(${Math.atan2(y,x)*180/Math.PI})`} fill={color}/>
        <text x={x+10*x/len} y={y+10*y/len+4} textAnchor="middle" fill={color}>{axis}</text>
      </g>;
    })}
    <circle r="2.5" fill="white"/>
  </g>;
}

export default function PmcScene({ pieceMap, sourceRow, stalePlan, onLocateRow, previewMessage, geometryPanel, renderToolbar, placementAction, exportAction, onMoveCargo, originRows, displayOffset = 0, placements = [], palletCount = 1, selectedPallet = null, selectedItemId, onSelectItem, onSelectPallet, mirrorContour = false, showContour = true, labels = true, partMeasures = false, showDimensions = true, heightCut = Infinity }) {
  const [moveMode,setMoveMode]=useState(false);
  const [xDraft,setXDraft]=useState('');
  const moveOrigins=useRef({});
  const id = useId().replace(/:/g, '');
  const [camera, setCamera] = useState(ISO);
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [hover,setHover]=useState(null);
  const [focus,setFocus]=useState(null);
  useEffect(()=>{setHover(null);setFocus(null);},[selectedPallet,labels]);
  const canvas=useRef(null);
  const [frame,setFrame]=useState({width:900,height:510});
  const [dismissed,setDismissed]=useState(null);
  useEffect(()=>{setDismissed(null);},[selectedItemId,selectedPallet,partMeasures]);
  useEffect(()=>{
    if(!partMeasures)return;
    const el=canvas.current;
    const resize=()=>{
      const {width,height}=el.getBoundingClientRect();
      if(width&&height)setFrame({width,height});
    };
    resize();
    if(typeof ResizeObserver==='undefined'){
      window.addEventListener('resize',resize);
      return ()=>window.removeEventListener('resize',resize);
    }
    const observer=new ResizeObserver(resize);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[partMeasures]);
  const drag = useRef(null);
  const moved = useRef(false);
  const count = Math.max(1, palletCount);
  const indices = selectedPallet == null ? Array.from({length: count}, (_, i) => i) : [selectedPallet];
  const row = i => originRows?.[i] ?? i;
  const number = i => displayOffset + i + 1;
  const visible = placements.filter(p => selectedPallet == null || p.palletIndex === selectedPallet || p.touchedPallets?.includes(selectedPallet) || (!p.overhang && p.y < (row(selectedPallet) + 1) * L && p.y + p.l > row(selectedPallet) * L));
  const selected = placements.find(p => p.id === selectedItemId);
  const bounds=selected&&palletBounds(selected,L);
  useEffect(()=>{setXDraft(selected?String(Number(selected.x.toFixed(2))):'');},[selected?.id,selected?.x]);
  function commitX(){if(xDraft.trim()!=='' && Number.isFinite(Number(xDraft)) && limits?.valid){const x=Math.max(limits.min,Math.min(limits.max,Number(xDraft)));moveTo(x);setXDraft(String(Number(x.toFixed(2))));}else setXDraft(selected?String(Number(selected.x.toFixed(2))):'');}
  const limitsFor = item => {
    const neighbors = placements.filter(other => other.palletIndex === item.palletIndex && other.id !== item.id);
    if (item.z > 0 || neighbors.some(other => other.supportIds?.includes(item.id))) {
      return {valid:false,reason:'İstifteki parçaların taban desteği korunur. Konumlarını değiştirmek için yerleşimi yeniden hesaplayın.'};
    }
    return lateralBounds(item, mirrorContour, neighbors.filter(other => other.z < item.z + item.h - 1e-6));
  };
  const limits = selected ? limitsFor(selected) : null;
  const validPosition=limits?.valid && selected.x>=limits.min-1e-6 && selected.x<=limits.max+1e-6;
  const units=n=>`${fmt(n)} cm / ${fmt(n/2.54)} in`;
  function moveTo(x){if(!selected || !limits?.valid || !Number.isFinite(x))return;if(moveOrigins.current[selected.id]==null)moveOrigins.current[selected.id]=selected.x;onMoveCargo?.(selected,Math.max(limits.min,Math.min(limits.max,x)));}
  const { project, depth, view } = useMemo(() => {
    const { yaw, pitch } = camera;
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const view = [cp*s,cp*c,sp];
    const raw = ([x,y,z]) => [c*x-s*y,sp*(s*x+c*y)-cp*z];
    const corners = [];
    indices.forEach(i => [0,W].forEach(x => [row(i)*L,(row(i)+1)*L].forEach(y => [0,H].forEach(z => corners.push(point(x,y,z))))));
    visible.forEach(p => [p.x,p.x+p.w].forEach(x => [p.y,p.y+p.l].forEach(y => [p.z,p.z+p.h].forEach(z => corners.push(point(x,y,z))))));
    const ps = corners.map(raw), xs = ps.map(p => p[0]), ys = ps.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min(740 / Math.max(1,maxX-minX), 355 / Math.max(1,maxY-minY)) * zoom;
    return { project: p => { const a = raw(p); return [450+(a[0]-(minX+maxX)/2)*scale,253+(a[1]-(minY+maxY)/2)*scale]; }, depth: p => p.reduce((a,v,i) => a+v*view[i],0), view };
  }, [camera, zoom, selectedPallet, count, placements, originRows]); // Scene framing also includes any real overhang.
  const pts = points => points.map(p => project(p).join(',')).join(' ');
  const faces = [];
  indices.forEach(i => {
    cuboid(0,row(i)*L,-3,W,L,3).forEach((face,j) => faces.push({...face,key:`plate-${i}-${j}`,color:j===4?'#718096':'#38465c',plate:true,pallet:i}));
    // The amber area is physical edge clearance, not additional usable area.
    [[0,row(i)*L,W,M],[0,(row(i)+1)*L-M,W,M],[0,row(i)*L+M,M,L-2*M],[W-M,row(i)*L+M,M,L-2*M]].forEach(([x,y,w,l],j) => faces.push({p:[point(x,y,.12),point(x+w,y,.12),point(x+w,y+l,.12),point(x,y+l,.12)],normal:[0,0,1],light:1,color:'#e5ad36',key:`margin-${i}-${j}`,margin:true,pallet:i}));
  });
  visible.forEach(item => {
    const h = Math.min(item.h, heightCut-item.z);
    if (h <= 0) return;
    cuboid(item.x,item.y,item.z,item.w,item.l,h).forEach((face,j) => faces.push({...face,item,key:`${item.id}-${j}`,color:item.color || '#38bdf8'}));
  });
  const sorted = faces.filter(f => f.normal.reduce((a,n,i)=>a+n*view[i],0)>0.00001).sort((a,b)=>depth(average(a.p))-depth(average(b.p)));
  const captions=indices.map(i=>{
    const [x,y]=project(point(W/2,row(i)*L+L/2,-7));
    return [x,y+26];
  });
  const activeId=labels&&!dragging?(hover??focus??selectedItemId):selectedItemId;
  const active=visible.find(item=>item.id===activeId&&item.z<heightCut);
  const scale=Math.min(frame.width/900,frame.height/510);
  const projected=partMeasures||(active&&labels)?sorted.map(f=>({item:f.item,points:f.p.map(project)})):[];
  const readings=partMeasures&&!stalePlan?measureEdges(projected,project,view,selected,captions,scale,heightCut,pieceMap):[];
  const inset=partMeasures && !stalePlan && (!pieceMap||sourceRow) && !dragging && selected && selected.id!==dismissed &&
    visible.includes(selected) && selected.z<heightCut && readings.filter(r=>r.id===selected.id).length<3;
  const anchor=inset?focusLabel(projected,selected):null;
  const anchorX=anchor?frame.width/2+(anchor.x-450)*scale:0;
  const insetWidth=Math.min(292,Math.max(218,frame.width*.28),Math.max(200,frame.height-52));
  // Place the close-up next to its source when there is room on that side.
  const insetLeft=anchorX<frame.width/2?anchorX>insetWidth+32:frame.width-anchorX<insetWidth+32;
  const card=active&&labels&&!inset?focusLabel(projected,active,captions):null;
  const choose=itemId=>{setDismissed(null);onSelectItem?.(itemId);};
  const select = item => { if (!moved.current) choose(item.id); };
  useEffect(()=>{
    if(!inset)return;
    const close=e=>{if(e.key==='Escape')setDismissed(selectedItemId);};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[inset,selectedItemId]);
  const reset = () => {setCamera(ISO);setZoom(1);};
  function line(a,b,props={}) { const p=project(a),q=project(b);return <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} {...props}/>; }
  function dimension(a,b,text,key) { if (!showDimensions) return null; const p=project(a),q=project(b), mid=[(p[0]+q[0])/2,(p[1]+q[1])/2], lines=text.split("\n");return <g key={key} className="pmc-scene-dimension" data-dimension={key} aria-label={lines.join(" ")}>{line(a,b,{markerStart:`url(#${id}-arrow)`,markerEnd:`url(#${id}-arrow)`})}<text x={mid[0]} y={mid[1]-9-(lines.length-1)*13} textAnchor="middle">{lines.map((part,i)=><tspan key={i} x={mid[0]} dy={i?13:0}>{part}</tspan>)}</text></g>; }
  const first = row(indices[0]);
  // Labels follow the same mirrored physical contour, not the inset base.
  const highX=mirrorContour?W:0, shoulderX=mirrorContour?W-PMC.shoulderX:PMC.shoulderX, lowX=mirrorContour?0:W;
  const highDimX=highX+(mirrorContour?18:-18), lowDimX=lowX+(mirrorContour?-22:22);
  const zoomControls=<div className="pmc-scene-zoom" role="group" aria-label="Yakınlaştırma"><button type="button" aria-label="Uzaklaştır" onClick={()=>setZoom(z=>Math.max(.55,z-.15))}><Minus size={17}/></button><span>{Math.round(zoom*100)}%</span><button type="button" aria-label="Yakınlaştır" onClick={()=>setZoom(z=>Math.min(2.5,z+.15))}><Plus size={17}/></button><button type="button" aria-label="Kamerayı sıfırla" title="Kamerayı sıfırla" onClick={reset}><ArrowCounterClockwise size={17}/></button></div>;
  return <section className="pmc-scene" aria-label="Üç boyutlu PMC yük yerleşimi">
    {renderToolbar ? renderToolbar({zoomControls,placementAction,exportAction}) : <div className="pmc-scene-toolbar">
      <div className="pmc-scene-actions">
        {placementAction}
      </div>
      <div className="pmc-scene-tools">{exportAction}<div className="pmc-scene-zoom" role="group" aria-label="Yakınlaştırma">
        <button type="button" aria-label="Uzaklaştır" onClick={()=>setZoom(z=>Math.max(.55,z-.15))}>−</button><span>{Math.round(zoom*100)}%</span><button type="button" aria-label="Yakınlaştır" onClick={()=>setZoom(z=>Math.min(2.5,z+.15))}>+</button><button type="button" aria-label="Kamerayı sıfırla" title="Kamerayı sıfırla" onClick={reset}>↺</button>
      </div></div>
    </div>}
    {onMoveCargo && <div className="pmc-move-controls">
      <label><input type="checkbox" checked={moveMode} onChange={e=>{setMoveMode(e.target.checked);moveOrigins.current={};}}/> Yükü taşı · kamera sabit</label>
      {moveMode && (!selected?<p>Taşımak için yükü seçin. Yalnızca yüksek/alçak kenar yönünde hareket eder.</p>:<>
        <p>{selected.name} · Boyuna konum, taşma ve dönüş korunur.</p>
        {!limits?.valid?<p role="alert">{limits?.reason || 'Bu yük için yatay hareket alanı yok.'}</p>:<>
          {!validPosition && <p role="alert">Mevcut konum şematik kontur/taban sınırı dışında. Kontrolü kullanarak geçerli aralığa taşıyın.</p>}
          <label>Yatay X (cm)<input aria-label="Yatay X (cm)" type="number" step="0.1" min={limits.min} max={limits.max} value={xDraft} onChange={e=>setXDraft(e.target.value)} onBlur={commitX} onKeyDown={e=>{if(e.key==='Enter'){commitX();e.currentTarget.blur();}if(e.key==='Escape')setXDraft(String(Number(selected.x.toFixed(2))));}}/></label>
          <input aria-label="Yükü yatay taşı" type="range" step="0.01" min={limits.min} max={limits.max} value={Math.max(limits.min,Math.min(limits.max,selected.x))} onChange={e=>moveTo(Number(e.target.value))}/>
          <p>Hareket: {units(selected.x-(moveOrigins.current[selected.id]??selected.x))} · Pozitif X, X=243,84 cm kenarına doğru</p>
          <p>Yüksek kenara kalan hareket: {validPosition?units(mirrorContour?limits.max-selected.x:selected.x-limits.min):'geçersiz konum'} · Alçak kenara kalan hareket: {validPosition?units(mirrorContour?selected.x-limits.min:limits.max-selected.x):'geçersiz konum'}</p>
          <p>Tabanda X=0 boşluğu: {units(selected.x)} · X=243,84 boşluğu: {units(W-selected.x-selected.w)}</p>
          <p>Üstte en az dikey kontur boşluğu: {units(Math.min(contourHeight(selected.x,mirrorContour),contourHeight(selected.x+selected.w,mirrorContour))-selected.z-selected.h)}</p>
        </>}
        <p>Yalnızca doğrulanmamış A330F sağ kesit geometrisi. Boyuna taşan kısımların komşu uçak konturları, destek, CG, kapı, limit ve bağlama doğrulanmadı. Uçuş/yükleme onayı değildir.</p>
      </>)}
    </div>}
    <div className="pmc-scene-canvas-wrap">
      <div className="pmc-scene-badge"><span/> {previewMessage ? 'PMC · KONTUR' : selectedPallet == null ? `${count} PMC · TÜM PALETLER` : `PMC ${number(selectedPallet)} · YERLEŞİM`}</div>
      {geometryPanel}
      <svg ref={canvas} className={dragging?'pmc-scene-canvas dragging':'pmc-scene-canvas'} viewBox="0 0 900 510" role="group" aria-labelledby={`${id}-title ${id}-desc`}
        onPointerDown={e=>{if(e.button!==0)return;moved.current=false;
          const itemId=e.target.closest?.('[data-item-id]')?.getAttribute('data-item-id');
          const palletId=e.target.closest?.('[data-pmc-index]')?.getAttribute('data-pmc-index');
          if(moveMode && onMoveCargo){const item=placements.find(p=>p.id===itemId);if(!item)return;onSelectItem?.(item.id);const bounds=limitsFor(item);if(!bounds.valid)return;
            const a=project([0,0,0]),b=project([1,0,0]);const rect=e.currentTarget.getBoundingClientRect();const scale=Math.min(rect.width/900,rect.height/510);const vx=(b[0]-a[0])*scale,vy=(b[1]-a[1])*scale;if(vx*vx+vy*vy<.01)return;
            moveOrigins.current[item.id]=item.x;drag.current={x:e.clientX,y:e.clientY,item,bounds,vx,vy};
          }else drag.current={x:e.clientX,y:e.clientY,camera,itemId,palletId};
          setHover(null);setDragging(true);e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={e=>{if(!drag.current)return;const d=drag.current,dx=e.clientX-d.x,dy=e.clientY-d.y;if(Math.abs(dx)+Math.abs(dy)>5)moved.current=true;
          if(d.item){const x=d.item.x+(dx*d.vx+dy*d.vy)/(d.vx*d.vx+d.vy*d.vy);onMoveCargo?.(d.item,Math.max(d.bounds.min,Math.min(d.bounds.max,x)));}
          else setCamera({yaw:d.camera.yaw+dx*.008,pitch:Math.max(.04,Math.min(1.54,d.camera.pitch+dy*.006))});}}
        onPointerUp={e=>{if(!moved.current && drag.current?.itemId)choose(drag.current.itemId);
          else if(!moved.current && drag.current?.palletId != null)onSelectPallet?.(Number(drag.current.palletId));drag.current=null;setDragging(false);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}
        onPointerCancel={()=>{drag.current=null;setDragging(false);}}>
        <title id={`${id}-title`}>{'PMC paleti: 96 × 125 inç / 243,84 × 317,5 cm, '+PMC_CONTOUR_NAME}</title>
        <desc id={`${id}-desc`}>Döndürmek için sürükleyin. Bir yükü seçmek için tıklayın veya Tab ve Enter kullanın. Sarı şeritler dört yandaki 8,5 cm / yaklaşık 3,35 inç boşluğu gösterir. Planlama simülasyonudur.</desc>
        <defs><radialGradient id={`${id}-ground`}><stop offset="0" stopColor="#263a55" stopOpacity=".55"/><stop offset="1" stopColor="#142137" stopOpacity="0"/></radialGradient><marker id={`${id}-arrow`} viewBox="0 0 8 8" refX="4" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 8 0 L 0 4 L 8 8" fill="none" stroke="#8195b1" strokeWidth="1.2"/></marker></defs>
        <ellipse cx="450" cy="378" rx="355" ry="115" fill={`url(#${id}-ground)`}/>
        {sorted.map(f=><polygon key={f.key} data-item-id={f.item?.id} data-pmc-index={f.pallet} points={pts(f.p)} fill={shade(f.color,f.light)} fillOpacity={f.item && selectedPallet!=null && f.item.palletIndex!==selectedPallet ? .84 : 1} stroke={f.item&&f.item===active?'#ffca32':f.item?'#0e1728':f.margin?'#f3c75d':'#9aabc1'} strokeWidth={f.item&&f.item===active?2.3:f.margin ? .5 : .8} strokeLinejoin="round"
          onPointerEnter={f.item?e=>{if(labels&&!drag.current&&e.pointerType!=='touch')setHover(f.item.id);}:undefined}
          onPointerLeave={f.item?()=>setHover(null):undefined}
          onClick={f.item?()=>select(f.item):undefined} className={f.item?'pmc-scene-box':undefined}>{(!f.item||(!labels&&!partMeasures))&&<title>{f.item?`${f.item.name} · ${f.item.id} · ${fmt(f.item.l)} × ${fmt(f.item.w)} × ${fmt(f.item.h)} cm${Number.isFinite(f.item.weight)&&f.item.weight>0?' · '+fmt(f.item.weight)+' kg':''}`:f.margin?'8,5 cm / ≈3,35″ kenar boşluğu':'PMC taban plakası'}</title>}</polygon>)}
        {showContour && indices.map(i=>{
          const contour = contourOutline(mirrorContour);
          const guides = [[highX,H],[shoulderX,H],[lowX,PMC.lowHeight]];
          return <g key={`contour-${i}`} className="pmc-scene-contour">{[row(i)*L,(row(i)+1)*L].map((y,k)=><polyline key={k} points={pts(contour.map(([x,z])=>point(x,y,z)))} />)}{guides.map(([x,z],j)=> <g key={j}>{line(point(x,row(i)*L,z),point(x,(row(i)+1)*L,z),{strokeDasharray:'5 5'})}</g>)}</g>;
        })}
        {indices.map((i,k)=><g key={`label-${i}`} className="pmc-scene-pallet-label">
          <text x={captions[k][0]} y={captions[k][1]} textAnchor="middle">PMC {String(number(i)).padStart(2,'0')}</text>
        </g>)}
        {visible.filter(p=>p.z<heightCut).map(item=>{
          const [x,y]=project(point(item.x+item.w/2,item.y+item.l/2,item.z+Math.min(item.h,heightCut-item.z)));
          return <g key={`select-${item.id}`} data-item-id={item.id} role="button" tabIndex={0}
            aria-label={`${item.name}, ${item.id}, ${fmt(item.l)} × ${fmt(item.w)} × ${fmt(item.h)} santimetre. Seç.`}
            aria-pressed={selectedItemId===item.id} className="pmc-scene-item-label"
            onFocus={()=>setFocus(item.id)} onBlur={()=>setFocus(null)}
            onClick={()=>select(item)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(item.id);}}}
            transform={`translate(${x},${y})`}>
            <circle r="8" fill="transparent"/>
          </g>;
        })}
        {visible.filter(b=>b.overhang).flatMap(b=>{const base=row(b.palletIndex)*L, o=b.overhang, t=(edge,n)=>`${edge} ${fmt(n)} cm / ${fmt(n/2.54)}″`;return [
          o.front>0 && dimension(point(b.x+b.w+12,b.y,b.z+12),point(b.x+b.w+12,base,b.z+12),t('Sol kısa',o.front),`${b.id}-overhang-front`),
          o.rear>0 && dimension(point(b.x+b.w+12,base+L,b.z+12),point(b.x+b.w+12,b.y+b.l,b.z+12),t('Sağ kısa',o.rear),`${b.id}-overhang-rear`),
          o.left>0 && dimension(point(b.x,base+L/2,b.z+b.h+12),point(0,base+L/2,b.z+b.h+12),t('Ön uzun',o.left),`${b.id}-overhang-left`),
          o.right>0 && dimension(point(W,base+L/2,b.z+b.h+12),point(b.x+b.w,base+L/2,b.z+b.h+12),t('Arka uzun',o.right),`${b.id}-overhang-right`)
        ];})}
        {dimension(point(0,first*L-24),point(W,first*L-24),'96″ / 243,84 cm · X','dim-x')}
        {dimension(point(W+22,first*L),point(W+22,(first+1)*L),'125″ / 317,5 cm · Y','dim-y')}
        {camera.pitch<1.4 && dimension(point(highDimX,first*L,0),point(highDimX,first*L,H),'Yüksek kenar\n'+units(H)+' · Z','dim-z')}
        {showContour && camera.pitch<1.4 && <>
          {dimension(point(highX,first*L-24,H+14),point(shoulderX,first*L-24,H+14),'Düz üst\n'+units(PMC.shoulderX),'dim-flat')}
          {dimension(point(lowDimX,first*L-24,0),point(lowDimX,first*L-24,PMC.lowHeight),'Alçak kenar\n'+units(PMC.lowHeight),'dim-low')}
        </>}
        {partMeasures&&<g className="pmc-piece-readings" pointerEvents="none" aria-hidden="true">
          {readings.map(label=><MeasureText key={label.id+'-'+label.text} label={label}/>)}
        </g>}
        {card&&<g className="pmc-focus-label" pointerEvents="none" aria-hidden="true">
          <path d={card.path} fill="none" stroke="#ffca32" strokeWidth="1.8"/>
          <circle cx={card.x} cy={card.y} r="4" fill="#ffda38"/>
          <g transform={`translate(${card.cardX},${card.cardY})`}>
            <rect y="-17" width={card.width} height="34" rx="5" fill="#0c1627" stroke="#8799b2"/>
            <rect x="8" y="-6" width="12" height="12" rx="2" fill={active.color||'#38bdf8'}/>
            <text x="26" y="-2" fill="#f7f9ff" fontWeight="400" fontSize="11"
              textLength={String(active.id).length>15?card.width-34:undefined} lengthAdjust="spacingAndGlyphs">{active.id}</text>
            <text x="26" y="10" fill="#bdccde" fontSize="9" fontWeight="300">PMC {String(number(active.palletIndex)).padStart(2,'0')}</text>
          </g>
        </g>}
        {visible.length>0&&<AxisGuide project={project}/>}
        {!previewMessage && !visible.length && <text x="450" y="474" textAnchor="middle" className="pmc-scene-empty">Yük ekleyin; yerleşimi burada üç boyutlu görün.</text>}
      </svg>
      {inset && <>
        {anchor && <svg className="pmc-inset-leader" width={frame.width} height={frame.height} aria-hidden="true">
          <line x1={anchorX} y1={frame.height/2+(anchor.y-255)*scale}
            x2={insetLeft?insetWidth:frame.width-insetWidth} y2={frame.height*.52} stroke="#ffc239" strokeWidth="1.8"/>
          <circle cx={anchorX} cy={frame.height/2+(anchor.y-255)*scale} r="5" fill="#09182a" stroke="#ffc239" strokeWidth="2"/>
        </svg>}
        <MeasureInset item={selected} sourceRow={sourceRow} left={insetLeft} width={insetWidth} shade={shade} onClose={()=>setDismissed(selected.id)}/>
      </>}
      {previewMessage && <div className="pmc-preview-state" role="status">{previewMessage}</div>}
      <div className="pmc-scene-hint">{moveMode && onMoveCargo?'↔ Yükü sürükleyerek yatay taşı · Kamera sabit':partMeasures?(stalePlan?'Ölçüler için yerleşimi yenileyin':'Yük listesi · u uzunluk · g genişlik · y yükseklik'):'↔ Sürükleyerek döndür · Yüke tıklayarak incele'}</div>
    </div>
    <div className="pmc-scene-legend"><span><i style={{background:'#e5ad36'}}/> 8,5 cm / ≈3,35″ kenar boşluğu</span><span><i className="wire"/> A330F bombeli sağ kontur</span><span>Kullanılabilir taban: 226,84 × 300,5 cm / ≈89,31 × 118,31″</span><span>1 inç = 2,54 cm · ≈ yuvarlanmış dönüşüm</span></div>
    {selected && <div className="pmc-scene-selection" aria-live="polite"><div><i style={{background:sourceRow?.color||selected.color}}/><strong>{selected.id} · {sourceRow?.name??selected.name}</strong>
      {stalePlan?<span>Eski yerleşim</span>:sourceRow&&<button type="button" className="pmc-find-row" onClick={onLocateRow}>Listede göster ↓</button>}
      {sourceRow&&selected.color!==sourceRow.color&&selected.color==='#e15454'&&<span>Geometri uyarısı · kırmızı gösterim</span>}
      </div>
      {sourceRow&&<div><span>Orijinal · U × G × Y</span><b>{sourceRow.length} × {sourceRow.width} × {sourceRow.height} cm</b></div>}
      <div><span>Yerleşim · U × G × Y</span><b>{fmt(selected.l)} × {fmt(selected.w)} × {fmt(selected.h)} cm</b>{sourceRow&&<span>{poseText(selected,sourceRow)}</span>}</div>
      <div className="pmc-local-position">
        <span>PMC {String(number(selected.palletIndex)).padStart(2,'0')} · Palet içi konum (cm)</span>
        <b>Başlangıç · {coordinateText(bounds.start)}</b>
        <b>Bitiş · {coordinateText(bounds.end)}</b>
        <span>X genişlik · Y uzunluk · Z yükseklik</span>
      </div><div><span>{(selected.touchedPallets?.length?selected.touchedPallets:[selected.palletIndex]).map(i=>`PMC ${number(i)}`).join(' + ')}</span>{selected.overhangCm>0 && <b className="pmc-scene-overhang">{fmt(selected.overhangCm)} cm taşma</b>}</div></div>}
    {selectedPallet!=null && visible.some(p=>p.palletIndex!==selectedPallet || p.y<row(selectedPallet)*L || p.y+p.l>(row(selectedPallet)+1)*L) && <p className="pmc-scene-note">Komşu palete taşan yükler tam boylarıyla gösterilir. Plaka dışındaki bölüm kullanılabilir taban değildir.</p>}
  </section>;
}
