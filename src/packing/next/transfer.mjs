// Simulation bridge. The engine proposes positions, the normal aircraft data
// model rechecks the selected transformations and the full plan before use.
// No access to storage, site state or an external endpoint.
import {preparePmcBatch} from '../../pmc-aircraft.mjs';
import {inspectAircraft} from '../../persistence/inspect-record.mjs';
import {slots,violations} from '../../engine.mjs';
import {acceptedAircraftAssignment} from '../../p03/aircraft-gateway.mjs';
import {positions,studyAircraft} from '../next/aircraft.mjs';


const byKey=new Map(slots.map(slot=>[slot.id,slot]));
const main=new Map(positions.map(p=>[p.id,p]));
const bySlot=new Map(positions.map(p=>[p.slot.id,p]));
const invalid=()=>new Error('Kaynak verisi veya hedef konum doğrulanamadı. Önceki uçak planı korundu.');

export function simulateTransfer(input,options={}) {
  const {result,plan,cargo,locked=[],weights}=input;
  if(!inspectAircraft({plan,cargo,locked}))throw invalid();
  const existing=Object.entries(plan).map(([slot,id])=>({
    position:bySlot.get(slot)?.id??slot,id,grossKg:cargo.find(c=>c.id===id).weight
  }));
  const keep=locked.map(id=>byKey.get(id)).filter(s=>s.deck==='main').map(s=>s.label);
  const rotationPermission=options.rotationPermission??'unknown';
  const batch=preparePmcBatch({...input,rotationPermission});
  const manifest=new Map(batch.added.map((b,i)=>[b.pmc.index,{grossKg:Number(weights[i])}]));
  const report=studyAircraft(result,{...options,rotationPermission,existing,locked:keep,manifest});
  if(report.status==='HOLD'&&report.reason==='EXISTING_CONFLICT'){
    const conflict=existing.find(e=>e.grossKg>main.get(e.position)?.cap);
    if(conflict)throw new Error('Mevcut uçak planında '+conflict.position+' konumundaki '+conflict.grossKg+
      ' kg yük, simülasyondaki '+main.get(conflict.position).cap+' kg sınırını aşıyor. Aktarım yapılmadı.');
    throw new Error('Mevcut uçak yerleşimi simülasyon sınırlarıyla uyuşmuyor. Aktarım yapılmadı.');
  }
  if(report.status==='HOLD')throw new Error('Tam ve güncel standart plan ile geçerli brüt sınırları gerekli. Aktarım yapılmadı.');
  for(const item of batch.added) {
    const pmc=item.pmc;
    // The older schematic demo uses one generic main deck maximum. A
    // saved candidate must also obey the lower recorded position limit.
    const checks=report.matrix.find(c=>c.index===pmc.index).checks;
    for(const slot of Object.keys(pmc.assignments)) {
      const p=bySlot.get(slot);
      const cell=p&&checks.find(c=>c.position===p.id);
      const reason=!p||!p.sbs?'CONTOUR_UNKNOWN':item.weight>p.cap?'GROSS_LIMIT':
        cell?.reasons.includes('PATH')?'PATH':options.reserved?.includes(p.id)?'RESERVED':null;
      if(reason) {
        delete pmc.assignments[slot];
        pmc.waitingReasons[slot]=[reason];
      }
    }
  }
  const next={...plan},included=new Set();
  for(const claim of report.assignments) {
    const p=main.get(claim.position),item=batch.added.find(b=>b.pmc.index===claim.index);
    if(!p||!item||included.has(item.id)||next[p.slot.id]||locked.includes(p.slot.id)||
       item.weight>p.cap||claim.grossKg!==item.weight)throw invalid();
    const proof=acceptedAircraftAssignment(item,p.slot);
    if(!proof.permitted||proof.assignment.rotationDegrees!==claim.rotation||
       proof.assignment.sourcePlacementHash!==claim.sourceHash||
       proof.assignment.transformedPlacementHash!==claim.transformedHash)throw invalid();
    next[p.slot.id]=item.id;
    included.add(item.id);
  }
  if(locked.some(k=>next[k]!==plan[k])||Object.keys(plan).some(k=>next[k]!==plan[k])||
    violations(next,batch.cargo,included.size>0).length||!inspectAircraft({cargo:batch.cargo,plan:next,locked}))throw invalid();
  const waiting=batch.added.filter(p=>!included.has(p.id));
  if(waiting.length!==report.waiting.length||waiting.length+included.size!==batch.added.length)throw invalid();
  if(waiting.length&&result.validationOrigin?.rows.some(r=>r.awb||r.destination)){
    throw new Error('Tüm AWB’ler için uygun konum bulunamadı. Kısmi aktarım yapılmadı. Mevcut uçak planı korundu.');
  }
  return {...batch,plan:next,locked:[...locked],waiting,balanced:included.size>0,report};
}
