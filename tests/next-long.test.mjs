import test from 'node:test';
import assert from 'node:assert/strict';
import {PMC} from '../src/pmc-engine.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {measureLong,reserveCells,solveLong,moveLong} from '../src/packing/next/long.mjs';
import {stripRows} from '../src/packing/next/long-frame.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {studyAircraft} from '../src/packing/next/aircraft.mjs';
import {evaluateCandidate} from '../src/p03/candidate-gateway.mjs';
import {validatePlannerResult} from '../src/p03/planner-validation.mjs';
import {makePmcSnapshot,expandPmcSnapshot} from '../src/plan-history.mjs';

const eq=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' != '+b);
function run(row={},settings={},policy={}) {
  const {rows,config}=demo('uzun');
  Object.assign(rows[0],row);Object.assign(config,settings);
  const before=structuredClone({rows,config});
  const answer=solveLong(rows,config,policy);
  assert.deepEqual({rows,config},before);
  return {...answer,rows,config};
}
function check(a,result=a.result,action='research'){
  return evaluateCandidate({originalRows:a.rows,currentConfiguration:a.config,result,action});
}
function hasIssue(summary,reason){
  assert(summary.violations.some(v=>v.reason===reason),JSON.stringify(summary.violations));
}
test('P14 is explicit. One 460 cm cargo has one physical support and one equal-pitch reservation',()=>{
  const a=run(),r=a.long,g=r.groups[0];
  assert.deepEqual([r.physical,r.occupied,r.reserved],[1,2,1]);
  eq(g.parts[0].supportLengthCm,300.5);eq(g.parts[0].supportFraction,300.5/460);
  eq(g.parts[0].overhang.rear,151);eq(g.reservedOccupiedM3,151*75*60/1e6);
  eq(g.cells.reduce((s,p)=>s+p.occupiedM3,0),75*460*60/1e6);
  assert.equal(r.status,'REVIEW');assert.equal(r.transferAllowed,false);
  assert.equal(a.evaluation.simulationGeometryStatus,'UNKNOWN');
  assert.equal(a.evaluation.actionDisposition,'RESEARCH_UNVERIFIED');
  assert.equal(check(a,a.result,'transfer').permitted,false);
  assert.equal(check(a,a.result,'accept-standard').permitted,false);
  assert.equal(studyAircraft(a.result).status,'HOLD');
  assert.throws(()=>solveLong(a.rows,{...a.config,longCargo:false}));
  assert.throws(()=>solveStudy(a.rows,a.config));
  const standard=solveStudy(a.rows,{...a.config,longCargo:false});
  assert(!standard.result?.placements.length);
  assert.equal(r.operationalApproved,false);
});
test('P14 reservations for different physical groups never collide in the derived global frame',()=>{
  for(const [alignment,step] of [['center',3],['auto',2],['right',2],['left',2]]) {
    const a=run({quantity:3,width:190},{longCargoAlignment:alignment});
    assert.deepEqual(a.result.originRows,[0,step,step*2]);
    assert.deepEqual(a.result.pallets.map(p=>p.index),[0,1,2]);
    assert.equal(a.result.summary.physicalPmcCount,3);
    assert.equal(a.long.occupied,step*3);
    const cells=a.long.groups.flatMap(g=>g.cells.map(p=>[p.x,g.originRow+p.y].join('/')));
    assert.equal(cells.length,new Set(cells).size);
    const v=validatePlannerResult(a.result,a.rows);
    assert.equal(v.input.pallets.filter(d=>!d.reserved).length,3);
    assert.equal(v.report.checks[3].status,'UNKNOWN');
    assert.equal(v.report.requestedCount,3);
    const restored=expandPmcSnapshot(JSON.parse(JSON.stringify(makePmcSnapshot(a.result,a.rows,a.config))));
    assert.deepEqual(restored.originRows,a.result.originRows);
    assert.equal(check(a,restored).permitted,true);
    const bad=structuredClone(restored);bad.originRows[1]=1;
    assert.equal(check(a,bad).permitted,false);
    hasIssue(measureLong(bad),'INVALID_FRAME');
    bad.originRows=[0,step,step*2];bad.placements[0].localY++;
    assert.equal(check(a,bad).permitted,false);
    assert.equal(stripRows(bad,PMC.length),null);
    const prior=structuredClone(a.result);prior.engineVersion='pmc-curved-v36-r1';
    assert.equal(check(a,prior).validationReport.checks[3].status,'FAIL');
  }
});
test('P14 two narrow loads share one reservation, actual same-deck overlap still fails C04',()=>{
  const a=run({quantity:2});
  assert.equal(a.long.physical,1);assert.equal(a.long.reserved,1);
  const bad=structuredClone(a.result);
  bad.placements[1].x=bad.placements[0].x;
  const v=check(a,bad);
  assert.equal(v.permitted,false);assert.equal(v.validationReport.checks[3].status,'FAIL');
  hasIssue(measureLong(bad),'COLLISION');
});
test('P14 physical PMC cap retains omitted pieces including colons in row IDs',()=>{
  const a=run({id:'x:y',quantity:3,width:190},{maxPallets:1});
  assert.equal(a.evaluation.completeness,'PARTIAL');
  assert.equal(a.result.summary.physicalPmcCount,1);
  assert.deepEqual(a.result.unplaced.map(b=>[b.id,b.rowId]),[['x:y:2','x:y'],['x:y:3','x:y']]);
  assert.equal(a.evaluation.validationReport.requestedCount,3);
});
test('P14 explicit sides, two-sided centering, support, maximum extent and CG inputs',()=>{
  const a=run({}, {longCargoAlignment:'center'});
  assert.equal(a.long.occupied,3);
  for(const s of ['front','rear'])eq(a.long.groups[0].parts[0].overhang[s],71.25);
  const limits={sides:['rear','front'],maxOverhangCm:71.25,minSupportFraction:300.5/460,
    minSupportLengthCm:300.5,tareKg:90,maxGrossKg:590};
  assert.equal(measureLong(a.result,limits).status,'REVIEW');
  for(const [problem,extra] of [['DIRECTION',{sides:['front']}],['SUPPORT_LENGTH',{minSupportLengthCm:301}],
    ['SUPPORT_FRACTION',{minSupportFraction:.9}],['OVERHANG_LIMIT',{maxOverhangCm:71}],
    ['GROSS_LIMIT',{maxGrossKg:589}]]){
    hasIssue(measureLong(a.result,{...limits,...extra}),problem);
  }
  const other=run({}, {},{sides:['front'],maxOverhangCm:160});
  assert.equal(other.long.groups[0].parts[0].overhang.front,151);
  assert.ok(run({}, {},{sides:[]}).error);
  assert.throws(()=>measureLong(a.result,{minSupportFraction:1.2}));
  const pmcBalance={tare:5,tareX:10,tareY:10,tareZ:0,maxX:20};
  assert.ok(run({width:190},{pmcBalance}).error);
  const cross=run({width:300,length:460});
  const g=cross.long.groups[0];
  eq(g.cells.reduce((n,c)=>n+c.occupiedM3,0),300*460*60/1e6);
  assert(g.cells.some(c=>c.x!==0&&c.y!==0));
});
test('P14 optional neighbour region clips overhang in X, Y and Z and never releases the reserved slot',()=>{
  const a=run(),{result}=a;
  const x=result.placements[0].x+10;
  const region={x,y:100,z:40,w:75,l:90,h:80};
  const before=structuredClone(result);
  const check=(region,id='S(0,1)',origin=0)=>measureLong(result,{
    neighbourEnvelopes:new Map([[origin,new Map([[id,region]])]])
  });
  assert.equal(a.long.groups[0].residualRegionM3,null);
  assert(a.long.unknown.includes('NEIGHBOUR_VOLUME'));
  const r=check(region),cell=r.groups[0].reserved[0];
  assert.equal(r.status,'REVIEW');
  assert.equal(cell.availability,'RESERVED');
  assert.equal(r.reserved,1);
  assert.equal(r.transferAllowed,false);
  eq(cell.occupiedM3,151*75*60/1e6);
  eq(cell.occupiedInRegionM3,65*51*20/1e6);
  eq(cell.inputRegionM3,75*90*80/1e6);
  eq(r.groups[0].residualRegionM3,cell.inputRegionM3-cell.occupiedInRegionM3);
  eq(check({...region,z:60}).groups[0].residualRegionM3,cell.inputRegionM3);
  assert(!r.unknown.includes('NEIGHBOUR_VOLUME'));
  assert(r.unknown.includes('ADJACENT_CONTOUR'));
  hasIssue(check(region,'S(0,0)'),'NOT_A_RESERVATION');
  hasIssue(check(region,'S(0,1)',3),'UNKNOWN_NEIGHBOUR_ORIGIN');
  assert.throws(()=>check({...region,x:-1}));
  assert.throws(()=>check({...region,h:Infinity}));
  assert.deepEqual(result,before);
});
test('P14 additional supports require explicit choice, contact and an unresolved reaction split',()=>{
  const a=run(),additionalSupports=new Map([[0,[{x:0,y:1}]]]);
  hasIssue(measureLong(a.result,{additionalSupports}),'MULTI_SUPPORT_UNVERIFIED');
  const two=measureLong(a.result,{additionalSupports,allowMultiple:true});
  assert.equal(two.physical,2);assert.equal(two.reserved,0);
  assert(two.unknown.includes('LOAD_SPLIT'));
  assert(two.groups[0].parts[0].supportFraction>a.long.groups[0].parts[0].supportFraction);
  eq(two.groups[0].parts[0].supportLengthCm,443);
  hasIssue(measureLong(a.result,{additionalSupports:new Map([[0,[{x:0,y:2}]]]),allowMultiple:true}),'UNUSED_SUPPORT');
  hasIssue(measureLong(a.result,{additionalSupports:new Map([[2,[]]]),allowMultiple:true}),'UNKNOWN_SUPPORT_ORIGIN');
  assert.throws(()=>measureLong(a.result,{additionalSupports:new Map([[0,[{x:0,y:0}]]])}));
  assert.ok(run({}, {maxPallets:1},{additionalSupports,allowMultiple:true}).error);
});
test('P14 all mapped cells are claimed together, including empty locks and occupied positions',()=>{
  const {long}=run({width:190,quantity:2});
  const mapping=new Map(long.groups.map(g=>[g.index,new Map(g.cells.map(c=>[c.id,'cell-'+(c.y+g.originRow)]))]));
  const saved=structuredClone(mapping);
  const ok=reserveCells(long,mapping);
  assert.equal(ok.held,false);assert.equal(ok.claims.length,4);
  for(const mode of ['locked','blocked']){
    const r=reserveCells(long,mapping,{[mode]:['cell-1']});
    assert.equal(r.reason,'OCCUPANCY_CONFLICT');assert.equal(r.claims.length,0);
  }
  assert.deepEqual(mapping,saved);
  assert.equal(reserveCells(long,new Map()).reason,'MISSING_MAPPING');
  mapping.get(1).set('S(0,0)','cell-0');
  assert.equal(reserveCells(long,mapping).reason,'OCCUPANCY_CONFLICT');
});
test('P14 manual X retains the second long piece exactly, new and prior anchors, and rejects stale edits',()=>{
  const a=run({quantity:2,width:190});
  const before=structuredClone(a.result);
  const moved=moveLong(a.result,a.rows,a.config,'a:1',32);
  assert.equal(moved.result.placements[0].x,32);
  assert.deepEqual(moved.result.placements[1],before.placements[1]);
  assert.deepEqual(a.result,before);
  assert.equal(moved.result.placements[0].localY,before.placements[0].localY);
  const again=moveLong(moved.result,a.rows,moved.config,'a:2',34);
  assert.equal(again.result.placements[0].x,32);
  assert.equal(again.result.placements[1].x,34);
  assert.equal(measureLong(again.result).status,'REVIEW');
  assert.ok(moveLong(a.result,a.rows,a.config,'a:1',-52).error);
  assert.ok(moveLong(a.result,a.rows,{...a.config,mirrored:true},'a:1',32).error);
  const bad=structuredClone(again.result);bad.placements[0].x++;
  hasIssue(measureLong(bad),'MANUAL_ANCHOR');
  const anchor=again.config.manualXAnchors['a:1'];
  assert.ok(run({width:190},{manualXAnchors:{'a:1':{...anchor,w:194}}}).error);
});
test('P14 stack strength cannot be inferred from fit or defeat a supplied cap',()=>{
  const row={width:190,quantity:2,stackable:true};
  const a=run(row);
  assert.equal(a.long.physical,1);assert(a.long.unknown.includes('BEARING'));
  assert.ok(moveLong(a.result,a.rows,a.config,'a:1',40).error);
  const weak=run({...row,maxStackLoadKg:499});
  assert.equal(weak.long.physical,2);
  assert.equal(weak.result.placements.every(b=>b.z===0),true);
  const b=structuredClone(a.result);
  b.placements[1].weight=1;
  hasIssue(measureLong(b),'MANIFEST_MISMATCH');
});
