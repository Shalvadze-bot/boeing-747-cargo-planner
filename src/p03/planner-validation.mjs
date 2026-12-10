import {normalizePmcInput} from '../pmc-search-strategies.mjs';
import {adaptPackingResult} from './adapters/packing-engine-adapter.mjs';
import {ACTIVE_PROFILE,profileRef} from './geometry/profile-registry.mjs';
import {validatePlan} from './validation/validate-plan.mjs';

// Call only at a fresh engine output boundary. Never upgrade restored or imported geometry.
export function stampPlannerResult(result) {
  return {...result,geometryProfile:profileRef(ACTIVE_PROFILE),engineVersion:'pmc-curved-v36-r1'};
}

export function validatePlannerResult(result,originalRows,target=null) {
  if (!result || !Array.isArray(originalRows) || originalRows.some(row=>!row || typeof row!=='object'))
    return {input:null,report:null,reason:'MISSING_LAYOUT'};
  const {rows}=normalizePmcInput(originalRows,result.config??{});
  const adapted=adaptPackingResult({
    source:result.config?.longCargo?'long':'standard',
    result,rows,profile:result.geometryProfile,engineVersion:result.engineVersion,
    scenarioId:'pmc-planner',target,
  });
  if (!adapted.input) return {input:null,report:null,reason:adapted.reason};
  return {input:adapted.input,report:validatePlan(adapted.input),reason:null};
}

export function completeLocalGeometry(report) {
  return report?.simulationGeometryStatus==='PASS' && report.completeness==='COMPLETE';
}
