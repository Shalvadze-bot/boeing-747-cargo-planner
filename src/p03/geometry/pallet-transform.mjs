export const SBS=Object.freeze(['AB','BC','CE','EF','FH','HJ','JK','KM','MP'].flatMap(g=>[g+'L',g+'R']));
export function rotate180(box,width=2438.4,length=3175){
  return {...box,x:width-(box.x+box.w),y:length-(box.y+box.l)};
}
