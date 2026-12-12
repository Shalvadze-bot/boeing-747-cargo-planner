// Run this script from either checkout (argument: repository root).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const moduleAt = path => import(pathToFileURL(resolve(root,path)));
const { unzipSync, strFromU8 } = createRequire(resolve(root,'package.json'))('fflate');
const [
  { runPacking, DEFAULT_CONFIG },
  { runLongCargo },
  { AIRCRAFT_RIGHT_POINTS, contourOutline, contourHeight, contourWidthAtHeight, contourArea },
  { validatePlan },
  { canonicalJson, PROFILES },
  { stampPlannerResult, validatePlannerResult },
  { evaluateCandidate },
  { importPmcPallets },
  { acceptedAircraftAssignment, evaluateAircraftPmc },
  { makePmcSnapshot, expandPmcSnapshot },
  { createPmcWorkbook },
  { slots, place, optimize },
] = await Promise.all([
  'src/pmc-engine.mjs','src/pmc-long-cargo.mjs','src/pmc-right-contour.mjs','src/p03/validation/validate-plan.mjs',
  'src/p03/geometry/profile-registry.mjs','src/p03/planner-validation.mjs','src/p03/candidate-gateway.mjs',
  'src/pmc-aircraft.mjs','src/p03/aircraft-gateway.mjs','src/plan-history.mjs','src/pmc-workbook.mjs','src/engine.mjs',
].map(moduleAt));

const config = {...DEFAULT_CONFIG,maxPallets:1};
const piece = (id, overrides={}) => ({
  id,name:id,width:85,length:85,height:25,quantity:1,weight:100,stackable:false,
  allowRotation:false,orientationMode:'upright',...overrides,
});
const digest = value => createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(value)))).digest('hex');
const gate = (rows,result,c,action) => evaluateCandidate({originalRows:rows,result,currentConfiguration:c,action});
const pack = (rows,c,strategy) => stampPlannerResult(
  c.longCargo ? runLongCargo(rows,c,strategy) : runPacking(rows,c,strategy),rows,c);
const overview = (result,assessment) => ({
  ...result.summary, verdict:assessment.report.simulationGeometryStatus,
  completeness:assessment.report.completeness, operational:assessment.report.operationalStatus,
  placements:result.placements.map(({id,x,y,z,w,l,h,supportId,supportIds})=>({id,x,y,z,w,l,h,supportId,supportIds})),
  roofMarginsMm:assessment.report.placementReports.map(piece => piece.checks.find(check=>check.checkId==='C07')?.signedMargin ?? null),
});

function comparePacking(rows,c,strategy) {
  const result = pack(rows,c,strategy);
  const assessment = validatePlannerResult(result,rows);
  assert.ok(assessment.report);
  return {result,assessment,summary:overview(result,assessment),sha256:digest({rows,c,strategy,result,assessment})};
}

const singleRows = [piece('F1',{height:200})];
const single = comparePacking(singleRows,config);
const multilayer = comparePacking([piece('S1',{width:200,length:290,height:45,quantity:3,stackable:true})],config);
const partial = comparePacking([piece('U1',{width:200,length:290,height:45,quantity:2})],config);
const longRows = [piece('L1',{length:400,width:80,height:60,quantity:2})];
const longConfig = {...config,longCargo:true,longCargoAlignment:'center'};
const long = comparePacking(longRows,longConfig);
const manual = comparePacking(longRows,{...longConfig,manualXAnchors:{
  'L1:1':{x:25,y:long.result.placements[0].localY,w:80,l:400,h:60,rotated:false},
}},'heavy_first');
assert.deepEqual(multilayer.result.placements.map(box=>box.z),[0,45,90]);
assert.equal(partial.result.unplaced.length,1);
assert.equal(long.result.placements[0].overhang.front,41.25);
assert.equal(manual.result.placements[0].alignment,'manual');

