import {example} from './scenario.mjs';
import {generate} from './probe.mjs';
import {DEFAULT_CONFIG} from '../../src/pmc-engine.mjs';
import {scenario} from './scenarios.mjs';

export const shipmentCases=['destinasyon','tek-awb','yeniden','konum','iki-guverte','iki-durak','destek','karma'];

export const demos=Object.freeze([
  ['kutular','Mor ve turuncu kutular'],
  ['mor','5 mor kutu · yön serbest'],['mor-dik','5 mor kutu · dik kalsın'],
  ['tek-palet','13 parça, iki palet sınırı'],
  ['dar-alan','Bir palet sınırı'],['eps','Yükseklik farkı'],['uzun','460 cm uzun yük'],['ucak','İki palet ve dönüş izni'],
  ['destinasyon','AWB ve destinasyon'],['tek-awb','Tek AWB, iki palet'],['yeniden','Uçağa göre yeniden paletleme'],
  ['konum','Konum başına brüt sınırı'],['iki-guverte','Örnek alt güverte'],['iki-durak','İki durak'],['destek','Mor kasalar ve üst yük'],['karma','Karışık destinasyon'],
]);
const colours=['#4bb5f7','#fb9a57','#a98bf5','#50d2ad','#ee759d','#e1cb57','#78a7ff'];
function row(id,name,width,length,height,weight,stackable,quantity=1) {
  return {id,name,width,length,height,weight,stackable,quantity,allowRotation:false,orientationMode:'upright'};
}
export function demo(key) {
  if(shipmentCases.includes(key)){
    const s=scenario(key);
    return {rows:s.rows,config:{...s.config,shipmentStudy:s.options}};
  }
  let rows=example(),config={};
  if(key==='mor'||key==='mor-dik') {
    const purple=rows.find(r=>r.id==='c');
    rows=[{...purple,quantity:5,orientationMode:key==='mor'?'all':'upright'}];
  }
  if(key==='tek-palet'||key==='dar-alan')({rows,config}=generate(key==='tek-palet'?22:30));
  if(key==='eps') {
    rows=[row('a','Yüksek taban',100,270,80,120,true),row('b','Alçak taban',100,270,60,90,true),
      row('c','Üst parça',200,230,30,20,false)];
    config.maxPallets=1;
  }
  if(key==='uzun') {
    rows=[row('a','Uzun parça',75,460,60,500,false)];
    config.longCargo=true;
  }
  if(key==='ucak')rows=[row('a','Yüksek kasa',160,245,185,1510,false,2)];
  return {config:{...DEFAULT_CONFIG,...config},rows:rows.map((r,i)=>({...r,color:r.color??colours[i%colours.length]}))};
}

// Synthetic stock and gross declarations apply solely to the exact demo.
// Editing any input revokes them, including the permission to turn a PMC.
export function demoOptions(key,plan) {
  const d=demo(key);
  if(JSON.stringify(plan.validationOrigin?.rows)!==JSON.stringify(d.rows)||
    JSON.stringify(plan.validationOrigin?.configuration)!==JSON.stringify(d.config))return {};
  if(key==='mor'||key==='mor-dik')return {notice:key==='mor'?
    'Beş kutu da yan yatırılabilir. Motor taban yüzeyini otomatik seçti.':
    'Beş kutunun da dik kalma kuralı var. Yalnızca tabanda dönüş serbest.'};
  if(key==='ucak')return {aircraft:{manifest:new Map([[0,{grossKg:1600}],[1,{grossKg:1600}]]),
    rotationPermission:'allowed'},notice:'Bu örnekte palet başına 1.600 kg brüt ve paleti 180° çevirme izni varsayıldı.'};
  if(key==='eps')return {eps:{densityKgM3:20,stock:[{id:'A',w:100,l:250,h:25,quantity:1}]},
    notice:'Bu örnekte EPS yoğunluğu 20 kg/m³ ve stok 100 × 250 × 25 cm varsayıldı.'};
  return {};
}
