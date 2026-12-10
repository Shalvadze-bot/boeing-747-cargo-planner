import {fingerprints} from './report.mjs';
export function isFresh(input,report){
  const now=fingerprints(input);
  return !!report&&['inputHash','placementHash','configurationHash'].every(k=>now[k]===report[k]);
}
export function acceptedResult(input,report){
  return isFresh(input,report)&&report.simulationGeometryStatus==='PASS'&&
    (!input.target||report.targetReport?.disposition==='SIMULATION_FIT')?report:null;
}
