import {solveStudy} from '../next/solve.mjs';
import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';
import {validatePmcCandidate} from '../../pmc-candidate-validation.mjs';
import {canonicalHash} from '../../profiles/profile-hash.mjs';
import {frozenChain} from '../next/neighborhood.mjs';
import {mechanics} from '../next/mechanics.mjs';
import {balanceBasis,measureLayout} from '../p04/stability.mjs';
import {shipmentManifest,verifyShipmentPlan,ManifestError,record} from '../hub/manifest.mjs';
import {shipmentOrders} from '../hub/order.mjs';
import {capacityReason,removalChoices,floorWaste,goalSet,frontier,bestFor,goals} from '../hub/options.mjs';
import {compileFlight,remainingPositionBound} from '../hub/capacity.mjs';
import {fitFlight,replayFlight} from '../hub/flight.mjs';

const fail=code=>{throw new ManifestError(code);};
const envelope={operationalApproved:false,operationalStatus:'UNKNOWN',transferAllowed:false,applied:false};
function bound(v,lo,hi){
  if(!Number.isInteger(v)||v<lo||v>hi)fail('SEARCH_LIMIT');return v;
}
const idKey=b=>[b.id,b.rowId,b.palletIndex,b.x,b.y,b.z,b.w,b.l,b.h,b.orientationFace,
  b.rotated,b.weight,[...b.supportIds].sort()];
