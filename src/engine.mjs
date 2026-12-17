import {acceptedAircraftAssignment} from './p03/aircraft-gateway.mjs';
import {aircraftSlots, slotLabel} from './aircraft-profile.mjs';
export { SCHEMATIC_AIRCRAFT_RULES as PROFILE } from './profiles/profile-registry.mjs';
import { SCHEMATIC_AIRCRAFT_RULES as PROFILE } from './profiles/profile-registry.mjs';
export const slots=aircraftSlots;
export const initialCargo=[
{id:'PAL-01',name:'Genel kargo',weight:4200,l:300,w:240,h:210,priority:2},
{id:'PAL-02',name:'Elektronik ekipman',weight:3800,l:300,w:240,h:180,priority:2},
{id:'PAL-03',name:'Makine parçaları',weight:5400,l:310,w:240,h:220,priority:3},
{id:'PAL-04',name:'Tekstil ürünleri',weight:2100,l:280,w:230,h:230,priority:1},
{id:'PAL-05',name:'Otomotiv parçaları',weight:4900,l:300,w:240,h:190,priority:2},
{id:'PAL-06',name:'Küçük kargo',weight:1200,l:140,w:140,h:130,priority:1},
{id:'PAL-07',name:'Yedek parçalar',weight:1600,l:150,w:140,h:140,priority:2},
{id:'PAL-08',name:'Ağır yük · limit örneği',weight:7200,l:300,w:240,h:220,priority:1}
];
// Historical example retained for legacy fixtures. The new simulation checks
// per-position gross limits, including loads already on the aircraft.
export const initialPlan={'M07':'PAL-01','M10':'PAL-02'};
export const starterPlan={'M09':'PAL-01','M10':'PAL-02'};
export function footprintOrientation(c,s){
  if(c.l<=s.l&&c.w<=s.w)return 'aligned';
  if(c.w<=s.l&&c.l<=s.w)return 'turned';
  return null;
}
export const fit=(c,s)=>c.weight<=s.max&&c.h<=s.h&&footprintOrientation(c,s)!==null&&(!c.pmc||acceptedAircraftAssignment(c,s).permitted);
export function stats(plan,cargo){let weight=0,moment=0,left=0,right=0;const zones={Ön:0,Arka:0}; for(const [sid,id]of Object.entries(plan)){const s=slots.find(s=>s.id===sid),c=cargo.find(c=>c.id===id);if(!s||!c)continue;weight+=c.weight;moment+=c.weight*s.x;zones[s.zone]+=c.weight;if(s.side!==1)left+=s.side===null?c.weight/2:c.weight;if(s.side!==0)right+=s.side===null?c.weight/2:c.weight;}return{weight,center:weight?moment/weight:.5,side:weight?Math.abs(left-right)/weight:0,left,right,zones,count:Object.keys(plan).length};}
export function violations(plan,cargo,includeBalance=true){let errors=[],seen=new Set();for(const [sid,id]of Object.entries(plan)){const s=slots.find(s=>s.id===sid),c=cargo.find(c=>c.id===id);if(!s||!c){errors.push('Bilinmeyen yük veya pozisyon.');continue;}if(seen.has(id))errors.push(id+' iki kez yerleştirilemez.');seen.add(id);if(!fit(c,s))errors.push(id+': '+slotLabel(sid)+' için ağırlık, ölçü veya bağımsız hedef geometri doğrulaması sağlanmıyor.');}const st=stats(plan,cargo);if(st.weight>PROFILE.total)errors.push('Toplam örnek yük limiti aşılıyor.');for(const z of ['Ön','Arka'])if(st.zones[z]>PROFILE.zone)errors.push(z+' bölge yük limiti aşılıyor.');if(includeBalance&&st.weight){if(st.center<PROFILE.centerMin||st.center>PROFILE.centerMax)errors.push('Boyuna yük merkezi örnek hedef aralığın dışında.');if(st.side>PROFILE.sideMax)errors.push('Sol–sağ yük farkı örnek sınırın üzerinde.');}return errors;}
export function place(plan,cargo,id,sid){const s=slots.find(s=>s.id===sid),c=cargo.find(c=>c.id===id);if(!s||!c)return{error:'Yük ve pozisyon seçin.'};if(plan[sid]&&plan[sid]!==id)return{error:'Bu pozisyon dolu. Önce mevcut paleti kaldırın.'};const next=Object.fromEntries(Object.entries(plan).filter(([k,v])=>v!==id));next[sid]=id;const errors=violations(next,cargo,false);return errors.length?{error:errors[0]}:{plan:next};}
export function optimize(cargo,plan,locked=[]){const base=Object.fromEntries(Object.entries(plan).filter(([sid])=>locked.includes(sid)));if(violations(base,cargo,false).length)return{error:'Sabitlenen yerleşimler örnek limitlerle uyumlu değil.'};const ids=new Set(Object.values(base));const queue=cargo.filter(c=>!ids.has(c.id)).sort((a,b)=>b.priority-a.priority||b.weight-a.weight);let beam=[base];const score=p=>{const st=stats(p,cargo);return Object.values(p).reduce((s,id)=>s+cargo.find(c=>c.id===id).priority*1e6,0)+st.count*100000+st.weight-50000*Math.abs(st.center-.5)-30000*st.side;};for(const c of queue){let next=[];for(const p of beam){next.push(p);for(const s of slots){if(p[s.id]||!fit(c,s))continue;const q={...p,[s.id]:c.id};if(!violations(q,cargo,false).length)next.push(q);}}beam=next.sort((a,b)=>score(b)-score(a)).slice(0,140);}const valid=beam.filter(p=>!violations(p,cargo,true).length).sort((a,b)=>score(b)-score(a));if(!valid.length)return{error:'Sabitlenen paletlerle örnek denge sınırlarını sağlayan bir plan bulunamadı.'};const best=valid[0];return{plan:best,unplaced:cargo.filter(c=>!Object.values(best).includes(c.id)).map(c=>({id:c.id,reason:slots.some(s=>fit(c,s))?'Kapasite, sabitleme veya denge kısıtları nedeniyle bu aramada yer bulunamadı.':'Hiçbir örnek pozisyonun ağırlık / ölçü limitine uymuyor.'}))};}
