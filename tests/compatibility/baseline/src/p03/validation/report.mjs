import {canonicalHash} from '../geometry/profile-registry.mjs';
export const rank={NOT_APPLICABLE:0,PASS:1,UNKNOWN:2,FAIL:3};
export function worst(statuses){return statuses.reduce((a,b)=>rank[b]>rank[a]?b:a,'NOT_APPLICABLE')}
export const labels=['Veri ve parça kimliği','Ölçü ve yön','Palet tabanı','3D çarpışma','İstif ve taban desteği','Kenar ve donanım','Bombeli kontur','Hedef uçak konumu','Taşma ve komşu konum','Operasyonel uygunluk'];
export const code=n=>'C'+String(n).padStart(2,'0');
export function record(n,status,reasonCode,message,p=null,details={}){
 return {checkId:code(n),status,scope:p?'placement':'plan',reasonCode,message,affectedCargoIds:p?[p.id]:[],affectedPalletIds:p?[p.palletId]:[],actualValue:null,requiredValue:null,signedMargin:null,unit:null,sourceReference:'P03 V2 §10 '+code(n),...details};
}
export function summaries(findings){
 return labels.map((name,i)=>{
   const set=findings.filter(f=>f.checkId===code(i+1)), status=worst(set.map(f=>f.status));
   const lead=set.find(f=>f.status===status)??record(i+1,'NOT_APPLICABLE','NO_SUBJECT','Uygulanacak kayıt yok.');
   const margins=set.map(f=>f.signedMargin).filter(Number.isFinite);
   return {...lead,name,scope:'plan',affectedCargoIds:[...new Set(set.flatMap(f=>f.affectedCargoIds))],affectedPalletIds:[...new Set(set.flatMap(f=>f.affectedPalletIds))],signedMargin:margins.length?Math.min(...margins):null,findings:set};
 });
}
// Type tagging keeps malformed input distinct from null and from literal strings in the audit hash.
function signature(v){
 if(Array.isArray(v))return ['array',v.map(signature)];
 if(v&&typeof v==='object')return ['object',Object.keys(v).sort().map(k=>[k,signature(v[k])])];
 return [typeof v,typeof v==='number'&&!Number.isFinite(v)?String(v):v??null];
}
export function fingerprints(input){
 const {rows,placements,unplaced,held,...config}=input??{};
 return {inputHash:canonicalHash(signature(rows)),placementHash:canonicalHash(signature({placements,unplaced,held})),configurationHash:canonicalHash(signature(config))};
}
export const dependencies=['G01–G12 açık veya kısmi (G05/G06 kısmi)','P01–P06 açık','SBS ara basamakları ve omuz koordinatları','Boyuna uygulanabilirlik ve arka kesit','RR 2150 / 2200 mm','Çizim datumu ve fiziksel destek kotu','Donanım, ölçüm toleransı ve 85 mm kontrollü referansı','ZX-11 operasyonel eşdeğerliği ve yüklü palet dönüş izni','Mukavemet, yük aktarımı, stabilite, bağlama, paketlenmiş zarf, uçak açıklığı, yükleme yolu, ağırlık-denge, kontrollü operatör talimatları'];
