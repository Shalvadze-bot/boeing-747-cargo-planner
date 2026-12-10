import test from 'node:test';
import assert from 'node:assert/strict';
import {presets} from './p03-fixtures/presets.mjs';
import {evaluatePreset} from './p03-fixtures/acceptance.mjs';
import {validatePlan} from '../src/p03/validation/validate-plan.mjs';
import {isFresh,acceptedResult} from '../src/p03/validation/lifecycle.mjs';
import {minimumRoofSegment} from '../src/p03/geometry/contour.mjs';
import {rotate180} from '../src/p03/geometry/pallet-transform.mjs';
import {mmToCm,cmToMm,transformPoint,FRAMES} from '../src/geometry/coordinates.mjs';
export const api={validatePlan,isFresh,acceptedResult,minimumRoofSegment,rotate180,mmToCm,cmToMm,physicalHeight:z=>transformPoint({x:0,y:0,z},FRAMES.CARGO_SUPPORT,FRAMES.PMC_BOTTOM)?.z??null};
for(const fixture of presets)test(fixture.id+' '+fixture.title,()=>{
  const result=evaluatePreset(fixture,api);assert.equal(result.passed,true,result.error);
});
