import {PMC_DECK_MM} from '../../profiles/profile-registry.mjs';
export const SBS=Object.freeze(['AB','BC','CE','EF','FH','HJ','JK','KM','MP'].flatMap(g=>[g+'L',g+'R']));
export function rotate180(box,width=PMC_DECK_MM.nominal.width,length=PMC_DECK_MM.nominal.length){
  return {...box,x:width-(box.x+box.w),y:length-(box.y+box.l)};
}
