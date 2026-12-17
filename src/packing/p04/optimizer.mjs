import { preparePacking, assemblePacking, runPacking } from '../../pmc-engine.mjs';
import { validatePmcCandidate } from '../../pmc-candidate-validation.mjs';
import { normalizePmcInput } from '../../pmc-search-strategies.mjs';
import { stampPlannerResult } from '../../p03/planner-validation.mjs';
import { evaluateCandidate } from '../../p03/candidate-gateway.mjs';
import { balanceBasis, centerLayout, measureLayout, balanceStacks } from './stability.mjs';
import { policies, preparePieces, rank, search, laneSearch } from './search.mjs';
import { PMC_ENGINES } from './engine-modes.mjs';

export const P04_VERSION=PMC_ENGINES[0].version;
const layoutKey = result => JSON.stringify(result.placements.map(p=>
  [p.id,p.palletIndex,p.x,p.y,p.z,p.w,p.l,p.h,p.orientationFace]).sort(([a],[b])=>a<b?-1:a>b?1:0));

// Different objectives can have the same winner. Never invent alternatives.
// Missing mass is not a zero-weight advantage. Compare like-for-like masses.
function score(m,goal,known) {
  const shape=[m.inversions,m.peak,m.sum,m.raised];
  const balance=known?[m.worstOffset,m.meanOffset,m.meanHeight]:[];
  const common=[-m.placed];
  if (goal==='compact') return [...common,m.pmcs,...shape,...balance,-m.bilateral];
  if (goal==='balance') return [...common,...balance,...shape,m.pmcs,-m.bilateral];
  // With no permission to turn a finished pallet, keep enough alternatives
  // on the opposite contour for a paired aircraft layout. Actual slot and
  // weight checks belong to the transfer gateway; this is only a tie-break.
  const limited=Math.max(0,Math.floor(m.pmcs/2)-m.bilateral);
  return [...common,...shape,limited,m.pmcs,...balance,-m.bilateral];
}

// A different face can be taller yet remove a heavy carton from a lighter
// support. Only accept a worse peak ratio in that case if every new peak
// rests on deck and the same carton also lowers its estimated centre
// relative to its narrow span. This is a comparison, not an operating limit.
function protectsPeak(candidate,reference) {
  const peak=reference.metrics.peak;
  if (candidate.metrics.peak<=peak+1e-6) return true;
  if (candidate.metrics.inversions>=reference.metrics.inversions) return false;
  const old=new Map(reference.result.placements.map(b=>[b.id,b]));
  return candidate.result.placements.every(b=>{
    const ratio=b.h/Math.min(b.w,b.l);
    if (ratio<=peak+1e-6) return true;
    const before=old.get(b.id);
    return b.z===0 && before?.z>0 && ratio<(2*before.z+before.h)/Math.min(before.w,before.l)
      && before.supportIds.some(id=>old.get(id)?.weight!=null && old.get(id).weight<before.weight);
  });
}

export function choosePlans(candidates) {
  if (!candidates.length) return {};
  const bestCount=Math.max(...candidates.map(c=>c.metrics.placed));
  const eligible=candidates.filter(c=>c.metrics.placed===bestCount);
  const known=eligible.every(c=>c.metrics.meanOffset!=null);
  const minimum=Math.min(...eligible.map(c=>c.metrics.pmcs));
  const reference=eligible.find(c=>c.id==='v59');
  // Avoid opening extra pallets just to flatten stacks or improve a CG estimate.
  // A tighter plan must compete on stability within this same-count envelope.
  const cap=reference?.metrics.pmcs??minimum;
  const pool=eligible.filter(c=>c.metrics.pmcs<=cap);
  const baseline=reference?.metrics;
  const noRegression=pool.filter(c=>!baseline || protectsPeak(c,reference)).filter(({metrics:m})=>!baseline || (
    m.inversions<=baseline.inversions &&
    (baseline.meanOffset==null || (m.meanOffset!=null && m.meanOffset<=baseline.meanOffset+1e-6))
  ));
  const best=(goal)=>(goal==='recommended'?noRegression:pool).reduce((a,b)=>rank(score(a.metrics,goal,known),score(b.metrics,goal,known))<=0?a:b);
  const recommended=best('recommended');
  return {recommended, count:recommended, compact:best('compact'), balance:known?best('balance'):null};
}

