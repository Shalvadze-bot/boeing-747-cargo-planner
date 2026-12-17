import test from 'node:test';
import assert from 'node:assert/strict';
import {example} from './hub-fixtures/scenario.mjs';
import {automaticStudy} from '../src/packing/p04/balance.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {solveStudy,variants} from '../src/packing/next/solve.mjs';
import {generate} from './hub-fixtures/probe.mjs';
import {bench,validateTrial,witnessFor,sha} from './hub-fixtures/benchmark.mjs';
import {benchmarkCase,parsePrivateBenchmark} from './hub-fixtures/inputs.mjs';
import {adaptation,frozenChain,liftedClosure,removeGroup,randomFrom,destroyNames} from '../src/packing/next/neighborhood.mjs';
import {workBudget} from '../src/packing/next/kernel.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
import {evaluateCandidate} from '../src/p03/candidate-gateway.mjs';
import {makePmcSnapshot,expandPmcSnapshot,pmcRestoreConfig} from '../src/plan-history.mjs';
import {verticalSafetyBuffer} from '../src/p03/geometry/vertical-policy.mjs';
import {ACTIVE_PROFILE} from '../src/profiles/profile-registry.mjs';
import {PMC,supportCoverage,contourHeight} from '../src/pmc-engine.mjs';

function solve(data,opts) {
  const before=sha(data);
  const o=solveStudy(data.rows,data.config,opts);
  assert.equal(o.error,undefined);
  assert.equal(o.evaluation.permitted,true);
  assert.equal(o.evaluation.validationReport.operationalApproved,false);
  assert.equal(o.evaluation.freshnessStatus,'CURRENT');
  assert.deepEqual(mechanics(o.result).violations,[]);
  assert.equal(o.result.geometryProfile.id,ACTIVE_PROFILE.id);
  assert.equal(sha(data),before);
  validateTrial(data,o.result);
  witnessFor(data,o.result);
  return o;
}
const run=(key,opts)=>solve(demo(key),opts);
test('P05 K11 conflicting net and gross held without changing source or totals',()=>{
  const sources=[{id:'01/50',width:20,length:20,height:20,quantity:1,weight:1,sourceEvidence:{}},
    {id:'20/50',weight:600,quantity:1,sourceEvidence:{sourceHold:'GROSS_BELOW_NET',netKg:630}}];
  const before=structuredClone(sources);
  const x=benchmarkCase(sources,'BD002');
  assert.equal(x.rows.length,1);assert.equal(x.held.length,1);
  assert.equal(x.held[0].reason,'GROSS_BELOW_NET');
  assert.equal(x.rows[0].allowRotation,false);
  assert.equal(x.rows[0].stackable,false);
  assert.equal(x.assumptions.axes,'SOURCE_ORDER_UNCONFIRMED');
  const {record}=bench(x,solveStudy,{runs:2,warmup:1});
  assert.deepEqual([record.requested,record.eligible,record.placed,record.unplaced,record.held],[2,1,1,0,1]);
  assert.equal(record.timing.p95Ms,null);
  assert.deepEqual(before,sources);
  assert.throws(()=>parsePrivateBenchmark('Sheet,Packages\nPackage ID\n01/50','BD002'));
  assert.throws(()=>parsePrivateBenchmark('','BD001'));
  assert.throws(()=>bench(x,solveStudy,{runs:-1}));
});
test('P05 benchmark detects lost items, orientation violations, changed signatures and solver drift',()=>{
  const s=demo('ucak');
  const {result}=solve(s);
  const corrupt=structuredClone(result);
  corrupt.placements.pop();
  assert.throws(()=>witnessFor(s,corrupt));
  const other=structuredClone(result);
  other.placements[0].orientationFace='side-length';
  assert.throws(()=>validateTrial(s,other));
  const reversed={...s,config:{...s.config,mirrored:true}};
  assert.throws(()=>validateTrial(reversed,result));
  assert.notEqual(witnessFor(s,result).inputHash,witnessFor(reversed,result).inputHash);
  assert.throws(()=>bench(structuredClone(s),rows=>{rows.pop();return {result};}));
});
test('P06-P12 local study makes no assumption about the pending vertical allowance',()=>{
  assert.equal(verticalSafetyBuffer.appliedMm,0);
  assert.equal(PMC.margin,8.5);
  const {rows,config}=demo('ucak');
  const narrow=[{...rows[0],quantity:1,width:90,height:PMC.maxHeight}];
  const {result}=solve({rows:narrow,config});
  assert.equal(result.placements[0].h,PMC.maxHeight);
  const b=result.placements[0];
  assert(Math.abs(contourHeight(b.x+b.w)-b.h)<1e-6);
});
test('P08 support graph closure retains locked upper parts and alternative supports',()=>{
  const boxes=[{id:'a',z:0,supportIds:[]},{id:'b',z:0,supportIds:[]},
    {id:'c',z:10,supportIds:['a','b']},{id:'d',z:20,supportIds:['c']},{id:'e',z:0,supportIds:[]}];
  assert.deepEqual([...frozenChain(boxes,['d'])].sort(),['a','b','c','d']);
  assert.deepEqual([...liftedClosure(boxes,['a'])].sort(),['a','c','d']);
  const plan={placements:boxes,pallets:[{index:0,items:boxes}],config:{}};
  for(const name of destroyNames) {
    const r=removeGroup({plan,missing:[],byIdMap:new Map(),locked:new Set(['d','e']),name,random:randomFrom(2)});
    assert.equal(r.removed.size,0);
  }
});
test('P08 valid incumbent locks freeze exact placement, yaw and identity all the way to acceptance',()=>{
  const s=demo('kutular');
  const {result:incumbent}=automaticStudy(s.rows,s.config);
  const top=incumbent.placements.find(b=>b.supportIds.length);
  const frozen=frozenChain(incumbent.placements,[top.id]);
  const old=sha(incumbent);
  const {result}=solve(s,{incumbent,lockedIds:[top.id]});
  assert.equal(sha(incumbent),old);
  for(const id of frozen)assert.deepEqual(result.placements.find(b=>b.id===id),incumbent.placements.find(b=>b.id===id));
  assert.throws(()=>solveStudy(s.rows,s.config,{incumbent,lockedIds:['missing']}));
  assert.throws(()=>solveStudy(s.rows,{...s.config,mirrored:true},{incumbent,lockedIds:[top.id]}));
});
test('P08 zero work and partial budgets leave a validated baseline intact',()=>{
  const s=demo('tek-palet');
  const expected=automaticStudy(s.rows,s.config).result;
  for(const work of [0,1,17]) {
    const o=solve(s,{work});
    assert.deepEqual(o.result.placements,expected.placements);
    assert.equal(o.diagnostics.next.counters.work,work);
    assert.equal(o.diagnostics.next.termination,'WORK_LIMIT');
  }
  for(const n of [-1,1.5,Infinity,NaN,1e8])assert.throws(()=>workBudget(n));
});
test('P09 index and exhaustive queries leave placements and repair paths identical',()=>{
  const s=generate(30);
  const a=solve(s,{gridThreshold:0}),b=solve(s,{grid:false});
  assert(a.diagnostics.next.counters.gridQueries>0);
  assert(a.diagnostics.next.counters.exactChecks<b.diagnostics.next.counters.exactChecks);
  assert.deepEqual(a.result,b.result);assert.deepEqual(a.diagnostics.next.trace,b.diagnostics.next.trace);
  assert.equal(a.diagnostics.next.counters.work,b.diagnostics.next.counters.work);
});
test('P10 plus P11 sample preserves wide purple base and uses the top for blue and orange',()=>{
  const {result:r,previews,diagnostics}=run('kutular',{includeViews:true});
  const purple=r.placements.filter(b=>b.rowId==='c');
  assert.deepEqual(purple.map(b=>[b.z,b.h]),[[0,65],[0,65]]);
  const onPurple=r.placements.filter(b=>b.supportIds.some(id=>id.startsWith('c:')));
  assert.equal(onPurple.filter(b=>b.rowId==='b').length,3);
  assert.equal(onPurple.filter(b=>b.rowId==='a').length,2);
  assert.equal(r.placements.length,20);
  assert.equal(r.pallets.length,1);
  assert.equal(r.summary.knownWeightKg,530);
  assert.equal(diagnostics.next.goals.recommended.height,155);
  assert(diagnostics.next.goals.recommended.worstOffset<.1);
  assert.equal(new Set(previews.map(p=>p.id)).size,previews.length);
  assert(!('previews' in r));
  const sorted=b=>b.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(p=>[p.id,p.palletIndex,p.x,p.y,p.z,p.w,p.l,p.h]);
  assert.deepEqual(sorted(previews.find(p=>p.id===diagnostics.next.winner).placements),sorted(r.placements));
});
test('P10 missing weights suppress a balance winner and numeric limits cannot be evaded',()=>{
  const s=demo('kutular');
  const unknown={...s,rows:s.rows.map(r=>({...r,weight:null}))};
  const a=solve(unknown);
  assert.equal(a.diagnostics.next.goals.balance,null);
  assert.equal(a.diagnostics.next.goals.recommended.meanHeight,null);
  const b=solveStudy(unknown.rows,{...s.config,pmcBalance:{tare:110,maxGross:700}});
  assert(!b.evaluation?.permitted);
  assert(solveStudy([{...s.rows[0],maxStackLoadKg:-1}],s.config).error);
  const c=solve({rows:s.rows.map(r=>({...r,maxStackLoadKg:0})),config:s.config});
  assert(c.result.placements.every(p=>p.z===0));
  const d=solve({rows:s.rows,config:{...s.config,pmcBalance:{tare:100,maxGross:350}}});
  assert(d.result.pallets.every(deck=>deck.items.reduce((sum,q)=>sum+q.weight,100)<=350));
});
test('P11 piece permissions survive search and pose variants, explicit non-stackable cannot support',()=>{
  const {rows,config}=demo('kutular');
  rows[2].pieceOrientations={1:'upright'};
  rows[2].stackable=false;rows[2].allowRotation=false;
  const r=solve({rows,config}).result;
  assert.equal(r.placements.find(p=>p.id==='c:1').h,180);
  assert.equal(r.placements.find(p=>p.id==='c:1').w,65);
  assert(!r.placements.some(b=>b.supportIds.some(id=>id.startsWith('c:'))));
  for(const b of r.placements) {
    assert(b.z+b.h<=contourHeight(b.x+b.w)+1e-6);
    if(b.z>0)assert(supportCoverage(b,r.placements).fullySupported);
  }
});
test('P11 five narrow purple cartons use the wide face when allowed',()=>{
  const data=demo('mor');
  assert.deepEqual(data.rows,[{...example()[2],quantity:5}]);
  const restricted=demo('mor-dik');
  assert.deepEqual(restricted,{...data,rows:[{...data.rows[0],orientationMode:'upright'}]});
  const allowed=solve(data);
  assert.equal(allowed.result.placements.length,5);
  assert.ok(allowed.result.placements.every(p=>p.h===65&&p.w*p.l===180*90));
  assert.equal(allowed.result.pallets.length,1);
  assert.equal(allowed.diagnostics.next.goals.recommended.height,130);
  assert.equal(allowed.result.placements.filter(p=>p.z===0).length,3);
  const upright=solve(restricted);
  assert.equal(upright.result.placements.length,5);
  assert(upright.result.placements.every(b=>b.h===180));
});
test('P12 demonstrable gains at constant limits in both placement count and PMC count',()=>{
  const a=run('tek-palet').diagnostics.next;
  assert.deepEqual([a.reference.placed,a.goals.recommended.placed,a.reference.pmcs,a.goals.recommended.pmcs],[13,13,2,1]);
  const b=run('dar-alan').diagnostics.next;
  assert.deepEqual([b.reference.placed,b.goals.recommended.placed,b.reference.pmcs,b.goals.recommended.pmcs],[10,12,1,1]);
  assert(b.counters.improvements>0);
});
test('P12 adaptive operator feedback is reproducible, changes weights and differs from fixed search',()=>{
  const a=adaptation(41,true),b=adaptation(41,true),fixed=adaptation(41,false);
  const names=[];
  for(let i=0;i<30;i++) {
    const draw=[a,b,fixed].map(op=>op.next(i));
    assert.deepEqual([draw[0].d,draw[0].r],[draw[1].d,draw[1].r]);
    for(const p of draw)p.update(p.d==='related-packages'?10:0);
    names.push(draw[0].d);
  }
  assert.equal(new Set(names).size,destroyNames.length);
  assert(a.destroy['related-packages'].weight>1);assert.equal(fixed.destroy['related-packages'].weight,1);
  assert.deepEqual(a.destroy,b.destroy);
  assert.throws(()=>randomFrom(-1));
  assert.throws(()=>run('kutular',{iterations:1e8}));
  const c=run('tek-palet',{iterations:0});
  assert.equal(c.diagnostics.next.counters.iterations,0);
  assert.equal(c.diagnostics.next.termination,'ITERATION_LIMIT');
});
test('P12 validation survives exact local history rehydration and rejects stale changes',()=>{
  const s=demo('dar-alan');
  const {result}=solve(s);
  const snap=JSON.parse(JSON.stringify(makePmcSnapshot(result,s.rows,s.config)));
  const restored=expandPmcSnapshot(snap);
  assert.deepEqual(restored.placements,result.placements);
  const c=pmcRestoreConfig(snap,s.config);
  assert(evaluateCandidate({originalRows:s.rows,result:restored,currentConfiguration:c,action:'restore'}).permitted);
  restored.placements[0].w++;
  assert(!evaluateCandidate({originalRows:s.rows,result:restored,currentConfiguration:c,action:'restore'}).permitted);
  assert.equal(variants.p11.adaptive,false);
  assert.equal(variants.p15.adaptive,true);
});