const placementKey=boxes=>JSON.stringify(boxes.map(idKey).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
function lockContext(m,options){
  const {lockedIds=[],incumbent}=options;
  if(!Array.isArray(lockedIds)||new Set(lockedIds).size!==lockedIds.length)fail('INVALID_LOCKS');
  if(!incumbent&&lockedIds.length)fail('LOCK_SOURCE_REQUIRED');
  if(!incumbent)return {lockedIds,pinned:new Set(),verifiedAnchor:[],key:'[]'};
  const check=evaluateCandidate({originalRows:m.rows,currentConfiguration:m.config,
    result:incumbent,action:'accept-standard'});
  if(!check.permitted||!validatePmcCandidate(m.rows,incumbent.config,incumbent).valid||
    mechanics(incumbent,{rows:m.rows}).violations.length)fail('STALE_LOCK_SOURCE');
  const frozen=frozenChain(incumbent.placements,new Set(lockedIds));
  const anchor=incumbent.placements.filter(b=>frozen.has(b.id));
  if(anchor.length!==frozen.size||anchor.some(b=>!m.pieces.has(b.id)))fail('LOCK_MISSING');
  return {lockedIds,verifiedAnchor:anchor,pinned:new Set(anchor.map(b=>m.pieces.get(b.id).awb)),
    key:placementKey(anchor)};
}
function matchesLocks(locks,plan){
  const required=new Set(locks.verifiedAnchor.map(b=>b.id));
  return placementKey(plan.placements.filter(b=>required.has(b.id)))===locks.key;
}
function countReject(d,reason){
  d.rejected[reason]=(d.rejected[reason]??0)+1;
}
function considerGeometry(m,rows,held,options,locks,diagnostic,flight){
  const pool=[],seen=new Set();
  function collect({id,result,metrics}){
    diagnostic.geometries++;
    if(result.unplaced?.length||!result.placements.length)return countReject(diagnostic,'INCOMPLETE_PLAN');
    const k=placementKey(result.placements);
    if(seen.has(k))return;
    seen.add(k);
    if(!matchesLocks(locks,result))return countReject(diagnostic,'LOCK_CHANGED');
    let shipments;
    try{shipments=verifyShipmentPlan(m,result,held,options);}
    catch(error){if(error instanceof ManifestError)return countReject(diagnostic,error.code);throw error;}
    const gate=evaluateCandidate({originalRows:rows,currentConfiguration:m.config,result,action:'export',requireComplete:true});
    if(!gate.permitted)return countReject(diagnostic,'SOURCE_VALIDATION');
    pool.push({id,result,metrics:{...metrics},shipments,wasteM2:floorWaste(result),flight:null});
  }
  const opts={...options.search,quality:false,lockedIds:locks.lockedIds,verifiedAnchor:locks.verifiedAnchor,onVerified:collect};
  if(!held.length&&options.incumbent)opts.incumbent=options.incumbent;
  // Run the unchanged comparator first, then supply extra strategies under
  // a separate budget. Extra starts cannot starve the original search.
  const plain=solveStudy(rows,m.config,{...opts,foundation:true});
  if(!held.length)diagnostic.reference=plain.result?{pieces:plain.result.placements.length,
    pallets:plain.result.pallets.length,unplaced:plain.result.unplaced.length}:null;
  const extra=solveStudy(rows,m.config,{...opts,shipments:shipmentOrders(m,options,flight)});
  for(const result of [plain,extra]){
    diagnostic.work+=result.diagnostics?.next?.counters.work??0;
    diagnostic.iterations+=result.diagnostics?.next?.counters.iterations??0;
    diagnostic.improvements+=result.diagnostics?.next?.counters.improvements??0;
    if(result.diagnostics?.next?.termination==='WORK_LIMIT')diagnostic.workLimited=true;
  }
  if(!pool.length)countReject(diagnostic,'NO_COMPLETE_GEOMETRY');
  return pool;
}
function shortlist(pool,limit){
  if(pool.length<=limit)return pool;
  const selected=new Set();
  for(const goal of goals){
    const best=bestFor(pool,goal);
    if(best)selected.add(best);
  }
  for(const prefix of ['position-mass','position-space','spread']){
    const guided=bestFor(pool.filter(p=>p.id.startsWith(prefix)),'recommended');
    if(guided)selected.add(guided);
  }
  const types=new Set();
  for(const c of pool){
    const key=JSON.stringify(c.shipments.pallets.map((p,i)=>[p.netKg,p.volumeM3,p.firstStop,
      c.metrics.decks[i].fitsBoth,c.result.pallets[i].metrics.maxHeight]));
    if(!types.has(key)){types.add(key);selected.add(c);}
  }
  return [...new Set([...selected,...pool])].slice(0,limit);
}
function forSubset(m,f,held,options,locks,diag){
  diag.subsets++;
  const kept=m.list.filter(g=>!held.includes(g.awb));
  const reason=capacityReason(kept,f);
  if(reason){countReject(diag,reason);return [];}
  const rows=m.rows.filter(r=>!held.includes(r.awb));
  const pool=considerGeometry(m,rows,held,options,locks,diag,f);
  if(!f)return pool;
  const candidates=shortlist(pool,options.maxLayouts);
  diag.layoutsSkipped+=pool.length-candidates.length;
  const results=[];
  for(const c of candidates){
    const checked=fitFlight(m,c.result,c.shipments,f,options);
    diag.flightTrials++;diag.beamPruned+=checked.pruned??0;
    if(!checked.ok){countReject(diag,checked.reason);continue;}
    results.push({...c,flight:checked});
  }
  return results;
}
function proposalMetrics(plan,metrics,wasteM2,rows){
  const {decks,...shape}=metrics;
  const mechanical=mechanics(plan,{rows});
  return {...shape,top:Math.max(...plan.placements.map(b=>b.z+b.h)),wasteM2,
    unknownStrength:mechanical.pieces.filter(p=>p.capacity==='UNKNOWN').length};
}
function buildReport(m,f,pool,options,diag){
  // Do not offer to remove a second AWB if a verified plan keeps it on the
  // very same flight alongside every retained shipment.
  const feasible=pool;
  pool=feasible.filter(a=>!feasible.some(b=>b.shipments.held.length<a.shipments.held.length&&
    b.shipments.held.every(k=>a.shipments.held.includes(k))));
  diag.redundantOptions=feasible.length-pool.length;
  const best=goalSet(pool),indices=new Map(),plans=[];
  function include(c){
    if(!c)return null;
    if(indices.has(c))return indices.get(c);
    const id='S'+(plans.length+1);
    indices.set(c,id);
    const {result,shipments,metrics,flight,wasteM2}=c;
    plans.push({id,method:c.id,shipments,metrics:proposalMetrics(result,metrics,wasteM2,result.validationOrigin.rows),
      flight,plan:result,simulationOnly:true,requiresOffloadApproval:!!shipments.held.length,
      sourceHash:m.fingerprint});
    return id;
  }
  const goalIds=Object.fromEntries(goals.map(goal=>[goal,include(best[goal])]));
  const byHold=new Map();
  for(const c of pool)if(c.shipments.held.length){
    const key=JSON.stringify(c.shipments.held);
    if(!byHold.has(key))byHold.set(key,[]);
    byHold.get(key).push(c);
  }
  const choices=[...byHold.values()].map(g=>bestFor(g,'recommended'));
  const front=frontier(choices);
  const ordered=[...new Set([...front,...choices])];
  const alternatives=ordered.slice(0,options.maxAlternatives)
    .map(c=>({id:include(c),nonDominated:front.includes(c)}));
  diag.valid=pool.length;diag.offloadSets=choices.length;diag.otherOptions=choices.length-alternatives.length;
  const full=best.recommended&&!byHold.size;
  return {...envelope,status:full?f?'FLIGHT_SIMULATION':'PALLET_SIMULATION':
    alternatives.length?'REVIEW_OPTIONS':'NO_COMPLETE_PLAN',
    complete:!!full,selected:full?goalIds.recommended:null,
    requiresDecision:!full,flightScope:f?.scope??null,totals:m.totals,
    inputGroups:m.groups.size,coverage:m.coverage,fingerprint:m.fingerprint,goals:goalIds,
    alternatives,plans,diagnostics:diag};
}
function optionsFor(input){
  if(!record(input))fail('INVALID_OPTIONS');
  if(input.flight!=null&&!record(input.flight))fail('FLIGHT_REQUIRED');
  if(input.incumbent!=null&&(!record(input.incumbent)||!Array.isArray(input.incumbent.placements)))
    fail('STALE_LOCK_SOURCE');
  const {allowMixedDestinations=false}=input;
  if(typeof allowMixedDestinations!=='boolean')fail('MIX_PERMISSION');
  return {allowMixedDestinations,stops:input.stops,spread:bound(input.spread??2,1,30),
    incumbent:input.incumbent,lockedIds:input.lockedIds,
    maxSubsets:bound(input.maxSubsets??18,0,64),maxLayouts:bound(input.maxLayouts??10,4,40),
    maxAlternatives:bound(input.maxAlternatives??6,1,24),beam:bound(input.beam??32,1,128),
    search:{work:bound(input.work??120000,1000,500000),iterations:bound(input.iterations??18,0,60),
      seed:bound(input.seed??173,0,0xffffffff)}};
}
function calculate(rows,config,input){
  const options=optionsFor(input);
  const m=shipmentManifest(rows,config,options);
  if(balanceBasis(m.config).invalid)fail('PMC_INPUT');
  if(input.flight&&m.totals.netKg===null)fail('PIECE_MASS_REQUIRED');
  const f=input.flight?compileFlight(m,input.flight):null;
  if(f)f.bound=remainingPositionBound(f);
  const locks=lockContext(m,options);
  const d={subsets:0,geometries:0,flightTrials:0,layoutsSkipped:0,work:0,iterations:0,improvements:0,workLimited:false,
    beamPruned:0,subsetLimited:false,rejected:{},reference:null};
  let pool=forSubset(m,f,[],options,locks,d);
  d.fullLoadRejected=pool.length?{}:{...d.rejected};
  d.positionBound=f?.bound??null;
  // A missing profile is not a reason to offer cargo removals. Keep usable
  // complete plans, but explain which additional data a failed search needs.
  if(!pool.length&&(f?.missingRoute.length||f?.missingArms.length||f?.missingLower.length)){
    const reason=f.missingRoute.length?'DOOR_ACCESS':f.missingArms.length?'POSITION_ARM_REQUIRED':'LOWER_PROFILE_INCOMPLETE';
    return {...buildReport(m,f,[],options,d),status:'NEEDS_INPUT',reason};
  }
  if(!pool.length&&m.list.length>1){
    const alternatives=removalChoices(m,locks.pinned,f,options.maxSubsets);
    d.subsetLimited=alternatives.bounded;
    for(const held of alternatives.options){
      const tried=forSubset(m,f,held,options,locks,d);
      // Keep all four objectives of a feasible subset without retaining
      // every search intermediate in memory.
      pool.push(...new Set(Object.values(goalSet(tried)).filter(Boolean)));
    }
  }
  return buildReport(m,f,pool,options,d);
}

export function planShipments(rows,config={},input={}){
  try{return calculate(rows,config,input);}
  catch(error){
    if(!(error instanceof ManifestError))throw error;
    return {...envelope,status:'NEEDS_INPUT',reason:error.code,complete:false,
      requiresDecision:true,selected:null,plans:[],alternatives:[],goals:{}};
  }
}

// Standalone verification starts with a fresh manifest and current limits.
// Search summaries and candidate flags are never considered evidence.
function verifyProposal(rows,config,input,proposal){
  const options=optionsFor(input);
  const m=shipmentManifest(rows,config,options),locks=lockContext(m,options);
  const {plan,shipments}=proposal;
  if(proposal.sourceHash!==m.fingerprint||!matchesLocks(locks,plan))return {ok:false,reason:'CHANGED_INPUT'};
  const held=shipments.held;
  const kept=m.rows.filter(r=>!held.includes(r.awb));
  const actual=verifyShipmentPlan(m,plan,held,options);
  if(canonicalHash(actual)!==canonicalHash(shipments))return {ok:false,reason:'SHIPMENT_MISMATCH'};
  const basis=balanceBasis(m.config);
  if(basis.invalid||proposal.simulationOnly!==true||proposal.requiresOffloadApproval!==!!held.length)
    return {ok:false,reason:'PROPOSAL_MISMATCH'};
  const metrics=measureLayout(plan,basis);
  if(!metrics||canonicalHash(proposalMetrics(plan,metrics,floorWaste(plan),kept))!==canonicalHash(proposal.metrics))
    return {ok:false,reason:'METRICS_MISMATCH'};
  if(input.flight){
    if(!proposal.flight)return {ok:false,reason:'NO_FLIGHT'};
    const checked=replayFlight(m,plan,held,proposal.flight.assignments,compileFlight(m,input.flight),options);
    if(checked.ok){
      const {visited,pruned,...claims}=proposal.flight;
      if(canonicalHash(checked)!==canonicalHash(claims))return {ok:false,reason:'CHANGED_FLIGHT'};
    }
    return checked;
  }
  const gate=evaluateCandidate({originalRows:kept,currentConfiguration:m.config,result:plan,action:'export',requireComplete:true});
  return {ok:!proposal.flight&&gate.permitted&&validatePmcCandidate(kept,plan.config,plan).valid&&
    !mechanics(plan,{rows:kept}).violations.length,operationalApproved:false};
}
export function replayProposal(rows,config={},input={},proposal){
  try{return verifyProposal(rows,config,input,proposal);}
  catch(error){
    return {ok:false,reason:error instanceof ManifestError?error.code:'INVALID_PROPOSAL',operationalApproved:false};
  }
}
