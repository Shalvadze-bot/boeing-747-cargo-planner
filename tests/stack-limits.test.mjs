import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
import {stackLimits,loadPath,commitPath} from '../src/packing/next/stack-limits.mjs';
import {evaluateCandidate} from '../src/p03/candidate-gateway.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {shipmentWorker} from '../src/packing/hub/bridge.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';

const row={id:'A',name:'Kutu',quantity:3,width:170,length:250,height:50,
  allowRotation:false,orientationMode:'upright',weight:425,stackable:true,color:'#aaccee'};
function run(limits,patch={},settings={}){
  const rows=[{...row,...patch}],config={...settings,mechanicalLimits:limits};
  const d=solveStudy(rows,config,{goal:'recommended',priority:'balance'});
  assert.ok(d.result,d.error);
  assert.ok(d.evaluation.permitted);
  validateTrial({rows,config},d.result);
  witnessFor({rows,config},d.result);
  const checks=mechanics(d.result,{rows,...stackLimits(config)});
  assert.deepEqual(checks.violations,[]);
  assert.equal(checks.operationalApproved,false);
  return {pmcs:d.result.pallets.length,checks,result:d.result};
}
test('standard solver respects inclusive floor, contact, layer and cumulative bearing limits',()=>{
  for(const mirrored of [false,true]){
    for(const [limits,patch,expected] of [
      [{maxLayers:3,maxFloorKgM2:'300,0',maxContactKgM2:200},{maxStackLoadKg:850},1],
      [{maxLayers:2},{},2],[{maxLayers:1},{},3],[{maxFloorKgM2:299.99},{},2],
      [{maxContactKgM2:199.99},{},2],[{maxContactKgM2:0},{},3],
      [{},{maxStackLoadKg:849},2],[{},{maxStackLoadKg:0},3]
    ])assert.equal(run(limits,patch,{mirrored}).pmcs,expected);
  }
});
test('missing weight is unknown, not a zero-area-load pass',()=>{
  assert.equal(run({maxLayers:2},{weight:null}).pmcs,2);
  assert.equal(run({maxContactKgM2:1000},{weight:null}).pmcs,3);
  assert.equal(run({},{weight:null,maxStackLoadKg:500}).pmcs,3);
  assert.match(solveStudy([{...row,weight:null}],{mechanicalLimits:{maxFloorKgM2:500}}).error,/ağırlık/);
  const d=solveStudy([{...row,quantity:1},{...row,id:'B',weight:null,quantity:1}],{mechanicalLimits:{maxFloorKgM2:200}});
  assert.equal(d.result.placements.length,1);
  assert.match(d.result.unplaced[0].reason,/ağırlığı/);
});
test('bad limits cannot silently become defaults',()=>{
  for(const mechanicalLimits of [{maxLayers:0},{maxLayers:1.5},{maxFloorKgM2:Infinity},{maxContactKgM2:-1},{maxLayers:true},{other:3}])
    assert.ok(solveStudy([row],{mechanicalLimits}).error);
  assert.equal(stackLimits({mechanicalLimits:{maxLayers:''}}),null);
});
test('restoring or exporting geometry with a forged mechanical stamp is rejected',()=>{
  const {result}=run({});
  for(const [mechanicalLimits,reason] of [[{maxLayers:1},'LAYER_LIMIT'],[{maxFloorKgM2:240},'AREA_LOAD'],[{maxContactKgM2:150},'AREA_LOAD']]){
    const cfg={mechanicalLimits};
    const fake=stampPlannerResult({...result,config:{...result.config,...cfg}},[row],cfg);
    for(const action of ['restore','accept-standard','transfer','export']){
      const check=evaluateCandidate({originalRows:[row],currentConfiguration:cfg,result:fake,action});
      assert.equal(check.permitted,false);
      assert.ok(check.blockingReasons.includes('STACK_'+reason));
    }
  }
});
test('load splits by contact area and rejoins on a common base without probe side effects',()=>{
  const deck={links:new Map()},limits={maxFloorKgM2:100,maxContactKgM2:100};
  const add=(id,x,w,z,kg,ids,save=true)=>{
    const box={x,y:0,w,l:100,z},path=loadPath(deck,box,ids,kg,limits);
    if(path&&save){
      commitPath(deck,path,kg);
      deck.links.set(id,{path,layer:z+1});
    }
    return path;
  };
  add('ground',0,100,0,10,[]);
  add('left',0,25,1,5,['ground']);
  add('right',25,75,1,15,['ground']);
  assert.equal(add('top',0,100,2,71,['left','right'],false),null);
  assert.equal(deck.links.get('ground').path.through,30);
  add('top',0,100,2,70,['left','right']);
  assert.equal(deck.links.get('ground').path.through,100);
  assert.equal(deck.links.get('left').path.through,22.5);
  assert.equal(deck.links.get('right').path.through,67.5);
});
test('AWB grouping observes the layer limit',()=>{
  const rows=[{...row,awb:'A1',destination:'IST'}];
  const d=shipmentWorker(rows,{mechanicalLimits:{maxLayers:1}});
  assert.ok(d.result,d.error);
  assert.equal(d.result.pallets.length,3);
  assert.ok(d.result.placements.every(b=>b.z===0));
});

test('changed stored weights cannot bypass pressure limits',()=>{
  const mechanicalLimits={maxFloorKgM2:300};
  const {result}=run(mechanicalLimits);
  result.placements[0].weight=1;
  const check=evaluateCandidate({originalRows:[row],currentConfiguration:{mechanicalLimits},result,action:'export'});
  assert.equal(check.permitted,false);
});
