import { palletSearchLimit } from './packing/pallet-limit.mjs';
import { strategyOrder } from './pmc-search-strategies.mjs';
import { balanceProfile } from './pmc-long-balance.mjs';
import { PMC, ORIENTATION_MODES } from './pmc-engine.mjs';
import { ALIGNMENTS, prepareItem } from './packing/long-cargo/candidates.mjs';
import { placementBounds, within } from './packing/long-cargo/geometry-bounds.mjs';
import { placementGeometry } from './packing/long-cargo/occupancy.mjs';
import { compareLayouts } from './packing/long-cargo/placement-search.mjs';

export { lateralBounds } from './packing/long-cargo/geometry-bounds.mjs';
export { longCargoCandidates } from './packing/long-cargo/candidates.mjs';

export const TECHNICAL_CHECKS = ['Kapı açıklığı ve kapıdan geçiş','Uçak içinde dönüş ve yerleştirme yolu','Gerçek pozisyon aralıkları ve konturları','Yükün desteği ve sehim/dayanım','Ağırlık merkezi ve devrilme','PMC, pozisyon ve zemin yük limitleri','Bağlama ve operatör onayı'];

function describePlacement(box, requested) {
  if (box.alignment==='manual') return 'Elle yan konum; boyuna konum ve dönüş korundu.';
  if (box.alignment==='high') return 'Yüksek kontur tarafına doğru yerleştirildi; boyuna konum ve dönüş korundu.';
  if (requested==='auto') return 'Otomatik hesap katları birlikte değerlendirdi.';
  return 'Seçilen hizalamaya göre şematik yerleşim yapıldı.';
}

export function runLongCargo(rows,config={},strategy) {
  const result={config:{...config,longCargo:true},positionModel:'INDEPENDENT_SCENARIOS_EQUAL_PITCH_NOT_AIRCRAFT_ALLOCATION',errors:[],warnings:['YALNIZCA TEST / GEOMETRİK ÖNİZLEME — uçuş veya yükleme onayı değildir.',...TECHNICAL_CHECKS.map(s=>s+': teknik bilgi / doğrulama bekliyor.')],placements:[],pallets:[],unplaced:[],summary:{requestedCount:0,placedCount:0,palletCount:0,physicalPmcCount:0,positionCount:0,knownWeightKg:0,unknownWeightCount:0}};
  if(!Array.isArray(rows)||rows.length>100){result.errors.push('En fazla 100 yük satırı.');return result;}
  const count=rows.reduce((s,r)=>s+r.quantity,0);
  if(!Number.isInteger(count)||count>200||rows.some(r=>!Number.isInteger(r.quantity)||r.quantity<1||['width','length','height'].some(k=>!Number.isFinite(r[k])||r[k]<=0||r[k]>10000)||(r.weight!=null&&(!Number.isFinite(r.weight)||r.weight<=0)))){result.errors.push('Geçerli pozitif ölçüler (en fazla 10.000 cm), adet (toplam en fazla 200) ve varsa ağırlık girin.');return result;}
  if(rows.some(r=>(r.orientationMode!=null&&!ORIENTATION_MODES.includes(r.orientationMode)) || (r.pieceOrientations!=null&&(typeof r.pieceOrientations!=='object'||Array.isArray(r.pieceOrientations)||Object.values(r.pieceOrientations).some(v=>!ORIENTATION_MODES.includes(v)))))){result.errors.push('Yön izni geçersiz.');return result;}
  if(new Set(rows.map(r=>r.id)).size!==rows.length){result.errors.push('Yük kimlikleri benzersiz olmalı.');return result;}
  const max=palletSearchLimit(config.maxPallets == null ? null : Number(config.maxPallets));
  if(!Number.isFinite(max)){result.errors.push('Fiziksel PMC sınırı 1–30 olmalı.');return result;}
  if(!['auto',...ALIGNMENTS].includes(config.longCargoAlignment??'auto')){result.errors.push('Yerleşim seçimi geçersiz.');return result;}

  const items=rows.flatMap(row=>Array.from({length:row.quantity},(_,i)=>prepareItem(row,i+1,config,result.warnings,strategy)));
  const alternate=strategyOrder(strategy,item=>item.row);
  const grouped=compareLayouts(alternate?[...items].sort(alternate):items,max,!!config.mirrored,balanceProfile(config.pmcBalance));
  const placed=new Map();
  result.pallets=grouped.pallets.map((pallet,index)=>{
    const parts=pallet.boxes.map(({item,lockX,lockY,...placement})=>{
      const box=placementGeometry(placement);
      const part={...box,id:item.id,rowId:item.row.id,name:item.row.name,color:item.row.color,
        weight:item.row.weight??null,palletIndex:index,touchedPallets:[index],
        localY:box.y,y:box.y+index*PMC.length,overhangCm:Math.max(...Object.values(box.overhang)),
        reviewRequired:true,supportId:box.supportIds.length===1 ? box.supportIds[0] : null,
        candidates:item.candidates.filter(candidate => {
          const bounds=placementBounds(candidate,!!config.mirrored);
          return bounds && within(candidate.x,bounds.x) && within(candidate.y,bounds.y);
        }).map(placementGeometry),
        rationale:describePlacement(box,item.requested),
      };
      placed.set(part.id,part);
      return part;
    });
    const positions=[...pallet.reserved.values()].sort((a,b)=>a.y-b.y || a.x-b.x);
    return {index,items:parts,balance:pallet.balance,positions,positionCount:positions.length,blockedPositions:positions.filter(p=>!p.support)};
  });
  result.placements=items.flatMap(item=>placed.has(item.id)?[placed.get(item.id)]:[]);
  result.unplaced=grouped.unplaced;
  result.summary={
    requestedCount:count,placedCount:result.placements.length,palletCount:result.pallets.length,physicalPmcCount:result.pallets.length,
    positionCount:result.pallets.reduce((n,pallet)=>n+pallet.positionCount,0),
    knownWeightKg:result.placements.reduce((n,part)=>n+(part.weight??0),0),
    unknownWeightCount:result.placements.filter(part=>part.weight===null).length,
    unplacedCount:result.unplaced.length,
  };
  return result;
}
