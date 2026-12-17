import {demoOptions} from './examples.mjs';
import {simulateTransfer} from '../../src/packing/next/transfer.mjs';
export {simulateTransfer};
// Restrict the demonstration to its exact, untouched manifest AND weight form.
export function sampleAircraftInputs(result,weights) {
  const inputs=demoOptions('ucak',result).aircraft;
  if(!inputs||result?.pallets?.length!==inputs.manifest.size)return null;
  const expected=result.pallets.map(p=>inputs.manifest.get(p.index)?.grossKg);
  if(weights&&(weights.length!==expected.length||weights.some((w,i)=>w!==expected[i])))return null;
  return expected;
}

export function transferExercise(input) {
  const sample=sampleAircraftInputs(input.result,input.weights);
  return simulateTransfer(input,{rotationPermission:sample?'allowed':'unknown'});
}
