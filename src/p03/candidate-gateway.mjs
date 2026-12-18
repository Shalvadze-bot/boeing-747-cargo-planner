import {stackLimits} from '../packing/next/stack-limits.mjs';
import {mechanics} from '../packing/next/mechanics.mjs';
import {validatePlannerResult} from './planner-validation.mjs';
import {normalizePmcInput} from '../pmc-search-strategies.mjs';
import {canonicalHash,resolveProfile} from './geometry/profile-registry.mjs';
import {fingerprints} from './validation/report.mjs';

export const VALIDATION_VERSION='P03.1-1';
const actions=new Set(['diagnostic','accept-standard','accept-ai','restore','export','export-diagnostic','transfer','research']);
function basis(rows,configuration={}) {
  const {aiApplied,...config}=configuration;
  const normalized=normalizePmcInput(rows,config);
  return fingerprints({rows:normalized.rows,configuration:normalized.config});
}
export function evaluateCandidate({originalRows,result,currentConfiguration,action='diagnostic',targetPosition,transformation,requireComplete=false}={}) {
  const target=targetPosition?{...targetPosition,...transformation}:null;
  const assessed=validatePlannerResult(result,originalRows,target);
  const report=assessed.report;
  const reasons=[];
  let freshnessStatus='UNKNOWN';
  try {
    const origin=result?.validationOrigin;
    if(origin){
      const before=basis(origin.rows,origin.configuration), now=basis(originalRows,currentConfiguration??result.config);
      const produced=basis(origin.rows,origin.resultConfiguration??origin.configuration), output=basis(origin.rows,result.config);
      freshnessStatus=before.inputHash===now.inputHash&&before.configurationHash===now.configurationHash&&produced.configurationHash===output.configurationHash?'CURRENT':'STALE';
    }
  } catch { freshnessStatus='UNKNOWN'; }
  const geometry=report?.simulationGeometryStatus??assessed.status??'UNKNOWN';
  if(!actions.has(action))reasons.push('UNKNOWN_ACTION');
  if(geometry!=='PASS')reasons.push(assessed.reason??'LOCAL_GEOMETRY_'+geometry);
  if(!resolveProfile(result?.geometryProfile))reasons.push('PROFILE_UNVERIFIED');
  if(freshnessStatus!=='CURRENT')reasons.push('INPUTS_'+freshnessStatus);
  if(requireComplete&&report?.completeness!=='COMPLETE')reasons.push('MANIFEST_INCOMPLETE');
  // Recheck the current inputs on replay, export and transfer as well as
  // generation. A valid geometry alone cannot waive a declared load limit.
  if(geometry==='PASS'&&!result?.config?.longCargo){
    try{
      const limits=stackLimits(currentConfiguration??result.config);
      if(limits||originalRows.some(r=>r.maxStackLoadKg!=null)){
        const {rows}=normalizePmcInput(originalRows,{});
        const source=new Map(rows.map(r=>[r.id,r]));
        if(result.placements.some(b=>!source.has(b.rowId)||
           (source.get(b.rowId).weight??null)!==(b.weight??null)))reasons.push('STACK_MASS_MISMATCH');
        const assessment=mechanics(result,{rows,...limits});
        for(const code of new Set(assessment.violations.map(v=>v.code)))reasons.push('STACK_'+code);
      }
    }catch{reasons.push('STACK_INPUT_INVALID');}
  }
  if(action==='transfer'){
    if(result?.config?.longCargo)reasons.push('LONG_TRANSFER_UNSUPPORTED');
    if(report?.targetReport?.status!=='PASS')reasons.push('TARGET_'+(report?.targetReport?.status??'UNKNOWN'));
    if(report?.targetReport?.disposition!=='SIMULATION_FIT')reasons.push('TARGET_PERMISSION_UNVERIFIED');
  }
  const diagnostic=action==='diagnostic'||action==='export-diagnostic';
  // Research preserves Long Cargo without calling unresolved special support verified.
  const research=action==='research'&&result?.config?.longCargo&&geometry!=='FAIL'&&freshnessStatus==='CURRENT'&&report?.profileStatus==='PASS';
  const permitted=actions.has(action)&&(diagnostic||research||reasons.length===0);
  const classification=diagnostic?'DIAGNOSTIC':research?'RESEARCH_UNVERIFIED':report?.completeness==='PARTIAL'?'PARTIAL_SIMULATION':'VALIDATED_SIMULATION';
  return {simulationGeometryStatus:geometry,completeness:report?.completeness??'UNKNOWN',freshnessStatus,
    actionDisposition:permitted?classification:'REJECTED',permitted,
    validationReport:report?{...report,freshnessStatus,validationVersion:VALIDATION_VERSION,classification,
      units:'mm',coordinateFrame:'cargo-support-pallet-local',operationalStatus:'UNKNOWN',operationalApproved:false}:null,
    blockingReasons:reasons};
}
export function acceptCandidate(previous,args){
  const evaluation=evaluateCandidate(args);
  return {result:evaluation.permitted?args.result:previous,evaluation};
}
export const placementHash=placements=>canonicalHash(placements);
