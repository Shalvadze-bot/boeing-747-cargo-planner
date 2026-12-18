import {EPS} from './spatial.mjs';

export const limitKeys=['maxLayers','maxFloorKgM2','maxContactKgM2'];
export function limitNumber(raw){
  if(raw==null||raw==='')return null;
  if(typeof raw==='number')return raw;
  if(typeof raw!=='string'||!/^\d+(?:[.,]\d+)?$/.test(raw.trim()))return NaN;
  return Number(raw.replace(',','.'));
}
export function stackLimits(config){
  const input=config?.mechanicalLimits;
  if(input==null)return null;
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!limitKeys.includes(k)))
    throw new RangeError('İstif ayarlarını kontrol edin.');
  const parsed={};
  for(const key of limitKeys){
    const value=limitNumber(input[key]);
    if(value==null)continue;
    if(key==='maxLayers'&&(!Number.isSafeInteger(value)||value<1))
      throw new RangeError('Kat sayısı en az 1 olan bir tam sayı olmalı.');
    if(!Number.isFinite(value)||value<0)throw new RangeError('Yüzey yükü sınırı sıfır veya pozitif bir sayı olmalı.');
    parsed[key]=value;
  }
  return Object.keys(parsed).length?parsed:null;
}

// Propagate one extra mass through the existing contact graph, merging
// reconverging paths. Bearing capacity is checked independently by ancestry.
// A probe must never mutate deck state. Only committed boxes update through.
export function loadPath(deck,box,ids,kg,limits){
  const floor=box.z<=EPS;
  let layer=1;
  for(const id of ids)layer=Math.max(layer,deck.links.get(id).layer+1);
  if(layer>limits.maxLayers)return null;
  if(limits.maxFloorKgM2==null&&limits.maxContactKgM2==null)return {};
  const area=box.w*box.l;
  const cap=floor?limits.maxFloorKgM2:limits.maxContactKgM2;
  if(cap!=null&&(kg==null||kg*10000/area>cap+EPS))return null;
  const fractions=new Map();
  for(const id of ids){
    const parent=deck.links.get(id).path;
    const a=parent.box;
    const dx=Math.min(a.x+a.w,box.x+box.w)-Math.max(a.x,box.x);
    const dy=Math.min(a.y+a.l,box.y+box.l)-Math.max(a.y,box.y);
    if(dx<=0||dy<=0)return null;
    const share=dx*dy/area;
    fractions.set(id,(fractions.get(id)??0)+share);
    for(const [key,f] of parent.fractions)fractions.set(key,(fractions.get(key)??0)+share*f);
  }
  for(const [key,share] of fractions){
    const lower=deck.links.get(key).path;
    if(lower.cap!=null&&(kg==null||lower.through==null||
       (lower.through+kg*share)*10000/lower.area>lower.cap+EPS))return null;
  }
  return {fractions,through:kg,area,cap,box};
}
export function commitPath(deck,path,kg){
  if(!path?.fractions)return;
  for(const [key,share] of path.fractions){
    const lower=deck.links.get(key).path;
    lower.through=kg==null||lower.through==null?null:lower.through+kg*share;
  }
}
