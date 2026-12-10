import {evaluateCandidate,placementHash} from './candidate-gateway.mjs';
import {aircraftSlots} from '../aircraft-profile.mjs';
export const SBS_SLOT_MAP=Object.freeze(Object.fromEntries(aircraftSlots.filter(s=>s.group==='paired'&&s.deck==='main').map(s=>[s.id,s.label])));

// Records are derived from the sealed source, never from display boxes or validity flags.
export function evaluateAircraftPmc(item,slot,{rotation=0,rotationPermission='unknown'}={}) {
  const source=item?.pmc?.source;
  if(!source)return {permitted:false,simulationGeometryStatus:'UNKNOWN',blockingReasons:['SOURCE_UNVERIFIED']};
  const target={palletId:'P'+(item.pmc.index+1),positionId:SBS_SLOT_MAP[slot?.id]??slot?.label??slot?.id};
  const evaluation=evaluateCandidate({originalRows:source.rows,result:source.result,currentConfiguration:source.configuration,
    action:'transfer',targetPosition:target,transformation:{rotation,rotationPermission}});
  const report=evaluation.validationReport, transformed=report?.targetReport?.placements;
  if(!evaluation.permitted)return evaluation;
  const sourcePlacements=report.placementReports.filter(p=>p.palletId===target.palletId).map(p=>p.sourcePlacement);
  return {...evaluation,assignment:{sourcePalletId:target.palletId,targetPositionId:target.positionId,
    geometryProfileId:report.profileId,geometryProfileRevision:report.profileRevision,geometryProfileHash:report.profileHash,
    sourcePlacementHash:placementHash(sourcePlacements),rotationDegrees:rotation,
    transformedPlacementHash:placementHash(transformed),targetValidationStatus:report.targetReport.status,
    rotationPermissionStatus:report.targetReport.rotationPermissionStatus,simulationRotationPermission:rotationPermission,
    actualPhysicalRotationPermission:'UNKNOWN',units:'mm',coordinateFrame:'cargo-support-pallet-local',
    placements:transformed,mirrored:report.targetReport.mirrored,signedMargin:report.targetReport.signedMargin}};
}
export function acceptedAircraftAssignment(item,slot){
  const recorded=item?.pmc?.assignments?.[slot?.id];
  if(!recorded)return {permitted:false,blockingReasons:['ASSIGNMENT_UNVERIFIED']};
  const current=evaluateAircraftPmc(item,slot,{rotation:recorded.rotationDegrees,rotationPermission:recorded.simulationRotationPermission});
  if(!current.permitted)return current;
  try {
    if(placementHash(current.assignment)!==placementHash(recorded))return {...current,permitted:false,blockingReasons:['ASSIGNMENT_CHANGED']};
  } catch {return {...current,permitted:false,blockingReasons:['ASSIGNMENT_MALFORMED']};}
  return current;
}
export function recordAircraftCandidates(item,{rotationPermission='unknown'}={}){
  const assignments={},waitingReasons={},targetAssessments={};
  for(const slot of aircraftSlots){
    let evaluation=evaluateAircraftPmc(item,slot);
    if(!evaluation.permitted&&rotationPermission==='allowed')evaluation=evaluateAircraftPmc(item,slot,{rotation:180,rotationPermission});
    targetAssessments[slot.id]={status:evaluation.validationReport?.targetReport?.status??'UNKNOWN',signedMargin:evaluation.validationReport?.targetReport?.signedMargin??null,blockingReasons:evaluation.blockingReasons,rotationDegrees:evaluation.validationReport?.targetReport?.rotation??0};
    if(evaluation.permitted)assignments[slot.id]=evaluation.assignment;
    else waitingReasons[slot.id]=evaluation.blockingReasons;
  }
  return {...item,pmc:{...item.pmc,assignments,waitingReasons,targetAssessments}};
}

export function aircraftPmcParts(item,slot){
  const source=item?.pmc?.items??[];
  const checked=slot?acceptedAircraftAssignment(item,slot):null;
  if(!checked?.permitted)return {parts:source,assignment:null};
  return {assignment:checked.assignment,parts:checked.assignment.placements.map(p=>({
    ...source.find(q=>q.id===p.id),...Object.fromEntries(['x','y','z','w','l','h'].map(k=>[k,p[k]/10])),
  }))};
}
