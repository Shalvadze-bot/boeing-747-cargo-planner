import {samples} from './scenarios.mjs';
import {compare} from './compare.mjs';
export function checkSuite(report,results,version){
  return Object.entries(samples).map(([key,{label}])=>{
    const ref=report.cases[key]?.results[version],actual=results[key];
    if(!actual||actual.error)return {key,label,state:'error'};
    const {state}=compare(ref,actual,{timing:false});
    return {key,label,state,ms:actual.ms,placed:actual.placed,pmcs:actual.pmcs};
  });
}
