import {stackLimits} from './stack-limits.mjs';
import {rebuildGroups,sparseRepairs,improves} from './rebuild-lns.mjs';
import {betterFill,heightSum} from './voids.mjs';
import {globalLayouts} from './global-pallets.mjs';
import {evacuations,regroup,keepsBalance} from './pallet-reduction.mjs';
import {repeatedLayout} from './repeated-patterns.mjs';
import {emptyDeckIssue,explainMissing} from './unplaced.mjs';
import {automaticStudy} from '../p04/balance.mjs';
import {preparePacking,assemblePacking} from '../../pmc-engine.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {validatePmcCandidate} from '../../pmc-candidate-validation.mjs';
import {stampPlannerResult} from '../../p03/planner-validation.mjs';
import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';
import {preparePieces,rank} from '../p04/search.mjs';
import {balanceBasis,measureLayout,centerLayout,balanceStacks} from '../p04/stability.mjs';
import {buildLayout,workBudget,pairedLayout} from '../next/kernel.mjs';
import {adaptation,removeGroup,frozenChain} from '../next/neighborhood.mjs';
import {compactStacks,sideArea} from './compact-stacks.mjs';
import {slideForContact} from './contact-slides.mjs';
import {layeredLayout} from './layer-first.mjs';
import {floorQuality} from './floor-quality.mjs';
import {foundationBetter,foundationQuality} from './foundation-quality.mjs';
import {chooseRedistribution,potentialFor,chooseLayerFirst,redistributionQuality} from './redistribution-quality.mjs';
import {mechanics} from '../next/mechanics.mjs';
import {stable,EPS} from '../next/spatial.mjs';
import {SCHEMATIC_AIRCRAFT_RULES as sketch} from '../../profiles/profile-registry.mjs';

// Variants are confined to the local benchmark, not user-facing engines.
// A paired run switches exactly one feature on a common candidate generator.
const plain={stack:false,vcs:false,cluster:false,paired:false,lns:false,adaptive:false,grid:false};
const all2d={...plain,vcs:true,cluster:true,paired:true,lns:true,grid:true};
const complete={...all2d,stack:true,adaptive:true};
export const variants={
  baseline:plain,p06:{...plain,cluster:true},lanes:{...plain,paired:true},p07:{...plain,vcs:true},p08:{...plain,lns:true},
  p09:{...plain,grid:true},combined:all2d,p11:{...all2d,stack:true},p12:complete,
  noGrid:{...complete,grid:false},p15:complete,
};
const coordinates=b=>[b.id,b.palletIndex,b.x,b.y,b.z,b.w,b.l,b.h,b.orientationFace,[...b.supportIds].sort()];
const keyFor=result=>JSON.stringify(result.placements.map(coordinates).sort(([a],[b])=>stable(a,b)));
const compact=({id,metrics:m})=>({id,placed:m.placed,pmcs:m.pmcs,height:m.top,
  inversions:m.inversions,peak:m.peak,meanOffset:m.meanOffset,worstOffset:m.worstOffset,meanHeight:m.meanHeight,
  bilateral:m.bilateral,epsM3:0,...m.floor,...m.foundation,...m.redistribution});
function score(m,goal,known) {
  const shape=[m.inversions,m.peak,m.sum,m.top];
  const mass=known?[m.worstOffset,m.meanOffset,m.meanHeight]:[];
  // Empty space is not a request for EPS. All accepted cargo candidates
  // have full contact, so their actual installed EPS volume is identically 0.
  // This is only a lower bound on access to the opposite SBS lane. The
  // flight study below must still check every actual target and gross limit.
  const sideMass=known?m.decks.reduce((n,d)=>n+(d.fitsBoth?d.estimate.total:0),0):null;
  const total=known?m.decks.reduce((n,d)=>n+d.estimate.total,0):null;
  const slotRisk=Math.max(0,m.pmcs-9-m.bilateral,known?
    Number(sideMass+EPS<total*(1-sketch.sideMax)/2):Math.floor(m.pmcs/2)-m.bilateral);
  if(goal==='balance')return [-m.placed,...mass,m.pmcs,...shape];
  if(goal==='compact')return [-m.placed,m.pmcs,m.top,...shape,...mass];
  if(goal==='count')return [-m.placed,...shape,m.pmcs,...mass];
  return [-m.placed,m.pmcs,...shape,slotRisk,...mass,m.raised,-m.bilateral];
}
function compare(a,b,goal) {
  const known=a.metrics.meanHeight!=null&&b.metrics.meanHeight!=null;
  return rank(score(a.metrics,goal,known),score(b.metrics,goal,known));
}
function protects(a,b) {
  if(!b||a.placed>b.placed)return true;
  if(a.placed<b.placed||a.pmcs>b.pmcs||a.inversions>b.inversions||a.peak>b.peak+EPS)return false;
  if(a.pmcs<b.pmcs)return true;
  if(a.meanOffset==null&&b.meanOffset!=null)return false;
  if(a.meanOffset!=null&&b.meanOffset!=null&&a.meanOffset>b.meanOffset+EPS)return false;
  return a.top<=b.top+EPS;
}
function goalWinner(pool,goal) {
  if(!pool.length)return null;
  return pool.reduce((a,b)=>compare(a,b,goal)<=0?a:b);
}

