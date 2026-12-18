import {stackLimits} from './stack-limits.mjs';
import {PMC} from '../../pmc-engine.mjs';
import {roofRange} from './mep.mjs';
import {EPS} from './spatial.mjs';

const cm=n=>Number(n.toFixed(3)).toString().replace('.',',')+' cm';

// Axis-aligned, standard PMC only. On a monotonically narrowing profile,
// lifting a box cannot rescue a face that fails on an empty deck.
export function emptyDeckIssue(piece){
  const longest=Math.max(piece.item.width,piece.item.height,piece.item.length);
  const limit=Math.max(PMC.usableWidth,PMC.usableLength,PMC.maxHeight);
  if(longest>limit+EPS)
    return cm(longest)+' kenar, taşmasız PMC’de en uzun kullanılabilir ekseni ('+cm(limit)+') aşıyor.';
  const fits=piece.faces.filter(f=>f.l<=PMC.usableLength+EPS&&f.w<=PMC.usableWidth+EPS&&f.h<=PMC.maxHeight+EPS);
  if(!fits.length)return 'İzinli yönlerin hiçbiri boş paletin en, boy ve yükseklik sınırlarına sığmıyor.';
  if(!fits.some(f=>{
    const range=roofRange(f.h);
    return range&&f.w<=range.right-range.left+EPS;
  }))return 'İzinli yönlerde kutunun üst kenarı boş PMC konturunu aşıyor.';
  return null;
}

export function explainMissing(piece,issue,basis,config,plan,limited,locked){
  if(issue)return issue;
  const {maxGross,tare}=basis.input;
  if(maxGross!=null){
    if(piece.kg==null)return 'Brüt ağırlık sınırı etkin. Parça ağırlığı bilinmediği için sınır kontrol edilemiyor.';
    if(piece.kg+(tare??0)>maxGross+EPS)return 'Parça ve palet darası toplamı brüt ağırlık sınırını aşıyor.';
  }
  const limits=stackLimits(config);
  if(limits?.maxFloorKgM2!=null&&piece.kg==null)
    return 'Taban yükü sınırı için parça ağırlığı gerekli.';
  const hints=[];
  if(limits){
    if(limits.maxLayers!=null)hints.push('Kat sınırı '+limits.maxLayers+'.');
    if(limits.maxFloorKgM2!=null)hints.push('Taban sınırı '+limits.maxFloorKgM2+' kg/m².');
    if(limits.maxContactKgM2!=null)hints.push('Temas sınırı '+limits.maxContactKgM2+' kg/m².');
  }
  if(config.maxPallets!=null&&plan.pallets.length>=config.maxPallets)hints.push('Palet sınırına ulaşıldı.');
  if(locked)hints.push('Kilitli konumlar korundu.');
  if(limited)hints.push('Arama işlem sınırına ulaştı.');
  return [limits?'Girilen sınırlarla uygun yer bulunamadı.':'Boş palete sığabiliyor. Bu planda uygun yer bulunamadı.',...hints].join(' ');
}
