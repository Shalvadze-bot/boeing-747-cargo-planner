// Public synthetic fixtures only. No names or geometry from saved manifests.
const config={mirrored:false,maxPallets:null,allowOverhang:false,maxOverhangCm:null,minOverhangHeightCm:null};
function fixture(label,spec,extra={},props={}){
  const rows=spec.map(([length,width,height,quantity,weight],i)=>({
    id:'R'+i,name:'Test '+i,length,width,height,quantity,weight,stackable:true,
    orientationMode:'all',allowRotation:true,color:'#aabbcc',...props
  }));
  return {label,rows,config:{...config,...extra}};
}
const upright={orientationMode:'upright',allowRotation:false};
export const samples={
  rotate:fixture('Yön izinleri',[[135,70,130,2,120],[90,65,180,3,50]]),
  mixed:fixture('Karma yük',[[230,150,110,4,null],[135,115,110,8,null],[230,60,150,3,null],
    [230,135,80,5,null],[230,150,130,3,null],[230,180,70,3,null],[230,147,95,6,null],
    [230,180,140,4,null],[230,45,150,3,null],[230,90,150,1,null]]),
  mirrored:fixture('Ters kontur',[[90,90,65,6,180],[95,80,70,4,82],[110,85,55,4,55]],{mirrored:true}),
  layer:fixture('En fazla iki kat',[[250,170,50,3,425]],{mechanicalLimits:{maxLayers:2}},upright),
  contact:fixture('Temas yükü sınırı',[[250,170,50,3,425]],{mechanicalLimits:{maxContactKgM2:99}},upright),
  floor:fixture('Taban yükü sınırı',[[250,170,50,3,425]],{mechanicalLimits:{maxFloorKgM2:200}},upright)
};
