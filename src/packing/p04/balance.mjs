// PMC simulation. Compare the normal P04 winner with a shorter layout
// after attempting to rebalance it on the same authorized support surfaces.
// No piece changes its face, height, deck, support IDs or load path in a move.
import {PMC,assemblePacking, preparePacking, supportCoverage} from '../../pmc-engine.mjs';
import {optimizePmc, P04_VERSION} from '../p04/optimizer.mjs';
import {balanceBasis,centerLayout,balanceStacks,measureLayout} from '../p04/stability.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {validatePmcCandidate} from '../../pmc-candidate-validation.mjs';
import {stampPlannerResult} from '../../p03/planner-validation.mjs';
import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';
const EPS=1e-6;

// Cut the support graph at each occupied height. Move mutually supported
// upper cartons together, including all descendants, never just one parent.
function* groups(items) {
  const levels=[...new Set(items.map(b=>b.z).filter(z=>z>EPS))].sort((a,b)=>a-b);
  for(const z of levels) {
    const upper=items.filter(b=>b.z>=z-EPS);
    const parent=new Map(items.map(b=>[b.id,b.id]));
    function root(id) {
      while (id!==parent.get(id)) id=parent.get(id);
      return id;
    }
    for(const b of upper) for(const id of b.supportIds)parent.set(root(b.id),root(id));
    const connected=new Map();
    for(const b of upper){
      const key=root(b.id);
      if(!connected.has(key))connected.set(key,[]);
      connected.get(key).push(b);
    }
    for(const group of connected.values())if(group.some(b=>Math.abs(b.z-z)<EPS))yield group;
  }
}

function unchangedSupport(placements) {
  return placements.every(b=>{
    if (b.z===0) return true;
    const contact=supportCoverage(b,placements);
    return contact.fullySupported && b.supportIds.length===contact.supportIds.length &&
      contact.supportIds.every(id=>b.supportIds.includes(id));
  });
}

function measure(result,basis) {
  const metrics=measureLayout(result,basis);
  if(!metrics || metrics.meanOffset==null)return null;
  return {result,...metrics,top:Math.max(...result.placements.map(b=>b.z+b.h))};
}

// Reduced height alone must never pay for a worse peak ratio, heavier-on-
// lighter arrangement, more pallets or worse centre estimate.
function improves(a,b) {
  if(!a || a.placed!==b.placed || a.pmcs!==b.pmcs || a.bilateral<b.bilateral)return false;
  const measures=['inversions','peak','raised','top','meanHeight','worstOffset','meanOffset'];
  return measures.every(k=>a[k]<=b[k]+EPS) && measures.some(k=>a[k]<b[k]-EPS);
}

export function automaticStudy(originalRows,currentConfiguration) {
  const main=optimizePmc(originalRows,currentConfiguration,'p04');
  const {rows,config}=normalizePmcInput(originalRows,currentConfiguration);
  if(!main.evaluation?.permitted || main.evaluation.completeness!=='COMPLETE' ||
    main.diagnostics?.referenceCapped || !main.result.placements.length ||
    config.longCargo || config.allowOverhang || config.manualXAnchors || config.highEdgeAnchors ||
    rows.some(r=>!(r.weight>0))) return main;
  const basis=balanceBasis(config);
  const start=measure(main.result,basis);
  if(!start)return main;
  const {items,result:template}=preparePacking(rows,config);
  const rebuild=(source,placements)=>assemblePacking(template,items.length,{
    placements,unplaced:source.unplaced,allocated:source.pallets.length,
  });
  let winner=start,remaining=128;
  function submit(trial) {
    if(!trial || !improves(trial,winner) || !unchangedSupport(trial.result.placements))return;
    const result={...stampPlannerResult(trial.result,originalRows,currentConfiguration),engineVersion:P04_VERSION};
    const check=validatePmcCandidate(rows,result.config,result);
    if(!check.valid || ((basis.hasCgLimit || basis.input.maxGross!=null) &&
        check.distribution.some(d=>!d.fullyChecked)))return;
    const evaluation=evaluateCandidate({originalRows,result,currentConfiguration,action:'accept-standard',requireComplete:true});
    if(!evaluation.permitted)return;
    winner={...trial,result,evaluation};
  }

  function slide(seed) {
    let trial=seed;
    for (const deck of seed.decks) {
      const index=deck.index;
      const sources=trial.result.pallets.find(p=>p.index===index).items;
      for (const group of groups(sources)) {
        const ids=new Set(group.map(b=>b.id));
        const kg=group.reduce((s,b)=>s+b.weight,0);
        for(const axis of ['x','y']) {
          const m=trial.decks.find(p=>p.index===index).estimate;
          const desired=(basis.target[axis]-m.center[axis])*m.total/kg;
          if(Math.abs(desired)<EPS)continue;
          for(const factor of [1,0.5,0.25]) {
            if(--remaining<0)return trial;
            const shift=Math.round(desired*factor*1e6)/1e6;
            const placements=trial.result.placements.map(b=>ids.has(b.id)?{...b,[axis]:b[axis]+shift}:b);
            if(!unchangedSupport(placements))continue;
            const result=rebuild(trial.result,placements);
            const next=measure(result,basis);
            if(!improves(next,trial) || !validatePmcCandidate(rows,result.config,result).valid)continue;
            trial=next;
            break;
          }
        }
      }
    }
    return trial;
  }
  // Reflect candidate coordinates relative to the deck, never the actual
  // pallet or the permissions. Validate them again on the requested side.
  // Skip reflecting asymmetric user-entered balance limits and tare inputs.
  function explore(source,reflect) {
    const reference=optimizePmc(originalRows,source,'v59');
    if(!reference.evaluation?.permitted || reference.evaluation.completeness!=='COMPLETE' ||
        reference.result.pallets.length!==start.pmcs)return;
    let result=reference.result;
    if(reflect)result=rebuild(result,result.placements.map(p=>({...p,x:PMC.width-p.x-p.w})));
    for(const move of [centerLayout,balanceStacks]) {
      const translated=move(result,basis);
      if(translated)result=rebuild(result,translated);
    }
    const seed=measure(result,basis);
    if(seed && seed.top<=start.top && seed.peak<=start.peak+EPS && seed.inversions<=start.inversions){
      submit(seed);
      submit(slide(seed));
    }
  }
  explore(currentConfiguration,false);
  if(config.mirrored && !config.pmcBalance && remaining>0)
    explore({...currentConfiguration,mirrored:false},true);
  if(remaining>0 && winner===start)submit(slide(start));
  if(winner===start)return main;
  const {result,evaluation}=winner;
  result.warnings=[...main.result.warnings];
  return {result,evaluation,diagnostics:{...main.diagnostics,localStudy:{
    before:[start.top,start.meanOffset,start.meanHeight],after:[winner.top,winner.meanOffset,winner.meanHeight],
  }}};
}
