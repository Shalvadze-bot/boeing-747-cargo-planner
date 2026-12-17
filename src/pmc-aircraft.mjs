import {fingerprints} from './p03/validation/report.mjs';
import {evaluateCandidate,placementHash} from './p03/candidate-gateway.mjs';
import {recordAircraftCandidates,acceptedAircraftAssignment} from './p03/aircraft-gateway.mjs';
import {PMC_DECK_MM} from './profiles/profile-registry.mjs';
import {PMC} from './pmc-engine.mjs';
import {balanceIncomingPallets} from './balanced-transfer.mjs';
import {shipmentManifest,verifyShipmentPlan} from './packing/hub/manifest.mjs';

export function preparePmcTransfer(result,originalRows=result?.validationOrigin?.rows,currentConfiguration=result?.validationOrigin?.configuration) {
  if (result?.config?.longCargo) throw new Error('Uzun yük test senaryosu gerçek uçak pozisyonlarına aktarılmaz; teknik eşleme ve doğrulama bekleniyor.');
  if (!result || result.errors?.length || !result.placements?.length) throw new Error('Önce geçerli bir PMC yerleşimi hesaplayın.');
  if (result.placements.some(p => p.overhangCm > 0 || p.touchedPallets?.length > 1)) throw new Error('Komşu palete taşan yükler bağımsız uçak pozisyonlarına aktarılamaz. Taşmayı kapatıp yeniden hesaplayın.');
  const evaluation=evaluateCandidate({originalRows,result,currentConfiguration,action:'export'});
  if(!evaluation.permitted)throw new Error('PMC doğrulaması aktarımı engelledi: '+evaluation.blockingReasons.join(', '));
  if(originalRows?.some(r=>r.awb||r.destination||r.awbPieces!=null)){
    try{
      verifyShipmentPlan(shipmentManifest(originalRows,currentConfiguration),result,[],
        {allowMixedDestinations:currentConfiguration?.allowMixedDestinations===true});
    }catch{throw new Error('AWB bütünlüğü ve varışlar doğrulanamadı. Aktarım yapılmadı.');}
  }
  return result.pallets.filter(p => p.items.length).map(p => ({
    index:p.index, knownWeight:p.items.reduce((sum,item)=>sum+(item.weight??0),0),
    unknownWeight:p.items.some(item=>item.weight==null),
    items:p.items.map(item=>({...item,y:item.y-p.index*PMC.length})),
    height:Math.max(1,...p.items.map(item=>item.z+item.h)),
  }));
}

// Each imported PMC keeps only its own boxes plus the original rows needed to
// identify them. Other physical IDs in those rows are explicitly accounted as
// held outside this derived pallet scope. Full-plan admission runs first above.
// This avoids duplicating a 200-piece source plan in every imported PMC.
function palletSource(result,originalRows,currentConfiguration,index){
  const placements=result.placements.filter(p=>p.palletIndex===index);
  const rowIds=new Set(placements.map(p=>p.rowId)),ids=new Set(placements.map(p=>p.id));
  const rows=originalRows.filter(r=>rowIds.has(r.id));
  const held=rows.flatMap(r=>Array.from({length:Number(r.quantity)},(_,i)=>({id:r.id+':'+(i+1),rowId:r.id,disposition:'HELD',reason:'Kaynak planda; bu türetilmiş PMC kapsamı dışında.'}))).filter(p=>!ids.has(p.id));
  const origin={...result.validationOrigin,rows};
  const derived={...result,placements,pallets:result.pallets.filter(p=>p.index===index),unplaced:held,held:[],summary:{requestedCount:rows.reduce((n,r)=>n+Number(r.quantity),0),placedCount:placements.length,unplacedCount:held.length,palletCount:1},validationOrigin:origin};
  return structuredClone({rows,result:derived,configuration:currentConfiguration,scope:'DERIVED_SINGLE_PALLET',
    parentManifestHash:fingerprints({rows:result.validationOrigin.rows}).inputHash,parentPlacementHash:fingerprints({placements:result.placements}).placementHash});
}

export function preparePmcBatch({cargo,result,weights,originalRows=result?.validationOrigin?.rows,currentConfiguration=result?.validationOrigin?.configuration,rotationPermission='unknown'}) {
  const pallets=preparePmcTransfer(result,originalRows,currentConfiguration);
  const sourceKey=placementHash(fingerprints({configuration:result.config,placements:result.placements}));
  if(cargo.some(item=>item.pmc?.sourceKey===sourceKey||item.pmc?.sourceKey===JSON.stringify({config:result.config,placements:result.placements}))) throw new Error('Bu PMC hesaplaması zaten uçak yük listesinde. Mevcut PMC paletlerini seçin.');
  if(weights.length!==pallets.length || weights.some((w,i)=>!Number.isFinite(Number(w)) || Number(w)<=0 || Number(w)<pallets[i].knownWeight)) throw new Error('Her palet için bilinen yük ağırlığından az olmayan, sıfırdan büyük brüt ağırlık girin.');
  let nextId=Math.max(0,...cargo.map(c=>Number(c.id.match(/^PAL-(\d+)$/)?.[1])||0));
  const added=pallets.map((p,i)=>recordAircraftCandidates({id:`PAL-${String(++nextId).padStart(2,'0')}`,name:`PMC ${String(p.index+1).padStart(2,'0')} · ${p.items.length} parça`,weight:Number(weights[i]),l:PMC.length,w:PMC.width,h:p.height,priority:1,pmc:{version:2,sourceKey,index:p.index,items:p.items,mirrored:!!result.config?.mirrored,source:palletSource(result,originalRows,currentConfiguration,p.index)}},{rotationPermission}));
  return {cargo:[...cargo,...added],added};
}
export function importPmcPallets(input) {
  const {plan,locked=[]}=input;
  const {cargo:nextCargo,added}=preparePmcBatch(input);
  const placement=balanceIncomingPallets({cargo:nextCargo,plan,locked,added});
  return {cargo:nextCargo,...placement,added};
}

// One centimetre is 0.01 scene metres for every bay, independent of target limits.
// Aircraft X points aft and positive Z is aircraft left (forward cargo door).
// Pallet X points aircraft right, so scene Z is -local X on BOTH sides.
// This shared coordinate-frame conversion is not an additional pallet reflection.
export function pmcBoxTransforms(item,{x,y,z,slot}) {
  if(!item.pmc?.items)return [];
  const checked=slot?acceptedAircraftAssignment(item,slot):null;
  // Unverified historical/diagnostic geometry stays inspectable at a fixed scale;
  // fit()/place() still reject it. Never invent a rotation for that display.
  const placements=checked?.permitted?checked.assignment.placements:item.pmc.items.map(p=>({...p,
    x:p.x*10,y:p.y*10,z:p.z*10,w:p.w*10,l:p.l*10,h:p.h*10}));
  const {width,length} = PMC_DECK_MM.nominal;
  return placements.map(box=>({
    id:box.id,color:item.pmc.items.find(p=>p.id===box.id)?.color,
    size:[box.l/1000,box.h/1000,box.w/1000],
    position:[x+(box.y+box.l/2-length/2)/1000,y+.06+(box.z+box.h/2)/1000,z-(box.x+box.w/2-width/2)/1000]
  }));
}