export function solveStudy(originalRows,currentConfiguration={},options={}) {
  const opts={...complete,seed:173,cellCm:50,gridThreshold:6,iterations:18,work:120000,stale:12,...options};
  for(const [key,lo,hi] of [['iterations',0,100],['stale',1,100],['gridThreshold',0,200],['cellCm',1,500]])
    if(!Number.isInteger(opts[key])||opts[key]<lo||opts[key]>hi)throw new RangeError(key);
  const budget=workBudget(opts.work),{counters}=budget;
  const adapt=adaptation(opts.seed,opts.adaptive);
  const {rows,config}=normalizePmcInput(originalRows,currentConfiguration);
  try{opts.stackLimits=stackLimits(config);}catch(error){return {error:error.message};}
  if(opts.stackLimits&&(config.allowOverhang||config.manualXAnchors||config.highEdgeAnchors))
    return {error:'İstif sınırları için standart PMC modunu kullanın.'};
  if(config.longCargo)throw Error('Use special mode');
  const base=options.incumbent?{result:structuredClone(options.incumbent)}:automaticStudy(originalRows,currentConfiguration);
  if(config.allowOverhang||config.manualXAnchors||config.highEdgeAnchors) {
    if(options.incumbent)throw Error('Unsupported replay');
    return base;
  }
  const {result:template,items}=preparePacking(rows,config);
  if(template.errors.length||!items.length||base.result?.errors.length) {
    if(options.incumbent)throw Error('Invalid replay inputs');
    return base;
  }
  const basis=balanceBasis(config);
  if(basis.invalid||rows.some(r=>r.maxStackLoadKg!=null&&
     (!Number.isFinite(r.maxStackLoadKg)||r.maxStackLoadKg<0)))return {error:'Ağırlık ve sınır bilgilerini kontrol edin.'};
  const byRow=new Map(rows.map(r=>[r.id,r]));
  const pieces=preparePieces(items.map(item=>({...item,allowRotation:byRow.get(item.id)?.allowRotation===true,
    stackable:byRow.get(item.id)?.stackable===true})));
  const byIdMap=new Map(pieces.map(p=>[p.item.instanceId,p]));
  const locked=new Set(options.lockedIds??[]);
  if(locked.size&&!options.incumbent&&!options.verifiedAnchor)throw new Error('Locks require a source plan');
  const anchor=options.verifiedAnchor??base.result?.placements??[];
  const frozen=frozenChain(anchor,locked);
  const pinned=anchor.filter(b=>frozen.has(b.id));
  if(pinned.length!==frozen.size)throw Error('Locked piece is missing');
  const signatures=new Map(pinned.map(b=>[b.id,JSON.stringify(coordinates(b))]));
  const gate=result=>evaluateCandidate({originalRows,currentConfiguration,result,action:'accept-standard'});
  const seen=new Set(),pool=[],trace=[];
  let best=null,reference=null;
  function inspect(id,result,accept) {
    counters.trials++;
    const key=keyFor(result);
    if(seen.has(key)){counters.duplicate++;return;}
    seen.add(key);
    const reject=()=>{counters.rejected++;};
    if(frozen.size&&result.placements.filter(b=>signatures.has(b.id)&&
        signatures.get(b.id)===JSON.stringify(coordinates(b))).length!==frozen.size)return reject();
    const metrics=measureLayout(result,basis);
    if(!metrics)return reject();
    metrics.top=Math.max(0,...result.placements.map(b=>b.z+b.h));
    const valid=validatePmcCandidate(rows,result.config,result);
    if(!valid.valid||((basis.hasCgLimit||basis.input.maxGross!=null)&&valid.distribution.some(d=>!d.fullyChecked)))return reject();
    const check=gate(result);
    if(!check.permitted||check.simulationGeometryStatus!=='PASS')return reject();
    if(mechanics(result,{rows,...opts.stackLimits}).violations.length)return reject();
    if(accept&&!accept(metrics))return reject();
    const candidate={id,result,metrics};
    pool.push(candidate);
    // Send only independently checked layouts to the local shipment study.
    // Nothing from the study is attached to production snapshots.
    options.onVerified?.(candidate);
    if(id==='p04')reference=candidate;
    if(!id.startsWith('floor-first')&&!id.startsWith('foundation-')&&
        (!best||protects(metrics,reference?.metrics)&&compare(candidate,best,'recommended')<0))best=candidate;
    return candidate;
  }
  function rebuild(raw) {
    const assembled=assemblePacking(template,items.length,raw);
    return {...stampPlannerResult(assembled,originalRows,currentConfiguration),engineVersion:'pmc-p15-r1'};
  }
  function submit(id,raw) {
    if(!raw)return;
    let result=rebuild(raw);
    inspect(id,result);
    if(locked.size)return;
    for(const move of [centerLayout,balanceStacks]) {
      const moved=move(result,basis);
      if(!moved)continue;
      result=rebuild({...raw,placements:moved});
      inspect(id+(move===centerLayout?'-centre':'-balance'),result);
    }
  }
  if(base.result)inspect('p04',base.result);
  if(options.incumbent&&!reference)throw Error('Source plan does not match the manifest');
  const kernel={byIdMap,config,basis,opts,budget};
  const fresh=pieces.filter(p=>!frozen.has(p.item.instanceId));
  // The clustering ablation changes the order in one start, never the
  // number of ordinary starts. Repeated-width packing is tested separately.
  const starts=['best-fit','low-top','mass','cavity','count','cluster'];
  if(opts.shipments)starts.unshift(...opts.shipments.policies);
  const issues=new Map();
  if(!opts.shipments)for(const p of fresh){
    const issue=emptyDeckIssue(p);
    if(issue)issues.set(p.item.instanceId,issue);
  }
  // Share counters and the hard ceiling. On large automatic searches leave
  // 30% for repair. Small jobs and explicit benchmark limits keep their policy.
  const reserve=opts.lns&&opts.iterations&&opts.stale&&options.work==null&&
    !opts.shipments&&!locked.size&&fresh.length>=60&&best?.result.placements.length
    ?Math.floor(budget.limit*0.30):0;
  const initial=reserve?{
    counters, get exhausted(){return counters.work>=budget.limit-reserve;},
    spend(kind){return !this.exhausted&&budget.spend(kind);}
  }:budget;
  for(const policy of starts) {
    if(initial.exhausted)break;
    submit(policy,buildLayout({...kernel,budget:initial,fixed:pinned,policy,pieces:fresh}));
  }
  if(opts.paired&&!locked.size)for(const mode of ['tall','balance'])
    submit('paired-'+mode,pairedLayout({...kernel,budget:initial,pieces},mode));
  const startWork=counters.work;
  let stale=0;
  if(opts.lns)for(let i=0;i<opts.iterations&&best?.result.placements.length&&!budget.exhausted&&stale<opts.stale;i++) {
    const before=best;
    const plan=before.result;
    const excluded=plan.unplaced.filter(b=>issues.has(b.id));
    const missing=plan.unplaced.filter(b=>!issues.has(b.id)).map(b=>byIdMap.get(b.id));
    const op=adapt.next(i);
    const {removed,cap}=removeGroup({plan,missing,byIdMap,locked,name:op.d,random:adapt.random,probe:()=>budget.spend('probes')});
    counters.iterations++;
    if(removed.size||missing.length) {
      const fixed=plan.placements.filter(b=>!removed.has(b.id));
      const repair=[...missing,...[...removed].map(id=>byIdMap.get(id))];
      const raw=buildLayout({...kernel,fixed,pieces:repair,policy:op.r,cap});
      if(raw)raw.unplaced.push(...excluded);
      if(raw&&!raw.unplaced.some(b=>frozen.has(b.id)))submit('repair-'+i,raw);
    }
    const gain=best===before?0:best.metrics.placed>before.metrics.placed?10:
      best.metrics.pmcs<before.metrics.pmcs?7:3;
    op.update(gain);
    trace.push({destroy:op.d,repair:op.r,removed:removed.size,gain});
    if(gain){stale=0;counters.improvements++;}else stale++;
  }
  const repairWork=counters.work-startWork;
  // Run extra floor-only candidates after the original starts and repairs.
  // They use the same remaining budget and never alter anchor/permission rules.
  if(opts.quality!==false&&opts.stack&&pieces.some(p=>p.canSupport)&&!opts.shipments)
    for(const policy of ['cavity','cluster']) {
      if(budget.exhausted)break;
      submit('floor-first-'+policy,buildLayout({...kernel,opts:{...opts,stack:false},
        fixed:pinned,pieces:fresh,policy}));
    }
  if(!best&&opts.stackLimits?.maxFloorKgM2!=null){
    if(pieces.some(p=>p.kg==null))return {error:'Taban yükü sınırı etkin. Eksik parça ağırlıklarını girin. Mevcut plan korundu.'};
    return {error:'Taban yükü ve diğer sınırlarla uygun bir plan bulunamadı. Mevcut plan korundu.'};
  }
  if(!best)return {error:base.error??'İzinli yönlerde ve girilen sınırlar içinde uygun yerleşim bulunamadı. Mevcut plan korundu.'};
  if(opts.quality!==false) {
    // Compare after the original search. Floor metrics cannot steer the
    // incumbent path or change the repair sequence before this gate.
    const incumbent=best;
    const getFloor=c=>c.metrics.floor??=floorQuality(c.result);
    const better=(a,b)=>{
      const x=getFloor(a),y=getFloor(b);
      if(!x||!y)return false;
      const coverage=x.floorCoveragePct-y.floorCoveragePct;
      if(coverage < -EPS || (y.largestFreeFloorM2!=null&&
          (x.largestFreeFloorM2==null||x.largestFreeFloorM2+EPS<y.largestFreeFloorM2)))return false;
      if(coverage>EPS)return true;
      return x.largestFreeFloorM2!=null&&y.largestFreeFloorM2!=null&&
        x.largestFreeFloorM2>y.largestFreeFloorM2+EPS;
    };
    for(const c of pool) {
      if(c===best||!protects(c.metrics,incumbent.metrics)||!protects(c.metrics,reference?.metrics))continue;
      if(c.metrics.placed>best.metrics.placed||
          c.metrics.placed===best.metrics.placed&&(
            c.metrics.pmcs<best.metrics.pmcs||
            c.metrics.pmcs===best.metrics.pmcs&&c.metrics.top<=best.metrics.top+EPS&&better(c,best)
          ))best=c;
    }
  }
  // Additional isolated, bounded starts preserve the entire V65 search.
  // Explicit work budgets are hard ceilings; the normal interactive path
  // has its own small additional lease and a separate diagnostic counter.
  const originalWorkLimited=budget.exhausted;
  const foundationCandidates=[];
  if((opts.quality!==false||opts.foundation===true)&&opts.foundation!==false&&opts.stack&&!locked.size&&
      pieces.some(p=>p.canSupport)&&!opts.shipments){
    const incumbent=best;
    const capacity=Math.max(1,incumbent.metrics.pmcs);
    const extra=options.work==null?48000:Math.max(0,opts.work-counters.work);
    // A caller with an explicit work limit never receives a larger lease.
    const policies=['foundation-wide','foundation-support','foundation-heavy','foundation-low','foundation-hybrid'];
    for(const policy of policies){
      const lease=workBudget(Math.floor(extra/policies.length));
      if(!lease.limit)continue;
      const k={...kernel,budget:lease,cap:capacity};
      let raw;
      if(policy==='foundation-hybrid'){
        const floor=buildLayout({...k,opts:{...opts,stack:false},pieces:fresh,policy:'foundation-wide'});
        if(floor){
          raw=floor.unplaced.length?buildLayout({...k,fixed:floor.placements,
            pieces:floor.unplaced.map(b=>byIdMap.get(b.id)),policy:'foundation-low'}):floor;
        }
      }else raw=buildLayout({...k,pieces:fresh,policy});
      submit(policy,raw);
      foundationCandidates.push({policy,work:lease.counters.work,complete:!!raw,limited:lease.exhausted});
      for(const key of Object.keys(lease.counters))counters[key]+=lease.counters[key];
    }
    for(const c of pool.filter(c=>c.id.startsWith('foundation-'))){
      if(protects(c.metrics,reference?.metrics)&&foundationBetter(c,best))best=c;
    }
    best.metrics.foundation??=foundationQuality(best.result);
  }
  // V67: reserve broad permitted footprints on the floor, then fill the
  // remaining holes and low support surfaces with medium/small cargo.
  // V66's verified recommendation remains the independent fallback.
  const redistributionCandidates=[],layerCandidates=[];
  let redistributionBaseline=null;
  if((opts.quality!==false||opts.foundation===true)&&opts.foundation!==false&&opts.redistribution!==false&&opts.stack&&
      !locked.size&&pieces.some(p=>p.canSupport)&&!opts.shipments){
    const baseline=best;
    const cap=Math.max(1,baseline.metrics.pmcs);
    const potentials=potentialFor(fresh),maxArea=Math.max(1,...potentials.values());
    const broad=fresh.filter(p=>(potentials.get(p.item.instanceId)??0)>=maxArea*0.65-EPS);
    const broadIds=new Set(broad.map(p=>p.item.instanceId));
    const remainder=fresh.filter(p=>!broadIds.has(p.item.instanceId));
    const extra=options.work==null?72000:Math.max(0,opts.work-counters.work);
    const starts=[
      {id:'wide-fill',ground:'foundation-v67-ground',fill:'foundation-v67-fill'},
      {id:'wide-level',ground:'foundation-wide',fill:'foundation-v67-level'},
      {id:'wide-compact',ground:'foundation-v67-ground',fill:'foundation-v67-compact'},
      {id:'rebuild-small',replay:true,fill:'foundation-v67-level'},
      {id:'wide-balance',ground:'foundation-v67-ground-balance',fill:'foundation-v67-balance'},
      {id:'redistribute-upper',upper:true,fill:'foundation-v67-level'},
    ];
    for(const start of starts){
      const lease=workBudget(Math.floor(extra/starts.length));
      if(!lease.limit)continue;
      const k={...kernel,opts:{...opts,redistributionProbe:start.id==='wide-balance'},budget:lease,cap};
      const fixed=start.replay?baseline.result.placements.filter(b=>b.z<=EPS&&broadIds.has(b.id)):null;
      const floor=start.replay?{placements:fixed,unplaced:broad.filter(p=>!fixed.some(b=>b.id===p.item.instanceId)).map(p=>({id:p.item.instanceId}))}:
        start.upper?null:buildLayout({...k,opts:{...k.opts,stack:false},pieces:broad,policy:start.ground});
      let raw;
      if(start.upper){
        const ground=baseline.result.placements.filter(b=>b.z<=EPS);
        const ids=new Set(ground.map(b=>b.id));
        raw=buildLayout({...k,fixed:ground,pieces:fresh.filter(p=>!ids.has(p.item.instanceId)),policy:start.fill});
      }else raw=floor&&buildLayout({...k,fixed:floor.placements,pieces:[...floor.unplaced.map(b=>byIdMap.get(b.id)),...remainder],policy:start.fill});
      submit('foundation-v67-'+start.id,raw);
      redistributionCandidates.push({policy:start.id,work:lease.counters.work,complete:!!raw,limited:lease.exhausted});
      for(const key of Object.keys(lease.counters))counters[key]+=lease.counters[key];
    }
    const selected=chooseRedistribution(pool,baseline,potentials);
    best=selected.best;
    best.metrics.redistribution=selected.quality;
    redistributionBaseline={id:baseline.id,...selected.baseline};
    if(opts.layerFirst!==false&&selected.quality.maxLayer>=3&&!best.result.unplaced.length){
      const incumbent=best;
      const starts=[{id:'middle',mid:true,dense:true},{id:'wide',dense:true},
        {id:'low',mid:true},{id:'replay',replay:true,dense:true}];
      const extra=options.work==null?56000:Math.max(0,opts.work-counters.work);
      for(const start of starts){
        const lease=workBudget(Math.floor(extra/starts.length));
        if(!lease.limit)continue;
        const k={...kernel,budget:lease,cap:incumbent.metrics.pmcs};
        const ground=start.replay?incumbent.result.placements.filter(b=>b.z<=EPS):[];
        const raw=layeredLayout(buildLayout,k,fresh,start,selected.quality.maxLayer,ground);
        submit('foundation-v68-'+start.id,raw);
        layerCandidates.push({policy:start.id,work:lease.counters.work,complete:!!raw,limited:lease.exhausted});
        for(const key of Object.keys(lease.counters))counters[key]+=lease.counters[key];
      }
      best=chooseLayerFirst(pool,incumbent,potentials);
      if(best!==incumbent)best.metrics.redistribution=redistributionQuality(best.result,potentials);
    }
    // Only refine the automatic, unlocked standard plan. Preserve benchmark
    // work leases and the independent shipment/flight comparison pools.
    if(opts.compaction!==false&&opts.quality!==false&&options.work==null&&!best.result.unplaced.length){
      const shifted=compactStacks(best.result,basis);
      if(shifted){
        const raw={placements:shifted,allocated:best.result.pallets.length,unplaced:[]};
        const candidate=inspect('foundation-v69-contact',rebuild(raw));
        if(candidate&&candidate.metrics.bilateral>=best.metrics.bilateral&&
           candidate.metrics.inversions<=best.metrics.inversions){
          best=candidate;
          best.metrics.redistribution=redistributionQuality(best.result,potentials);
        }
      }
    }
  }
  // V77: use every existing floor before keeping a leaf on an upper layer.
  // Unlike V68 this passes even when the incumbent has unplaced cargo.
  // Never move a supporting box, open a new deck, or accept an unverified plan.
  const globalFloor={attempts:0,moved:0,recovered:0,work:0,removedPallets:0,lowered:0,limited:false};
  if(opts.globalFloor!==false&&opts.quality!==false&&opts.redistribution!==false&&opts.foundation!==false&&opts.stack&&!locked.size&&!opts.shipments&&
      options.work==null&&best.metrics.pmcs>1){
    const lease=workBudget(74000);
    const k={...kernel,budget:lease};
    const baseline=best;
    const eligibleMove=c=>c&&c.metrics.placed>=best.metrics.placed&&c.metrics.pmcs<=best.metrics.pmcs&&
      c.metrics.inversions<=best.metrics.inversions&&c.metrics.top<=best.metrics.top+EPS&&
      c.metrics.bilateral>=best.metrics.bilateral&&c.metrics.peak<=best.metrics.peak+EPS&&
      (best.metrics.meanHeight==null||c.metrics.meanHeight!=null&&c.metrics.meanHeight<=best.metrics.meanHeight+EPS)&&
      (c.metrics.placed>best.metrics.placed||c.metrics.pmcs<best.metrics.pmcs||
       (best.metrics.meanOffset==null||c.metrics.meanOffset!=null&&c.metrics.meanOffset<=best.metrics.meanOffset+EPS)&&
       (best.metrics.worstOffset==null||c.metrics.worstOffset!=null&&c.metrics.worstOffset<=best.metrics.worstOffset+EPS));
    // Attempt unplaced cargo first, preserving every existing placement.
    const deferred=best.result.unplaced.map(b=>byIdMap.get(b.id)).filter(Boolean);
    if(deferred.length){
      const raw=buildLayout({...k,cap:best.metrics.pmcs,opts:{...opts,stack:false},
         fixed:best.result.placements,pieces:deferred,policy:'foundation-v67-ground'});
      if(raw&&raw.unplaced.length<deferred.length){
        const candidate=inspect('foundation-v77-recover',rebuild(raw));
        if(eligibleMove(candidate)){globalFloor.recovered+=candidate.metrics.placed-best.metrics.placed;best=candidate;}
      }
    }
    // Only leaf boxes can be moved without invalidating other supports.
    const leaves=()=>{
      const support=new Set(best.result.placements.flatMap(b=>b.supportIds));
      return best.result.placements.filter(b=>b.z>EPS&&!support.has(b.id))
        .sort((a,b)=>a.w*a.l-b.w*b.l||b.z-a.z||stable(a.id,b.id));
    };
    const tried=new Set();
    for(let i=0;i<60&&!lease.exhausted;i++){
      const leaf=leaves().find(b=>!tried.has(b.id));if(!leaf)break;
      tried.add(leaf.id);globalFloor.attempts++;
      const raw=buildLayout({...k,cap:best.metrics.pmcs,opts:{...opts,stack:false},
        fixed:best.result.placements.filter(b=>b.id!==leaf.id),pieces:[byIdMap.get(leaf.id)],policy:'foundation-v67-ground'});
      if(!raw||raw.unplaced.length)continue;
      const moved=raw.placements.find(b=>b.id===leaf.id);
      if(!moved||moved.z>EPS)continue;
      const candidate=inspect('foundation-v77-floor-'+i,rebuild({...raw,unplaced:best.result.unplaced}));
      if(eligibleMove(candidate)){
        best=candidate;globalFloor.moved++;
        // A new leaf may have been uncovered; reconsider previously blocked pieces.
        tried.clear();
      }
    }
    // Probe alternative target decks when the globally preferred candidate
    // cannot satisfy the balance guard. Start with the sparsest floors.
    if(!lease.exhausted){
      const targets=best.result.pallets.map(p=>({index:p.index,area:p.items.filter(b=>b.z<=EPS).reduce((n,b)=>n+b.w*b.l,0)}))
        .sort((a,b)=>a.area-b.area||a.index-b.index).slice(0,4);
      let probes=0;
      for(const {index} of targets)for(const leaf of leaves().slice(0,12)){
        if(lease.exhausted||probes>=48)break;
        if(!best.result.placements.some(b=>b.id===leaf.id&&b.z>EPS))continue;
        probes++;globalFloor.attempts++;
        const raw=buildLayout({...k,cap:best.metrics.pmcs,opts:{...opts,stack:false,floorTarget:index,redistributionProbe:true},
          fixed:best.result.placements.filter(b=>b.id!==leaf.id),pieces:[byIdMap.get(leaf.id)],policy:'foundation-v67-ground-balance'});
        if(!raw||raw.unplaced.length||!raw.placements.some(b=>b.id===leaf.id&&b.z<=EPS))continue;
        const candidate=inspect('foundation-v77-target-'+probes,rebuild({...raw,unplaced:best.result.unplaced}));
        if(eligibleMove(candidate)){best=candidate;globalFloor.moved++;}
      }
    }
    // Keep the verified floor fixed. Replay only the loaded cargo, advancing
    // support depth one layer at a time even if a different piece cannot fit.
    const depth=foundationQuality(best.result).maxLayer;
    if(depth>=3&&opts.layerFirst!==false&&!lease.exhausted){
      const fixed=best.result.placements.filter(b=>b.z<=EPS);
      const loaded=best.result.placements.map(b=>byIdMap.get(b.id));
      const raw=layeredLayout(buildLayout,{...k,cap:best.metrics.pmcs},loaded,
        {dense:true,mid:true},depth-1,fixed);
      if(raw&&!raw.unplaced.length){
        const candidate=inspect('foundation-v77-layers',rebuild({...raw,unplaced:best.result.unplaced}));
        if(eligibleMove(candidate)&&foundationQuality(candidate.result).maxLayer<depth){
          best=candidate;
          globalFloor.lowered=depth-foundationQuality(best.result).maxLayer;
        }
      }
    }
    // A bounded last-pallet evacuation, only if every previously placed piece
    // remains placed. Keep unrelated previously unplaced pieces unmodified.
    if(best.metrics.pmcs>1){
      const last=best.metrics.pmcs-1;
      const removed=best.result.placements.filter(b=>b.palletIndex===last);
      const evacuation=workBudget(12000);
      const raw=buildLayout({...k,budget:evacuation,cap:last,fixed:best.result.placements.filter(b=>b.palletIndex!==last),
         pieces:removed.map(b=>byIdMap.get(b.id)),policy:'foundation-v67-level'});
      globalFloor.work+=evacuation.counters.work;
      globalFloor.limited=evacuation.exhausted;
      for(const key of Object.keys(evacuation.counters))counters[key]+=evacuation.counters[key];
      if(raw&&!raw.unplaced.length){
        const candidate=inspect('foundation-v77-evacuate',rebuild({...raw,unplaced:best.result.unplaced}));
        if(eligibleMove(candidate)&&candidate.metrics.pmcs<best.metrics.pmcs){globalFloor.removedPallets+=best.metrics.pmcs-candidate.metrics.pmcs;best=candidate;}
      }
    }
    globalFloor.work+=lease.counters.work;
    globalFloor.limited||=lease.exhausted;
    for(const key of Object.keys(lease.counters))counters[key]+=lease.counters[key];
    if(best!==baseline){
      if(opts.compaction!==false){
        const shifted=compactStacks(best.result,basis);
        if(shifted){
          const moved=inspect('foundation-v77-contact',rebuild({placements:shifted,
            allocated:best.metrics.pmcs,unplaced:best.result.unplaced}));
          if(eligibleMove(moved))best=moved;
        }
      }
      best.metrics.redistribution=redistributionQuality(best.result,potentialFor(fresh));
    }
  }
  // A local contact pass applies even to partial manifests. It cannot add,
  // remove, rotate or transfer cargo, and never changes a saved/locked replay.
  if(opts.contactSlides!==false&&opts.compaction!==false&&opts.quality!==false&&opts.stack&&
      !locked.size&&!opts.shipments&&options.work==null&&!options.incumbent){
    const changes=new Map();
    for(const {items,index} of best.result.pallets){
      const proposal=slideForContact(items,index,!!config.mirrored,basis);
      if(proposal&&sideArea(proposal,index)>sideArea(items,index)+EPS)
        for(const b of proposal)changes.set(b.id,b);
    }
    if(changes.size){
      const placements=best.result.placements.map(b=>changes.get(b.id)??b);
      const candidate=inspect('foundation-v78-contact',rebuild({placements,
        allocated:best.metrics.pmcs,unplaced:best.result.unplaced}));
      if(candidate&&candidate.metrics.placed===best.metrics.placed&&candidate.metrics.pmcs===best.metrics.pmcs&&
          candidate.metrics.bilateral>=best.metrics.bilateral&&protects(candidate.metrics,best.metrics)&&
          (best.metrics.worstOffset==null||candidate.metrics.worstOffset!=null&&
            candidate.metrics.worstOffset<=best.metrics.worstOffset+EPS)){
        best=candidate;
        best.metrics.redistribution=redistributionQuality(best.result,potentialFor(fresh));
      }
    }
  }
  // Compare only translations of the same verified load. Neither priority can
  // drop a piece or change its pallet, orientation, height or supporting pieces.
  if((opts.priority==='compact'||opts.priority==='balance')&&opts.stack&&
      opts.quality!==false&&opts.compaction!==false&&opts.contactSlides!==false&&
      !locked.size&&!opts.shipments&&options.work==null&&!options.incumbent){
    function acceptMove(placements,id,mode){
      if(!placements)return;
      const previous=best;
      const candidate=inspect('foundation-v79-'+id,rebuild({placements,
        allocated:previous.metrics.pmcs,unplaced:previous.result.unplaced}));
      if(!candidate||candidate.metrics.placed!==previous.metrics.placed||
        candidate.metrics.pmcs!==previous.metrics.pmcs||candidate.metrics.bilateral<previous.metrics.bilateral)return;
      const before=new Map(previous.metrics.decks.map(d=>[d.index,d]));
      let improved=false;
      for(const d of candidate.metrics.decks){
        const old=before.get(d.index);
        if(!old||old.fitsBoth&&!d.fitsBoth)return;
        const a=previous.result.pallets.find(p=>p.index===d.index);
        const b=candidate.result.pallets.find(p=>p.index===d.index);
        const gain=sideArea(b.items,d.index)-sideArea(a.items,d.index);
        if(gain< -EPS)return;
        if(mode==='compact'){
          if(gain>EPS)improved=true;
        }else if(old.estimate){
          if(!d.estimate||d.estimate.offset>old.estimate.offset+EPS)return;
          if(d.estimate.offset<old.estimate.offset-EPS)improved=true;
        }
      }
      if(improved){
        best=candidate;
        best.metrics.redistribution=redistributionQuality(best.result,potentialFor(fresh));
      }
    }
    acceptMove(centerLayout(best.result,basis),'center','balance');
    acceptMove(balanceStacks(best.result,basis),'balance','balance');
    if(opts.priority==='compact'){
      const changes=new Map();
      for(const {items,index} of best.result.pallets){
        const proposal=slideForContact(items,index,!!config.mirrored,basis,'compact');
        if(proposal&&sideArea(proposal,index)>sideArea(items,index)+EPS)
          for(const b of proposal)changes.set(b.id,b);
      }
      if(changes.size){
        acceptMove(best.result.placements.map(b=>changes.get(b.id)??b),'contact','compact');
        // A whole-deck translation retains the gained side contacts.
        acceptMove(centerLayout(best.result,basis),'recenter','balance');
      }
    }
  }
  // Whole-pattern alternative for repeated cargo. Preserve the exact set
  // already placed, and keep the previous winner until every check passes.
  const globalPallets={accepted:false};
  const rebuildLns={accepted:0,groups:0,probes:0};
  const voids={accepted:false};
  const patterns={accepted:false};
  const reduction={accepted:0,attempts:0,work:0,searches:[],balanceRejected:0};
  if(opts.patterns!==false&&opts.quality!==false&&opts.stack&&!locked.size&&!opts.shipments&&
     options.work==null&&!options.incumbent&&!options.verifiedAnchor&&best.metrics.pmcs>1){
    const placedIds=new Set(best.result.placements.map(b=>b.id));
    const candidates=fresh.filter(p=>placedIds.has(p.item.instanceId));
    const known=candidates.filter(p=>p.kg!=null).length;
    // Mixed mass data cannot safely compare the old and new deck offsets.
    // With no masses at all this is explicitly a geometry-only simulation.
    patterns.mass=known===0?'UNKNOWN':known===candidates.length?'KNOWN':'PARTIAL';
    const raw=patterns.mass==='PARTIAL'?null:repeatedLayout(candidates,best,basis,patterns);
    if(raw){
      let result=rebuild(raw);
      for(const translate of [centerLayout,balanceStacks]){
        const placements=translate(result,basis);
        if(placements)result=rebuild({...raw,placements});
      }
      const old=best.metrics;
      const candidate=inspect('foundation-patterns',result,m=>{
        patterns.proposed=m.pmcs;
        if(known>0&&!keepsBalance(m,old)){
          patterns.balanceRejected=true;
          return false;
        }
        return m.placed===old.placed&&m.pmcs<old.pmcs&&m.top<=old.top+EPS&&
          protects(m,old)&&protects(m,reference?.metrics)&&
          m.bilateral>=old.bilateral;
      });
      if(candidate){
        best=candidate;
        patterns.accepted=true;
        best.metrics.redistribution=redistributionQuality(best.result,potentialFor(fresh));
      }
    }
    // Every reduction is reversible until the entire candidate passes the
    // independent gateway, full support, identity and balance checks.
    if(opts.reduction!==false&&patterns.mass!=='PARTIAL'&&best.metrics.pmcs>1){
      function attempt(raw,kind){
        if(raw.placements.length!==placedIds.size||raw.placements.some(b=>!placedIds.has(b.id))||
            new Set(raw.placements.map(b=>b.id)).size!==placedIds.size)return false;
        let result=rebuild(raw);
        if(known&&kind!=='lns')for(const translate of [centerLayout,balanceStacks]){
          const placements=translate(result,basis);
          if(placements)result=rebuild({...raw,placements});
        }
        const old=best.metrics;
        const fill=kind==='voids';
        const candidate=inspect('foundation-reduce-'+kind+'-'+raw.allocated,result,m=>{
          if(known&&!keepsBalance(m,old)){
            reduction.balanceRejected++;
            return false;
          }
          if(m.placed!==old.placed||m.bilateral<old.bilateral||
             !protects(m,old)||!protects(m,reference?.metrics))return false;
          if(kind==='lns')return improves(result,m,best.result,old);
          if(fill)return m.top<=old.top+EPS&&betterFill(result,best.result);
          return m.pmcs<old.pmcs;
        });
        if(!candidate)return false;
        best=candidate;
        if(!fill&&kind!=='global'&&kind!=='lns')reduction.accepted++;
        best.metrics.redistribution=redistributionQuality(best.result,potentialFor(fresh));
        return true;
      }
      for(const raw of evacuations(best,kernel,reduction))if(attempt(raw,'evacuate'))break;
      if(best.metrics.pmcs>1)
        for(const raw of regroup(best,candidates,basis,reduction))if(attempt(raw,'group'))break;
      if(opts.globalPallets!==false&&best.metrics.pmcs>1){
        const prior=best.metrics;
        for(const raw of globalLayouts(candidates,best,basis,globalPallets)){
          if(!attempt(raw,'global'))continue;
          globalPallets.accepted=true;
          globalPallets.saved=prior.pmcs-best.metrics.pmcs;
          break;
        }
        if(opts.voids!==false&&best.metrics.pmcs>1){
          const cache=opts.rebuildLns!==false&&opts.lns&&opts.iterations&&opts.stale?{}:null;
          const before=best.result;
          for(const raw of globalLayouts(candidates,best,basis,voids,true,cache)){
            if(!attempt(raw,'voids'))continue;
            voids.accepted=true;
            voids.saved=before.pallets.length-best.metrics.pmcs;
            voids.heightSaved=heightSum(before)-heightSum(best.result);
            break;
          }
          if(cache&&best.metrics.pmcs>1){
            const prior=best.result;
            for(let round=0;round<Math.min(opts.iterations,3)&&best.metrics.pmcs>1;round++){
              const previous=best;
              for(const raw of rebuildGroups(best,cache,basis,rebuildLns)){
                if(!attempt(raw,'lns'))continue;
                rebuildLns.accepted++;
                break;
              }
              if(best===previous)break;
            }
            if(best.metrics.pmcs>1)for(const raw of sparseRepairs(best,kernel,rebuildLns)){
              if(!attempt(raw,'lns'))continue;
              rebuildLns.accepted++;
              break;
            }
            rebuildLns.saved=prior.pallets.length-best.metrics.pmcs;
            rebuildLns.heightSaved=heightSum(prior)-heightSum(best.result);
          }
        }
      }
    }
  }
  const max=best.metrics.placed;
  const eligible=pool.filter(p=>p.metrics.placed===max);
  const goals={recommended:best,count:goalWinner(eligible,'count'),compact:goalWinner(eligible,'compact'),
    balance:eligible.every(p=>p.metrics.meanOffset!=null)?goalWinner(eligible,'balance'):null};
  if(opts.quality!==false) for(const c of new Set([reference,...Object.values(goals)].filter(Boolean)))
    c.metrics.floor??=floorQuality(c.result);
  const summaries=Object.fromEntries(Object.entries(goals).map(([k,c])=>[k,c?compact(c):null]));
  const termination=originalWorkLimited||globalFloor.limited||layerCandidates.some(c=>c.limited)||foundationCandidates.some(c=>c.limited)||redistributionCandidates.some(c=>c.limited)?'WORK_LIMIT':stale>=opts.stale?'STAGNATION':
    !opts.lns?'STARTS_COMPLETE':!best.result.placements.length?'NO_PLACEMENTS':'ITERATION_LIMIT';
  const diagnostic={patterns,reduction,globalPallets,voids,rebuildLns,reserve,startWork,repairWork,winner:best.id,counters,termination,foundationCandidates,layerCandidates,redistributionCandidates,redistributionBaseline,globalFloor,seed:opts.seed,trace,destroy:adapt.destroy,repair:adapt.repair,
    distinct:new Set(Object.values(goals).filter(Boolean)).size,valid:pool.length,goals:summaries,
    reference:reference?compact(reference):null};
  // Optional display geometry stays outside the result and its snapshots.
  const previews=options.includeViews?[...new Set([reference,...Object.values(goals)].filter(Boolean))]
    .map(({id,result:r})=>({id,count:r.pallets.length,mirrored:!!r.config.mirrored,
      placements:r.placements.map(({id,x,y,z,w,l,h,palletIndex,name,color,weight,orientationFace})=>
        ({id,x,y,z,w,l,h,palletIndex,name,color,weight,orientationFace}))})):undefined;
  // Select only from the verified pool, with the same placed count as the
  // recommendation. Do not substitute the default when a goal is unavailable.
  const goal=options.goal??'recommended';
  const selected=Object.hasOwn(goals,goal)&&goals[goal];
  if(!selected)return {error:goal==='balance'?'Denge için her parçanın ağırlığı gerekli.':'Yerleşim hedefi kullanılamıyor.'};
  const result={...selected.result,engineVersion:'pmc-p15-r1',warnings:[...selected.result.warnings]};
  if(!opts.shipments)result.unplaced=result.unplaced.map(b=>({
    ...b,reason:explainMissing(byIdMap.get(b.id),issues.get(b.id),basis,config,result,termination==='WORK_LIMIT',locked.size)
  }));
  result.warnings[2]='Denge tahmini, kutu merkezlerine ve girilen ağırlıklara dayanır. Eksik veriler bilinmiyor olarak kalır.';
  result.warnings[3]='Tam yüzey desteği ve girilen istif sınırları denetlendi. Ambalaj dayanımı ve sabitleme doğrulanmadı.';
  if(opts.stackLimits)result.warnings.push('Girilen istif sınırları yalnızca yerleşen parçalar için denetlendi. Yüzey yükleri alan ortalamasıdır.');
  const evaluation=gate(result);
  return {result,evaluation,diagnostics:{next:diagnostic},previews};
}
