import assert from 'node:assert/strict';
import test from 'node:test';
import { TC_MCZ_RECORDED,TC_MCZ_CONDITIONAL,profileRef,positionGeometry } from '../src/profiles/aircraft-profiles.mjs';
import { pruneRectangles,rectangleUnionArea,subtractRectangle,usableFootprint } from '../src/packing/maximal-space.mjs';
import { runPackingV2 } from '../src/packing/optimizer-v2.mjs';
import { runPmcEngine } from '../src/packing/run-pmc-engine.mjs';
import { runPacking,DEFAULT_CONFIG } from '../src/pmc-engine.mjs';
import { validateSingleLayerCandidate } from '../src/geometry/validate-placement.mjs';
import { validateGeometryPlan } from '../src/geometry/validate-plan.mjs';
import { preparePmcTransfer } from '../src/pmc-aircraft.mjs';

const footprint=usableFootprint(TC_MCZ_RECORDED.deck);
const recorded={maxPallets:1,geometryProfile:profileRef(TC_MCZ_RECORDED)};
const conditional={...recorded,geometryProfile:profileRef(TC_MCZ_CONDITIONAL)};
const box=(id,changes={})=>({id,name:id,width:100,length:100,height:50,quantity:1,
 allowRotation:false,stackable:false,orientationMode:'upright',...changes});
const dimensions=(x0,y0,x1,y1)=>({x0,y0,x1,y1});
const inRect=(a,b)=>a.x0>=b.x0&&a.y0>=b.y0&&a.x1<=b.x1&&a.y1<=b.y1;
const overlap=(a,b)=>a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0;

test('initializes free space from the immutable source profile',()=>{
  assert.deepEqual(footprint,{x0:85,y0:85,x1:2353.4,y1:3090});
});
test('splits occupied space into maximal overlapping strips and accounts for union only',()=>{
  const free=subtractRectangle([dimensions(0,0,10,8)],dimensions(3,2,7,6));
  assert.deepEqual(free,[
    dimensions(0,0,10,2),dimensions(0,0,3,8),dimensions(7,0,10,8),dimensions(0,6,10,8),
  ]);
  assert.equal(rectangleUnionArea(free),64);
});
test('duplicates and containment are removed while feasible rectangles survive',()=>{
  const a=dimensions(0,0,8,7), b=dimensions(4,4,9,9);
  assert.deepEqual(pruneRectangles([a,a,dimensions(1,1,2,2),b]),[a,b]);
  const occupied=[dimensions(1,1,3,3),dimensions(4,2,5,6)];
  const free=occupied.reduce(subtractRectangle,[dimensions(0,0,7,7)]);
  for (const rect of free) assert.ok(occupied.every(block=>!overlap(block,rect)));
  for(let x=0;x<7;x++)for(let y=0;y<7;y++)for(let x1=x+1;x1<=7;x1++)for(let y1=y+1;y1<=7;y1++) {
    const probe=dimensions(x,y,x1,y1);
    if(occupied.every(block=>!overlap(block,probe))) assert.ok(free.some(rect=>inRect(probe,rect)),JSON.stringify(probe));
  }
});
test('places one exact footprint and keeps a narrow residual viable',()=>{
  const full=runPackingV2([box('full',{width:226.84,length:300.5})],recorded);
  assert.equal(full.summary.placedCount,1);
  assert.equal(full.geometryReview.checks.footprint.status,'PASS');
  const mixed=runPackingV2([box('large',{width:215.84,length:300.5}),box('slender',{width:11,length:300.5})],recorded);
  assert.equal(mixed.summary.placedCount,2);
  assert.equal(mixed.summary.palletCount,1);
  assert.equal(mixed.geometryReview.checks.collision.status,'PASS');
});
test('tries only explicit yaw alternatives and holds unknown upright permission',()=>{
  const turn=box('a',{width:250,length:150,allowRotation:true});
  const r=runPackingV2([turn],recorded);
  assert.equal(r.summary.placedCount,1);
  assert.equal(r.placements[0].rotated,true);
  assert.equal(runPackingV2([{...turn,allowRotation:undefined}],recorded).summary.placedCount,0);
  const held=runPackingV2([{...turn,orientationMode:undefined}],recorded);
  assert.equal(held.summary.heldCount,1);
  assert.equal(held.summary.unplacedCount,0);
  assert.equal(held.unplaced[0].disposition,'HELD');
});
test('conditional geometry rejects a lower crossed band and accepts exact roof contact',()=>{
  const fits=box('boundary',{width:95.34,height:243.8});
  assert.equal(runPackingV2([fits],conditional).summary.placedCount,1);
  const crossed=runPackingV2([{...fits,width:95.35}],conditional);
  assert.equal(crossed.summary.placedCount,0);
  assert.equal(crossed.summary.unplacedCount,1);
  assert.equal(crossed.geometryReview.checks.actualContour.status,'UNKNOWN');
  assert.equal(roofFitWithMirror(fits),1);
  function roofFitWithMirror(row) { return runPackingV2([row],{...conditional,mirrored:true}).summary.placedCount; }
});
test('incremental validator rejects footprint, positive collision and fabricated dimensions',()=>{
  const p=TC_MCZ_RECORDED, g=positionGeometry(p);
  const a={row:box('a'),ordinal:1};
  const c={id:'a:1',x:85,y:85,z:0,h:500,w:1000,l:1000};
  assert.equal(validateSingleLayerCandidate({...c,x:84.9},a,p,g,[]).code,'FOOTPRINT');
  assert.equal(validateSingleLayerCandidate({...c,h:499},a,p,g,[]).code,'DIMENSION_MISMATCH');
  assert.equal(validateSingleLayerCandidate(c,a,p,g,[{...c,x:1084.9}]).code,'POSITIVE_OVERLAP');
  assert.equal(validateSingleLayerCandidate(c,a,p,g,[{...c,x:1085}]).eligible,true);
});
test('final validator checks original dimensions, engine mode and upper-layer corruption',()=>{
  const rows=[box('a',{quantity:2,stackable:true})];
  const r=runPackingV2(rows,recorded);
  assert.equal(r.summary.placedCount,2);
  const corrupt=structuredClone(r);
  const original=corrupt.placements[0];
  Object.assign(corrupt.placements[1],{x:original.x,y:original.y,z:original.h});
  assert.equal(validateGeometryPlan({rows,config:r.config,result:corrupt,fresh:true}).checks.input.status,'FAIL');
  corrupt.placements[1].z=0;
  assert.equal(validateGeometryPlan({rows,config:r.config,result:corrupt,fresh:true}).checks.collision.status,'FAIL');
  assert.throws(()=>preparePmcTransfer(r),/V2 araştırma/);
  assert.equal(r.optimization.operationalApproved,false);
});
test('unknown identities never fall back; invalid cases are not eligible',()=>{
  assert.equal(runPackingV2([box('a')],{...recorded,geometryProfile:{id:'unknown',revision:1}}).optimization.termination,'INVALID_INPUT');
  assert.equal(runPackingV2([box('a')],{...recorded,allowOverhang:true}).optimization.termination,'INVALID_INPUT');
});
test('input order does not alter stable identity tie-breaks',()=>{
  const rows=['c','a','b'].map(id=>box(id));
  const a=runPackingV2(rows,recorded), b=runPackingV2([...rows].reverse(),recorded);
  assert.deepEqual(a.placements,b.placements);
  assert.equal(a.optimization.candidatesGenerated,b.optimization.candidatesGenerated);
  assert.equal(a.optimization.sortingStrategy,b.optimization.sortingStrategy);
});
test('candidate budget preserves a validated incumbent and cancellation is explicit',()=>{
  const rows=[box('a',{width:226.84,length:300.5}),box('b')];
  const r=runPackingV2(rows,recorded,{candidateBudget:2});
  assert.equal(r.optimization.termination,'CANDIDATE_LIMIT');
  assert.equal(r.optimization.candidatesGenerated,1);
  assert.equal(r.optimization.searchWork,2);
  assert.equal(r.optimization.feasibilityProbes,1);
  assert.equal(r.summary.placedCount,1);
  assert.equal(r.geometryReview.checks.footprint.status,'PASS');
  const measured=runPackingV2(rows,recorded,{candidateBudget:40});
  assert.ok(measured.optimization.feasibilityProbes>0);
  assert.ok(measured.optimization.searchWork<=40);
  const controller=new AbortController();
  let incumbent;
  const interrupted=runPackingV2(rows,recorded,{signal:controller.signal,onIncumbent:result=>{
    incumbent=result;controller.abort();
  }});
  assert.equal(interrupted.optimization.termination,'CANCELLED');
  assert.deepEqual(interrupted.placements,incumbent.placements);
  assert.equal(runPackingV2(rows,recorded,{timeBudgetMs:0}).optimization.termination,'TIME_LIMIT');
  const stopped=runPackingV2(rows,recorded,{signal:AbortSignal.abort()});
  assert.equal(stopped.optimization.termination,'CANCELLED');
  assert.equal(stopped.summary.placedCount,0);
});
test('legacy remains dispatcher default and long mode keeps its established engine',()=>{
  const rows=[box('a',{quantity:2,stackable:true})];
  assert.deepEqual(runPmcEngine(rows,DEFAULT_CONFIG),runPacking(rows,DEFAULT_CONFIG));
  assert.equal(runPmcEngine(rows,{...DEFAULT_CONFIG,longCargo:true}).optimization,undefined);
});