const sourceRows = [piece('A1',{height:200,quantity:2})];
const sourceConfig = {...config,maxPallets:2};
const source = pack(sourceRows,sourceConfig);
const transferArgs={cargo:[],plan:{},locked:[],result:source,weights:source.pallets.map(()=>260)};
const right = importPmcPallets(transferArgs);
const rotated = importPmcPallets({...transferArgs,rotationPermission:'allowed'});
const heldRows = [piece('H1',{width:200,length:290,height:45,quantity:2})];
const heldSource = pack(heldRows,sourceConfig);
assert.equal(heldSource.pallets.length,2);
const held = importPmcPallets({...transferArgs,result:heldSource,weights:[260,260]});
const probe = slot => slots.find(s=>s.id===slot);
const heldReport = evaluateAircraftPmc(held.added[0],probe('M02')).validationReport;
assert.equal(heldReport.heldCount,1);
const wrongSide = acceptedAircraftAssignment(right.added[0],probe('M01'));
assert.equal(wrongSide.permitted,false);
// V48 rejects an unbalanced single-pallet batch even when rotation is allowed.
for (const batch of [right, rotated]) {
  assert.deepEqual(batch.plan,{});
  assert.deepEqual(batch.waiting.map(item=>item.id),['PAL-01']);
}
assert.equal(acceptedAircraftAssignment(rotated.added[0],probe('M01')).permitted,true);
assert.deepEqual(held.plan,{M13:'PAL-01',M16:'PAL-02'});

const {at,...snapshot} = makePmcSnapshot(single.result,singleRows,config);
const expanded = expandPmcSnapshot({...snapshot,at:'2026-12-10T00:00:00.000Z'});
assert.ok(gate(singleRows,expanded,config,'restore').permitted);
const stale = gate([{...singleRows[0],quantity:2}],expanded,config,'restore');
assert.equal(stale.permitted,false);
const book = createPmcWorkbook(single.result,{originalRows:singleRows,currentConfiguration:config});
const workbook = Object.fromEntries(Object.entries(unzipSync(book)).map(([name,bytes])=>[name,strFromU8(bytes)]));
const {presets} = await moduleAt('tests/p03-fixtures/presets.mjs');
const edge = [0,1,2,7,8,38].map(i=>validatePlan(presets[i].input));
const contour = {
  profiles:PROFILES.map(({id,revision,hash})=>({id,revision,hash})), outline:contourOutline(),
  mirrored:contourOutline(true), source:AIRCRAFT_RIGHT_POINTS,
  queries:Array.from({length:2440},(_,i)=>[contourHeight(i/10),contourHeight(i/10,true),contourWidthAtHeight(i/10)]),
  area:contourArea(8.5,235.34),
};

const packing=[['single',single],['multilayer',multilayer],['partial',partial],['long',long],['manualLong',manual]];
const summary=Object.fromEntries(packing.map(([name,{summary,sha256}])=>[name,{sha256,...summary}]));
const simulation = {
  ...summary,
  contour:{sha256:digest(contour),points:AIRCRAFT_RIGHT_POINTS.length,profiles:contour.profiles},
  boundaryAndVerticalPolicy:{sha256:digest(edge),statuses:edge.map(report=>report.simulationGeometryStatus)},
  aircraft:{sha256:digest({slots,right,rotated,held,wrongSide,
    manual:place(right.plan,right.cargo,right.added[0].id,'M01'),
    optimized:optimize(right.cargo,right.plan,[])}),
    right:right.plan,rotated:rotated.plan,wrongSide:wrongSide.permitted,heldCount:heldReport.heldCount},
  history:{sha256:digest({snapshot,expanded,stale}),stale:stale.freshnessStatus},
  workbook:{sha256:digest(workbook),sheets:Object.keys(workbook).filter(name=>/^xl\/worksheets\/sheet/.test(name))},
};
console.log(JSON.stringify(simulation,null,2));
