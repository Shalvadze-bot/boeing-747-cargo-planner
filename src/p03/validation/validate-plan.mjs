import {getProfile} from '../geometry/profile-registry.mjs';
import {minimumRoof} from '../geometry/contour.mjs';
import {EPS,validBox,margins,intersection,support} from '../geometry/box.mjs';
import {targetAssessment} from './aircraft-position.mjs';
import {verticalSafetyBuffer,simulatedTop} from '../geometry/vertical-policy.mjs';
import {safeList,ledger,orientation} from './manifest.mjs';
import {record,summaries,worst,dependencies,fingerprints} from './report.mjs';
const geometryCodes=new Set(['C01','C02','C03','C04','C05','C07','C09']);
const passMargin=m=>m>=-EPS?'PASS':'FAIL';
function assess(input){
 const [rows,pallets,placements,unplaced,held]=['rows','pallets','placements','unplaced','held'].map(k=>safeList(input[k]));
 const audit=ledger(input,rows,pallets,placements,unplaced,held);
 const candidate=Number.isInteger(input.profileRevision)?getProfile(input.profileId,input.profileRevision):null;
 const profile=candidate&&((input.profileHash===undefined&&!input.historical)||input.profileHash===candidate.hash)?candidate:null;
 const d=profile?.deck, standard=input.mode===undefined||input.mode==='standard';
 const findings=[...audit.findings],valid=placements.filter(validBox);
 const states=new Map(),lower=[];
 for(const p of [...valid].sort((a,b)=>a.z-b.z)){
  const r=audit.catalog.get(p.rowId), deck=audit.decks.get(p.palletId);
  const [orientationStatus,orientationMessage]=orientation(p,r);
  findings.push(record(2,orientationStatus,'ORIENTATION_'+orientationStatus,orientationMessage,p));
  const edges=d?margins(p,d):null;
  const edge=edges?Math.min(...Object.values(edges)):null;
  const edgeStatus=standard&&edges?passMargin(edge):'UNKNOWN';
  findings.push(record(3,edgeStatus,'FOOTPRINT_'+edgeStatus,'Dört kenarda kullanılabilir taban sınırı.',p,{actualValue:edges,signedMargin:edge,requiredValue:0,unit:'mm'}));
  const sup=support(p,lower,states,audit.catalog);
  states.set(p,sup.status);lower.push(p);
  const supportStatus=!standard&&sup.status==='FAIL'&&p.z>=0?'UNKNOWN':sup.status;
  findings.push(record(5,supportStatus,'SUPPORT_'+supportStatus,'Palet yüzeyine kadar geometrik destek ve istif izni.',p,{actualValue:sup,requiredValue:{coverage:1},unit:'fraction'}));
  findings.push(record(6,edgeStatus,'EDGE_POLICY','Dört kenarda 85 mm simülasyon kuralı.',p,{actualValue:edges,signedMargin:edge,unit:'mm',requiredValue:0}));
  const longitudinal=profile?.longitudinal?.rangeMm;
  const withinLength=longitudinal&&p.y>=longitudinal[0]-EPS&&p.y+p.l<=longitudinal[1]+EPS;
  const roof=withinLength&&profile&&typeof deck?.mirrored==='boolean'?minimumRoof(profile,p.x,p.w,deck.mirrored):null;
  const margin=Number.isFinite(roof)?roof-simulatedTop(p):null;
  findings.push(record(7,margin===null?'UNKNOWN':passMargin(margin),margin===null?'ROOF_UNRESOLVED':margin< -EPS?'ABOVE_ROOF':'UNDER_ROOF',margin===null?'Profil, yön veya boyuna kapsam çözümlenemedi.':'Yükün üst yüzü ile en alçak tavan arasındaki düşey açıklık.',p,{actualValue:{roofMinimum:roof,top:p.z+p.h},signedMargin:margin,requiredValue:0,unit:'mm'}));
  const regions=[];
  if(d){
   if(p.y<0)regions.push({side:'front',from:p.y,to:Math.min(0,p.y+p.l)});
   if(p.y+p.l>d.length)regions.push({side:'rear',from:Math.max(d.length,p.y),to:p.y+p.l});
   if(p.x<0||p.x+p.w>d.width)regions.push({side:'lateral',from:p.x,to:p.x+p.w});
  }
  findings.push(record(9,standard?edgeStatus:'UNKNOWN',standard?'STANDARD_EDGE':'LONG_RESEARCH',standard?'Standart palet ayak izi.':'Komşu alan rezervasyonu ve taşma izni bilinmiyor.',p,{actualValue:{regions,adjacentPalletIds:p.adjacentPalletIds??[],originPalletId:p.palletId},affectedPalletIds:[p.palletId,...(Array.isArray(p.adjacentPalletIds)?p.adjacentPalletIds:[])]}));
 }
 if(valid.length)findings.push(record(4,'PASS','NO_VOLUME_CONFLICT','Aynı palet üzerindeki kutular karşılaştırıldı.'));
 for(let i=0;i<valid.length;i++)for(let j=i+1;j<valid.length;j++){
  const a=valid[i],b=valid[j];if(standard&&a.palletId!==b.palletId)continue;
  const globalBox=p=>({...p,y:p.y+(pallets.findIndex(d=>d.id===p.palletId))*profile.deck.length});
  const hit=intersection(!standard&&profile?globalBox(a):a,!standard&&profile?globalBox(b):b);
  if(hit.type==='separation')continue;
  findings.push(record(4,hit.type==='collision'?'FAIL':'PASS',hit.type.toUpperCase(),{collision:'Hacimsel çakışma.',face:'Yüzey teması.',edge:'Kenar teması.',corner:'Köşe teması.'}[hit.type],a,{affectedCargoIds:[a.id,b.id],actualValue:hit,unit:'mm'}));
 }
 if(!standard&&valid.length)findings.push(record(4,'UNKNOWN','ADJACENT_SEPARATION_UNKNOWN','Başlangıç paletleri farklı uzun yükler için komşu hacim denetimi bilinmiyor.'));
 if(!placements.length)findings.push(record(7,'UNKNOWN','EMPTY_PALLET','Yerleşmiş parça yok.'));
 findings.push(record(6,'UNKNOWN','HARDWARE_UNKNOWN','Ray, kilit, net donanımı ve fiziksel ölçüm toleransı bilinmiyor.'));
 findings.push(record(10,'UNKNOWN','OPERATIONAL_UNVERIFIED','Mekanik ve operasyonel uygunluk doğrulanmadı.',null,{actualValue:dependencies.slice(-1)}));
 const checks=summaries(findings);
 const planStatus=worst(checks.filter(c=>geometryCodes.has(c.checkId)).map(c=>c.status));
 const geometryStatus=planStatus==='PASS'&&!placements.length?'UNKNOWN':planStatus;
 const forPiece=p=>findings.filter(f=>f.affectedCargoIds.includes(p.id));
 const placementReports=placements.map(p=>({id:p.id,palletId:p.palletId,sourcePlacement:{...p},checks:forPiece(p),simulationGeometryStatus:worst(forPiece(p).filter(c=>geometryCodes.has(c.checkId)).map(c=>c.status))}));
 const palletReports=pallets.map(p=>{
  const pieces=placementReports.filter(q=>q.palletId===p.id);
  return {id:p.id,mirrored:p.mirrored,placedCount:pieces.length,simulationGeometryStatus:pieces.length?worst(pieces.map(q=>q.simulationGeometryStatus)):'UNKNOWN',checks:summaries(findings.filter(f=>f.affectedPalletIds.includes(p.id)))};
 });
 return {validatorVersion:'2.0.0',schemaVersion:2,profileId:input.profileId??null,profileRevision:input.profileRevision??null,profileHash:profile?.hash??null,requestedProfileHash:input.profileHash??null,profileStatus:profile?'PASS':'UNKNOWN',...fingerprints(input),engineId:input.engineId??'manual',engineVersion:input.engineVersion??null,scenarioId:input.scenarioId??null,simulationGeometryStatus:geometryStatus,actualAircraftGeometryStatus:'UNKNOWN',mechanicalStatus:'UNKNOWN',operationalStatus:'UNKNOWN',operationalApproved:false,completeness:checks[0].status==='FAIL'?'INVALID':!audit.requested?'EMPTY':audit.placed===audit.requested?'COMPLETE':'PARTIAL',requestedCount:audit.requested,placedCount:audit.placed,unplacedCount:unplaced.length,heldCount:held.length,freshnessStatus:'CURRENT',verticalSafetyBuffer,assumptions:['Simülasyon referansı, kargo destek koordinatları, mm','Aktif eğri boyuna sabit varsayılır.','Tam alan desteği, yüzey teması serbest.'],unresolvedDependencies:[...dependencies],checks,palletReports,placementReports};
}
export function validatePlan(value){
 const input=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
 const report=assess(input), t=input.target?targetAssessment(input,report,assess):null;
 report.targetReport=t;
 const f=record(8,t?.status??'UNKNOWN',t?'TARGET_'+t.status:'TARGET_UNSPECIFIED',t?'Hedef konumda bağımsız simülasyon.':'Hedef konum belirtilmedi.',null,{scope:'aircraft-position',actualValue:t?{positionId:t.positionId,rotation:t.rotation,disposition:t.disposition,rotationPermissionStatus:t.rotationPermissionStatus,actualAircraftGeometryStatus:'UNKNOWN',rrCandidatesMm:t.rrCandidatesMm}:null,signedMargin:t?.signedMargin??null,unit:'mm',affectedPalletIds:t?[t.palletId]:[],affectedCargoIds:t?.checks.flatMap(c=>c.findings.filter(f=>f.status==='FAIL').flatMap(f=>f.affectedCargoIds)).filter((id,i,a)=>a.indexOf(id)===i)??[]});
 report.checks[7]={...f,name:report.checks[7].name,findings:[f]};
 return report;
}
