import {edgeLabel,measurements} from './part-measures.mjs';
import {X} from '@phosphor-icons/react';

export function MeasureText({label}){
  const {x,y,angle,text,size=16}=label;
  return <text className="pmc-edge-reading" transform={`translate(${x} ${y}) rotate(${angle})`}
    fontSize={size * 0.72} textAnchor="middle" dy=".34em">{text}</text>;
}

// Schematic: reserve a readable length even for a very thin package.
export function MeasureInset({item,sourceRow,left:onLeft,width,shade,onClose}){
  const color=item.color||'#38bdf8',names=measurements(item,sourceRow);
  if(!names)return null;
  const ratio=item.w/(item.w+item.l);
  const w=104+42*ratio,l=250-w,h=88+19*item.h/Math.max(item.w,item.l,item.h);
  const corner=[15+w,101],left=[15,65],right=[265,55],back=[15+l,19];
  const down=([x,y])=>[x,y+h];
  const face=(p,light)=><polygon points={p.map(a=>a.join(',')).join(' ')} fill={shade(color,light)} stroke="#08182a" strokeWidth="2"/>;
  return <aside style={{width}} className={'pmc-measure-inset'+(onLeft?' is-left':'')} aria-label="Parça ölçüleri yakın görünümü">
    <header><i style={{background:color}}/><strong title={item.id}>{item.id}</strong><span>Yakın görünüm</span>
      <button type="button" onClick={onClose} aria-label="Yakın görünümü kapat"><X size={17}/></button>
    </header>
    <svg viewBox="0 0 280 222" role="img" aria-label={item.name+' · '+names.join(' · ')}>
      {face([left,corner,down(corner),down(left)],.87)}
      {face([corner,right,down(right),down(corner)],.7)}
      {face([left,back,right,corner],1.15)}
      {[left,right,down(corner)].map((p,i)=>{
        const label=edgeLabel(corner,p,names[i]);
        return <MeasureText key={i} label={{...label,size:Math.min(16,145/names[i].length)}}/>;
      })}
    </svg>
  </aside>;
}
