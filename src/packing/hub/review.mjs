// Transport only recalculated read-only views. No application store, network,
// or saving paths are imported by the comparison.
import {planShipments,replayProposal} from './plan.mjs';
import {shipmentManifest,record} from '../hub/manifest.mjs';
import {compileFlight} from '../hub/capacity.mjs';
import {labels} from './bridge.mjs';

const colour=s=>/^#[a-f0-9]{6}$/i.test(s)?s:'#79b7e6';
const noWrite={applied:false,transferAllowed:false,operationalApproved:false};
const error=message=>({...noWrite,error:message});
function asView(p){
  const {plan,...view}=p;
  const placements=plan.placements.map(b=>({
    id:b.id,rowId:b.rowId,name:b.name??b.rowId,color:colour(b.color),
    palletIndex:b.palletIndex,x:b.x,y:b.y,z:b.z,w:b.w,l:b.l,h:b.h,weight:b.weight,
    supportIds:b.supportIds,orientationFace:b.orientationFace,
  }));
  return {...view,placements,mirrored:!!plan.config.mirrored};
}
export function reviewRequest(payload){
  try{
    if(!record(payload))return error('Sevkiyat dosyası okunamadı.');
    const {rows,config={},options={}}=payload;
    const r=planShipments(rows,config,options);
    if(r.status==='NEEDS_INPUT')return {...noWrite,status:r.status,reason:r.reason,
      error:labels[r.reason]??'Sevkiyat bilgileri eksik veya tutarsız. Girdileri kontrol edin.'};
    const m=shipmentManifest(rows,config,options);
    const flight=options.flight?compileFlight(m,options.flight):null;
    const groups=m.list.map(g=>({awb:g.awb,destination:g.destination,count:g.count,volumeM3:g.volumeM3,
      netKg:g.netKg,declared:g.declared,colors:[...new Set(g.pieces.map(p=>colour(p.color)))]}));
    for(const p of r.plans)if(!replayProposal(rows,config,options,p).ok)
      return error('Yerleşim yeniden doğrulanamadı. Bu seçenekler gösterilmiyor.');
    const reasons=Object.keys(r.diagnostics.rejected).map(code=>({code,text:labels[code]??'Bir aday denetimi geçmedi.'}));
    return {...r,groups,reasons,plans:r.plans.map(asView),limits:flight?.limits??null,
      existing:flight?.existingMass??null,maxPallets:m.config.maxPallets,
      stops:m.order?[...m.order.keys()]:[],mixedAllowed:options.allowMixedDestinations===true,
      rows:m.rows.map(r=>({name:r.name??r.id,id:r.id,color:colour(r.color),awb:r.awb,destination:r.destination,
        width:r.width,length:r.length,height:r.height,quantity:r.quantity,weight:r.weight,
        stackable:r.stackable,orientationMode:r.orientationMode,allowRotation:r.allowRotation,
        maxStackLoadKg:r.maxStackLoadKg,individual:Object.keys(r.pieceOrientations??{}).length}))};
  }catch{
    return error('Girdi okunamadı. Satırları ve uçuş bilgilerini kontrol edin.');
  }
}
