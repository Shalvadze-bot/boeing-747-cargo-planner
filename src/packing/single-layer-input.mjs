import { cmToMm } from '../geometry/coordinates.mjs';
import { ORIENTATION_MODES } from '../geometry/validate-placement.mjs';

export const stableId = (a,b) => a<b ? -1 : a>b ? 1 : 0;
const positive = value => Number.isFinite(value)&&value>0;

/** An upright placement is explicit in research. Unknown yaw permits no turn. */
export function singleLayerInput(rows) {
  const pieces=[], held=[], errors=[], ids=new Set();
  if (!Array.isArray(rows) || rows.length>100) return {pieces,held,errors:['En fazla 100 yük satırı girin.'],requested:0};
  let requested=0;
  for (const row of rows) {
    if (!row || typeof row.id!=='string' || !row.id.trim() || ids.has(row.id) ||
        ![row.width,row.length,row.height].every(positive) ||
        !Number.isInteger(row.quantity) || row.quantity<1 || requested+row.quantity>200 ||
        (row.weight!=null&&!positive(row.weight)) ||
        (row.allowRotation!=null&&typeof row.allowRotation!=='boolean') ||
        (row.stackable!=null&&typeof row.stackable!=='boolean') ||
        (row.orientationMode!=null&&!ORIENTATION_MODES.includes(row.orientationMode)) ||
        (row.pieceOrientations!=null&&(typeof row.pieceOrientations!=='object'||Array.isArray(row.pieceOrientations)||
          Object.entries(row.pieceOrientations).some(([key,mode])=>!/^\d+$/.test(key)||+key<1||+key>200||!ORIENTATION_MODES.includes(mode))))) {
      errors.push('Yük kimliği, adet, ölçü, ağırlık veya yön kaydı geçersiz.');
      continue;
    }
    ids.add(row.id);
    requested+=row.quantity;
    const [w,l,h]=[row.width,row.length,row.height].map(cmToMm);
    const orientations=[{w,l,h,yaw:0}];
    if (row.allowRotation===true && w!==l) orientations.push({w:l,l:w,h,yaw:90});
    for(let ordinal=1;ordinal<=row.quantity;ordinal++) {
      const id=row.id+':'+ordinal;
      const mode=row.pieceOrientations?.[ordinal]??row.orientationMode;
      if (mode==null) {
        held.push({id,rowId:row.id,name:row.name??row.id,quantity:1,disposition:'HELD',reason:'Dik yerleştirme izni bilinmiyor.'});
      } else {
        pieces.push({id,row,ordinal,orientations,w,l,h,area:w*l,volume:w*l*h});
      }
    }
  }
  return {pieces,held,errors,requested};
}