test('independent review rejects copied pallet corruption and enforces single-layer permissions under ZX-11',()=>{
  const source=box('cargo',{width:50,length:100,height:60,allowRotation:true});
  const rows=[source];
  const result=runPackingV2(rows,{...recorded,geometryProfile:undefined});
  const check=(values,output)=>validateGeometryPlan({rows:values,config:result.config,result:output,fresh:true});
  const indexes=result.pallets[0].index;
  for (const changed of [
    {...result.placements[0],x:999},
    {...result.placements[0],w:60},
    {...result.placements[0],id:'foreign:1'},
    {...result.placements[0],weight:999},
  ]) {
    assert.equal(check(rows,{...result,pallets:[{index:indexes,items:[changed]}]}).checks.physicalPmc.status,'FAIL');
  }
  const reviewChanged=(input,fields)=>{
    const placement={...result.placements[0],...fields};
    return check([input],{...result,placements:[placement],pallets:[{index:indexes,items:[placement]}]});
  };
  assert.equal(reviewChanged({...source,orientationMode:null},{}).checks.orientation.status,'UNKNOWN');
  assert.equal(reviewChanged({...source,orientationMode:'all'},
    {orientationFace:'side-width',w:60,l:100,h:50}).checks.orientation.status,'FAIL');
  assert.equal(reviewChanged({...source,allowRotation:null},{w:100,l:50,rotated:true}).checks.orientation.status,'UNKNOWN');
  assert.equal(reviewChanged({...source,allowRotation:false},{w:100,l:50,rotated:true}).checks.orientation.status,'FAIL');
  assert.equal(reviewChanged(source,{z:1e-9}).checks.input.status,'FAIL');
  assert.equal(reviewChanged(source,{touchedPallets:[0,1]}).checks.physicalPmc.status,'FAIL');
});
