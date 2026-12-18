import {solveStudy} from '../packing/next/solve.mjs';
import {measure,summarize} from './metrics.mjs';
import {samples} from './scenarios.mjs';
export {checkSuite} from './checks.mjs';

export function runSuite(progress=()=>{},solve=solveStudy){
  const entries=Object.entries(samples), results={};
  let done=0;
  for(const [key,scenario] of entries){
    try{
      const trials=[];
      for(let i=0;i<4;i++){
        progress({label:scenario.label,done:done++,total:entries.length*4});
        const sample=measure(scenario,solve);
        if(i)trials.push(sample);
      }
      results[key]=summarize(trials);
    }catch{results[key]={error:true};done=Object.keys(results).length*4;}
  }
  return results;
}
