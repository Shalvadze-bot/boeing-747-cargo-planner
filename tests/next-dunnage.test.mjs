import test from 'node:test';
import assert from 'node:assert/strict';
import {proposeSupport,cutInventory,dunnageStudy} from '../src/packing/next/dunnage.mjs';
import {intersects} from '../src/packing/next/spatial.mjs';
import {demo,demoOptions} from './hub-fixtures/examples.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {studyAircraft} from '../src/packing/next/aircraft.mjs';
import {inspectPlan} from '../src/packing/next/inspect.mjs';
import {evaluateCandidate} from '../src/p03/candidate-gateway.mjs';

const eq=(a,b)=>assert(Math.abs(a-b)<1e-7,a+' != '+b);
function scene(){
  const cube=(id,x,h,z=0)=>({id,rowId:id,palletIndex:0,x,y:10,z,w:40,l:50,h,weight:20,stackable:true});
  return {boxes:[cube('A',10,40),cube('B',50,20)],target:{...cube('C',10,20,40),w:80}};
}
const eps=demo('eps'),selected=solveStudy(eps.rows,eps.config).result;

test('P13 unequal support remains hypothetical, with separate mass, volumes, accounting and P03',()=>{
  const before=structuredClone(selected);
  const {eps:options}=demoOptions('eps',selected);
  const r=dunnageStudy(selected,options),p=r.proposed;
  assert.equal(r.status,'EPS_PROPOSAL');
  assert.equal(p.inventory.status,'CUTTABLE');
  assert.equal(p.strength,'UNKNOWN');
  assert.equal(p.compression,'UNKNOWN');
  assert.equal(p.physicalDeployment,'NOT_INSTALLED');
  assert.equal(p.operationalApproved,false);
  assert.deepEqual(p.blocks.map(b=>[b.w,b.l,b.h]),[[100,230,20]]);
  eq(p.epsM3,.46);eq(p.epsKg,9.2);eq(p.occupiedM3,p.cargoM3+.46);
  eq(p.load.lowerKg,239.2);
  assert.equal(p.load.grossKg,null);
  assert.equal(r.installedKg+r.installedM3,0);
  assert.equal(selected.placements.length,2);
  assert.equal(selected.unplaced.length,1);
  assert.equal(studyAircraft(selected).status,'HOLD');
  assert.deepEqual(selected,before);
  const invalid=structuredClone(selected);
  invalid.placements.push({...p.target,rotated:false});
  invalid.pallets[0].items.push(invalid.placements.at(-1));
  invalid.unplaced=[];
  const proof=evaluateCandidate({originalRows:eps.rows,currentConfiguration:eps.config,result:invalid,action:'accept-standard'});
  assert.equal(proof.permitted,false);
  assert.equal(proof.validationReport.checks[4].status,'FAIL');
});
test('P13 stale synthetic stock is withdrawn, unknown material is never zero mass',()=>{
  const unknown=dunnageStudy(selected).proposed;
  assert.equal(unknown.epsKg,null);
  assert.equal(unknown.inventory.status,'UNKNOWN');
  assert.equal(unknown.blocks[0].weight,null);
  const edited=structuredClone(selected);
  edited.validationOrigin.rows[0].width++;
  assert.deepEqual(demoOptions('eps',edited),{});
  assert.ok(inspectPlan(edited).error);
  assert.equal(dunnageStudy(selected,{budget:0}).status,'WORK_LIMIT');
  assert.equal(dunnageStudy(selected,{stock:[]}).proposed,null);
  assert.throws(()=>dunnageStudy(selected,{budget:-1}));
  const d=demo('ucak'),r=solveStudy(d.rows,d.config).result;
  assert.equal(dunnageStudy(r).status,'NO_GAP_REQUIRED');
  assert.equal(dunnageStudy({...r,config:{longCargo:true}}).status,'SPECIAL_REVIEW');
});
test('P13 prioritizes unplaced real pieces and never reuses a box or forces a forbidden face',()=>{
  const filler={id:'D',instanceId:'D:1',width:40,length:50,height:20,weight:12,stackable:true,allowRotation:false};
  const real=proposeSupport({...scene(),remaining:[filler]});
  assert.equal(real.status,'CARGO_ONLY');
  assert.equal(real.epsM3,0);
  assert.deepEqual(real.addedCargo.map(b=>b.id),['D:1']);
  assert.equal(real.inventory.status,'NOT_NEEDED');
  for(const change of [{stackable:false},{maxStackLoadKg:5},{width:50,length:40},{height:25},{instanceId:'C'}]){
    const p=proposeSupport({...scene(),remaining:[{...filler,...change}]});
    assert.equal(p.status,'EPS_PROPOSAL');
    assert.equal(p.addedCargo.length,0);
  }
  const half=proposeSupport({...scene(),remaining:[{...filler,width:20}]});
  assert.equal(half.addedCargo.length,1);
  eq(half.epsM3,.02);
  const duplicate=proposeSupport({...scene(),remaining:Array(2).fill({...filler,width:20})});
  assert.equal(duplicate.status,'HOLD');
});
test('P13 center hole, a wholly floating target and a forbidden supporting face',()=>{
  const m=scene();
  m.boxes[1].x=90;m.boxes[1].h=40;m.target.w=120;
  const p=proposeSupport(m);
  assert.equal(p.blocks.length,1);
  assert.deepEqual([p.blocks[0].x,p.blocks[0].z,p.blocks[0].h],[50,0,40]);
  m.target.z=42;
  assert.equal(proposeSupport(m).reason,'NO_CARGO_CONTACT');
  m.target.z=39;
  assert.equal(proposeSupport(m).reason,'INVALID_TARGET');
  m.target.z=40;m.boxes[1].stackable=false;
  assert.equal(proposeSupport(m).reason,'FORBIDDEN_SUPPORT');
  const q=scene();q.boxes[1].x=40;
  assert.equal(proposeSupport(q).status,'HOLD');
  const v=scene();v.target.z=200;
  assert.equal(proposeSupport(v).status,'HOLD');
  assert.throws(()=>proposeSupport({...scene(),densityKgM3:-5}));
});
test('P13 all cut solids are disjoint, rotate only allowed stock and use offcuts exactly once',()=>{
  const blocks=Array.from({length:8},(_,i)=>({id:i+1,w:5,l:10,h:15}));
  const stock=[{id:'A',w:10,l:20,h:30,quantity:1,rotate:false}];
  const before=structuredClone(stock);
  const a=cutInventory(blocks,stock);
  assert.equal(a.status,'CUTTABLE');
  assert.equal(a.remainingM3,0);
  eq(a.stockUsedM3,.006);
  assert.deepEqual(stock,before);
  const short=cutInventory([...blocks,{...blocks[0],id:9}],stock);
  assert.equal(short.status,'INSUFFICIENT');
  assert.equal(short.unresolved.length,1);
  const cuts=cutInventory(blocks.slice(0,5),stock);
  eq(cuts.remainingM3+cuts.stockUsedM3,.006);
  const all=[...cuts.cuts,...cuts.remaining.offcuts];
  for (const [i,b] of all.entries()) {
    assert.equal(b.sheet,'A#1');
    assert(b.x+b.w<=10&&b.y+b.l<=20&&b.z+b.h<=30);
    assert(!all.slice(i+1).some(c=>intersects(b,c)));
  }
  const odd=[{id:'B',w:30,l:20,h:10}];
  assert.equal(cutInventory(odd,stock).status,'INSUFFICIENT');
  assert.equal(cutInventory(odd,[{...stock[0],rotate:true}]).status,'CUTTABLE');
  assert.throws(()=>cutInventory(odd,[stock[0],stock[0]]));
  assert.throws(()=>cutInventory([{w:0,l:2,h:2}],stock));
});
test('P13 gross and CG include the hypothetical filler and tare, stock cannot override a limit',()=>{
  const m={...scene(),densityKgM3:20};
  const pmcBalance={tare:10,tareX:100,tareY:100,tareZ:0,maxGross:70.8};
  const p=proposeSupport({...m,pmcBalance});
  assert.equal(p.status,'EPS_PROPOSAL');
  eq(p.load.grossKg,70.8);
  eq(p.load.cg.x,(1000+20*(30+70+50)+70*.8)/70.8);
  assert.equal(proposeSupport({...m,pmcBalance:{...pmcBalance,maxGross:70.7}}).reason,'GROSS_LIMIT');
  assert.equal(proposeSupport({...m,pmcBalance:{...pmcBalance,maxX:20}}).reason,'CG_X');
  assert.equal(proposeSupport({...scene(),pmcBalance}).reason,'MISSING_MASS_OR_TARE');
  const weak=scene();weak.boxes[1].maxStackLoadKg=20;
  assert.equal(proposeSupport({...weak,densityKgM3:20}).reason,'BEARING_EXCEEDED');
  assert.equal(proposeSupport({...m,stock:[]}).reason,'INSUFFICIENT_STOCK');
});
