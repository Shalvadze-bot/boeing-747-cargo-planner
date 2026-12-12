import { acceptedAircraftAssignment } from '../../p03/aircraft-gateway.mjs';
import { AIRCRAFT_MODEL } from '../../aircraft-profile.mjs';
import { slots, stats, violations } from '../../engine.mjs';

export function aircraftPlanExport({cargo,plan,locked,readOnly,originalRaw}) {
  const occupied = slots.filter(slot => plan[slot.id]);
  return {
    ...(readOnly ? {classification:'DIAGNOSTIC',originalRaw} : {}),
    label:'SIMÜLASYON — UÇUŞ OPERASYONLARI İÇİN ONAYLI DEĞİLDİR',
    aircraftModel:AIRCRAFT_MODEL,
    profile:'A330-200F palet şeması; yük ve kontur sınırları simülasyon',
    cargo,plan,locked,
    positions:occupied.map(slot => ({position:slot.label,cargo:plan[slot.id]})),
    summary:stats(plan,cargo),
    operationalStatus:'UNKNOWN',
    operationalApproved:false,
    validationReports:occupied.map(slot => {
      const item = cargo.find(entry => entry.id===plan[slot.id]);
      const assignment = item?.pmc ? acceptedAircraftAssignment(item,slot) : {classification:'LEGACY_SCHEMATIC_UNVERIFIED'};
      return {position:slot.label,cargo:item?.id,...assignment};
    }),
    warnings:violations(plan,cargo),
  };
}

export function downloadAircraftPlan(plan) {
  const data = aircraftPlanExport(plan);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'a330-243f-simulasyon-plani.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