// Explore mixed faces even for identical cartons. A low face can take enough
// deck area to force its neighbour above lighter cargo. Restrict the search
// to a different already-authorized face, never rewrite the real manifest.
function* faceTrials(rows,pieces) {
  const flexible=pieces.filter(p=>p.item.orientationMode==='all' && p.faces.some(f=>
    f.orientationFace!=='upright' && f.h>p.height && f.h<p.item.height));
  if (!flexible.length || pieces.length>80) return;
  const choices=new Map();
  for (const {item,faces,height} of flexible) {
    const middle=faces.find(f=>f.orientationFace!=='upright' && f.h>height && f.h<item.height);
    choices.set(item.instanceId,middle.orientationFace);
  }
  for (const parity of flexible.length===1 ? [0] : [0,1,2]) {
    let seq=0;
    const narrowed=rows.map(row=>{
      const pieceOrientations={...row.pieceOrientations};
      for (let n=1;n<=row.quantity;n++) {
        const mode=choices.get(row.id+':'+n);
        if (mode && (parity===2 || seq++%2===parity)) pieceOrientations[n]=mode;
      }
      return {...row,pieceOrientations};
    });
    yield {id:'mixed-'+parity,rows:narrowed};
  }
}

// Only for fresh, standard PMC simulations. Saved results, manual long-cargo
// anchors and explicit strategy replays have independent, unchanged entry points.
export function optimizePmc(originalRows,currentConfiguration={},engineId='p04') {
  const engine=PMC_ENGINES.find(e=>e.id===engineId);
  if (!engine) return {error:'Yerleşim motoru tanınmadı. Mevcut plan korundu.'};
  const {rows,config}=normalizePmcInput(originalRows,currentConfiguration);
  if (config.longCargo) throw new Error('Uzun yük için ayrı hesaplama kullanılır.');
  const standardOnly=engineId==='v59';
  if (config.allowOverhang && standardOnly)
    return {error:'Üst taşma için özel hesaplama kullanılır. Mevcut plan korundu.'};
  const {result:template,items}=preparePacking(rows,config);
  const budget={left:650000};
  const base=runPacking(rows,config,undefined,budget);
  // V59 must finish its original search. Never return the winner of
  // an incomplete comparison as the user's requested old-engine result.
  if (standardOnly && (!base || budget.left<0))
    return {error:'Eski motor arama sınırına ulaştı. Mevcut plan korundu. Yeni motoru deneyebilirsiniz.'};
  const stamp=result=>({...stampPlannerResult(result,originalRows,currentConfiguration),engineVersion:engine.version});
  const gate=result=>evaluateCandidate({originalRows,currentConfiguration,result,action:'accept-standard'});
  const fallback=base && stamp(base);
  const initial=fallback && gate(fallback);
  const diagnostics={attempts:[],goals:{},distinct:0,referenceCapped:budget.left<0};
  // Invalid producer output may be displayed by the existing diagnostic path,
  // but must never win or bypass the independent acceptance decision.
  if (base && (base.errors.length || !items.length || (config.allowOverhang && base.summary.overhangCount)))
    return {result:fallback,evaluation:initial,diagnostics};
  const basis=balanceBasis(config);
  if (basis.invalid || rows.some(r=>r.maxStackLoadKg!=null &&
      (!Number.isFinite(r.maxStackLoadKg)||r.maxStackLoadKg<0))) {
    return {error:'İstif veya ağırlık sınırlarını kontrol edin. Mevcut plan korundu.',diagnostics};
  }
  const candidates=[],seen=new Set();
  function assess(id,result,existing) {
    const key=layoutKey(result);
    if (seen.has(key)) return;
    seen.add(key);
    const check=validatePmcCandidate(rows,result.config,result);
    const record={id,accepted:false};
    diagnostics.attempts.push(record);
    const needsFullCheck=basis.hasCgLimit || basis.input.maxGross!=null;
    if (needsFullCheck && check.distribution.some(p=>!p.fullyChecked)) {
      record.reason='MISSING_LIMIT_INPUT';return;
    }
    if (!check.valid) { record.reason='MODEL_LIMIT';return; }
    const evaluation=existing??gate(result);
    if (!evaluation.permitted) { record.reason=evaluation.blockingReasons;return; }
    const metrics=measureLayout(result,basis);
    if (!metrics) { record.reason='SUPPORT';return; }
    record.accepted=true;
    record.metrics=metrics;
    candidates.push({id,metrics,result});
  }
  function consider(id,result,existing) {
    assess(id,result,existing);
    const moved=centerLayout(result,basis);
    let origin=result;
    if (moved) {
      const adjusted=assemblePacking(template,items.length,{
        placements:moved,unplaced:result.unplaced,allocated:result.pallets.length});
      origin=stamp(adjusted);
      assess(id+'-center',origin);
    }
    const shifted=balanceStacks(origin,basis);
    if (shifted) {
      const adjusted=assemblePacking(template,items.length,{
        placements:shifted,unplaced:result.unplaced,allocated:result.pallets.length});
      assess(id+'-groups',stamp(adjusted));
    }
  }
  if (standardOnly) {
    // Compare with the actual standard first-fit layout, without automatic
    // recentering or substituting a different engine if validation fails.
    assess('v59',fallback,initial);
  } else {
    if (fallback) consider('v59',fallback,initial);
    const byId=new Map(rows.map(row=>[row.id,row]));
    const pieces=preparePieces(items.map(item=>({...item,
      allowRotation:byId.get(item.id)?.allowRotation===true,
      stackable:byId.get(item.id)?.stackable===true,
    })));
    for (const policy of policies) {
      const raw=search(pieces,template.config,policy,basis);
      consider(policy.id,stamp(assemblePacking(template,items.length,raw)));
    }
    const lanes=laneSearch(pieces,template.config,basis);
    if (lanes) consider('paired-lanes',stamp(assemblePacking(template,items.length,lanes)));
    for (const trial of faceTrials(rows,pieces)) {
      const layout=runPacking(trial.rows,config,'flat_orientation',budget);
      if (!layout) break;
      consider(trial.id,stamp(layout));
    }
  }
  const goals=choosePlans(candidates);
  if (!goals.recommended) {
    if (initial && !initial.permitted) return {result:fallback,evaluation:initial,diagnostics};
    return {error:'İstif veya ağırlık sınırlarına uygun bir plan doğrulanamadı. Mevcut plan korundu.',diagnostics};
  }
  diagnostics.goals=Object.fromEntries(Object.entries(goals).map(([key,c])=>[key,c?.id??null]));
  diagnostics.distinct=new Set(Object.values(diagnostics.goals).filter(Boolean)).size;
  const result=goals.recommended.result;
  result.warnings[2]='Denge tahmini, girilen ağırlıklara ve kutu merkezlerine dayanır. Eksik değerler, sabitleme ve taban yükü doğrulanamaz.';
  result.warnings[3]='Tam taban desteği ve girilen istif sınırları kontrol edildi. Ambalaj dayanımı ve gerçek devrilme güvenliği ayrıca doğrulanmalıdır.';
  // Only the selected plan crosses the worker boundary. Keep all diagnostics
  // out of cloud snapshots, history and individual aircraft source copies.
  return {result,evaluation:gate(result),diagnostics};
}
