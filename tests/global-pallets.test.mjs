import test from 'node:test';
import assert from 'node:assert/strict';
import {globalLayouts} from '../src/packing/next/global-pallets.mjs';
import {preparePacking,assemblePacking} from '../src/pmc-engine.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {balanceBasis,measureLayout} from '../src/packing/p04/stability.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';

function search({top=129,bilateral=1,stackable=true,mirrored=false,limit=null}={}){
  const cfg={maxPallets:null,mirrored,allowOverhang:false};
  const rows=[[200,150,60],[90,140,60],[110,145,70]].map(([length,width,height],i)=>({
    id:'S'+i,name:'Item '+i,weight:null,quantity:1,stackable:!i&&stackable,
    maxStackLoadKg:i?null:limit,length,width,height,color:'#aabbcc',orientationMode:'upright',allowRotation:false}));
  const {result,items}=preparePacking(rows,cfg);
  const basis=balanceBasis(cfg),stats={};
  const metrics={pmcs:2,peak:1,top,bilateral,inversions:0,meanHeight:null};
  const [raw]=globalLayouts(preparePieces(items),{result,metrics},basis,stats);
  if(!raw)return;
  const plan=stampPlannerResult(assemblePacking(result,3,raw),rows,cfg);
  validateTrial({rows,config:cfg},plan);
  witnessFor({rows,config:cfg},plan);
  return {plan,actual:measureLayout(plan,basis)};
}
test('dissimilar upper pieces share one full base and the side quota creates no extra piece',()=>{
  for(const mirrored of [false,true]){
    const {plan,actual}=search({mirrored});
    assert.equal(actual.bilateral,1);
    assert.equal(actual.meanHeight,null);
    assert.equal(actual.pmcs,1);
    assert.equal(actual.placed,3);
    assert.deepEqual(plan.placements.filter(b=>b.z>0).map(b=>b.supportIds),[['S0:1'],['S0:1']]);
    assert.ok(plan.placements.every(b=>!b.rotated));
  }
});
test('side count, top, stack permissions and unknown load on a rated support veto a reduction',()=>{
  for(const settings of [{bilateral:2},{top:127},{stackable:false},{limit:150}])
    assert.equal(search(settings),undefined);
});
