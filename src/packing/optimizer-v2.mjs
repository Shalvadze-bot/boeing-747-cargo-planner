import { footprintContact } from './vcs.mjs';
import { clusteredOrdering, DEFAULT_CLUSTER_THRESHOLDS, validClusterThresholds } from './clustered-sorting.mjs';
import { legacyPalletGlobalY, mmToCm } from '../geometry/coordinates.mjs';
import { NUMERICAL_EPS_MM, roofTransitions } from '../geometry/pmc-geometry.mjs';
import { validateSingleLayerCandidate } from '../geometry/validate-placement.mjs';
import { indexPalletMembers } from '../geometry/pallet-membership.mjs';
import { createSearchBudget } from './search-budget.mjs';
import { researchCandidateEligible, validateGeometryPlan } from '../geometry/validate-plan.mjs';
import { profileRef, resolveProfile, positionGeometry } from '../profiles/aircraft-profiles.mjs';
import { strategyOrder } from '../pmc-search-strategies.mjs';
import { boxRect, rectArea, subtractRectangle, usableFootprint } from './maximal-space.mjs';
import { singleLayerInput, stableId } from './single-layer-input.mjs';

const EPS=NUMERICAL_EPS_MM;
export const OPTIMIZER_VERSION='pmc-v2.1';
export const DEFAULT_CANDIDATE_BUDGET=40_000;
const compareScore=(a,b)=>{
  for(let i=0;i<a.length;i++) if(a[i]!==b[i]) return a[i]-b[i];
  return 0;
};
const fitsSize=(rect,shape)=>rect.x1-rect.x0>=shape.w-EPS && rect.y1-rect.y0>=shape.l-EPS;

function possibleOrigins(rect,shape,roof,width,mirrored) {
  const maxX=rect.x1-shape.w, maxY=rect.y1-shape.l;
  const roofXs=roofTransitions(roof,shape.h,width,mirrored);
  const roofYs=roof?.longitudinalMm??[];
  const clipped=(values,min,max)=>[...new Set(values.filter(v=>v>=min-EPS&&v<=max+EPS)
    .map(v=>Math.max(min,Math.min(max,v))))].sort((a,b)=>a-b);
  return {
    xs:clipped([rect.x0,maxX,...roofXs.flatMap(x=>[x,x-shape.w])],rect.x0,maxX),
    ys:clipped([rect.y0,maxY,...roofYs.flatMap(y=>[y,y-shape.l])],rect.y0,maxY),
  };
}

function* candidates(item, pallet, roof, width, mirrored, budget) {
  const seen=new Set();
  for(const rect of pallet.free) for(const shape of item.orientations) {
    if(!budget.spend('probes')) return;
    if(!fitsSize(rect,shape)) continue;
    const {xs,ys}=possibleOrigins(rect,shape,roof,width,mirrored);
    for(const y of ys) for(const x of xs) {
      const key=`${x}|${y}|${shape.yaw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      yield {id:item.id,x,y,z:0,...shape};
    }
  }
}

function sortingStarts(items, footprint, geometry, profile, includeHeavyFirst, hint, budget, clusterThresholds) {
  const width=profile.deck.nominalMm.value.width, roof=geometry.contour?.roof;
  const feasible=new Map(), signatures=new Map();
  // Give the feasibility-based ordering a bounded share of the shared search budget.
  const probeCap=budget.remaining()>=20 ? Math.floor(budget.remaining()/4) : 0;
  for (const item of [...items].sort((a,b)=>stableId(a.id,b.id))) {
    let count=0;
    const feasibleYaw=[];
    for (const shape of item.orientations) {
      if (budget.probes>=probeCap || !budget.spend('probes')) break;
      if (!fitsSize(footprint,shape)) continue;
      const {xs,ys}=possibleOrigins(footprint,shape,roof,width,geometry.mirrored);
      const fits=xs.some(x=>ys.some(y=>budget.probes<probeCap && budget.spend('probes') &&
        validateSingleLayerCandidate({id:item.id,x,y,z:0,...shape},item,profile,geometry,[]).eligible));
      if (fits) { count++; feasibleYaw.push(shape.yaw); }
    }
    const exhausted=budget.probes>=probeCap;
    feasible.set(item.id,exhausted ? item.orientations.length : count);
    if (clusterThresholds) signatures.set(item.id,JSON.stringify([
      item.orientations.map(shape=>shape.yaw),exhausted?'unchecked':feasibleYaw,
      roofTransitions(roof,item.h,width,geometry.mirrored),
    ]));
    if (budget.check()) break;
  }
  const modes=[
    ['area',(a,b)=>b.area-a.area],
    ['volume',(a,b)=>b.volume-a.volume],
    ['height',(a,b)=>b.h-a.h],
    ['longest',(a,b)=>Math.max(b.w,b.l)-Math.max(a.w,a.l)],
    ['fewest-orientations',(a,b)=>(feasible.get(a.id)??a.orientations.length)-(feasible.get(b.id)??b.orientations.length)||b.area-a.area],
  ];
  if (includeHeavyFirst && items.every(item=>Number.isFinite(item.row.weight))) {
    modes.push(['heavy-first-experimental',(a,b)=>b.row.weight-a.row.weight||b.area-a.area]);
  }
  const requested=strategyOrder(hint,item=>item.row);
  if (requested) modes.unshift([hint,requested]);
  const starts=modes.map(([name,compare])=>[name,[...items].sort((a,b)=>compare(a,b)||stableId(a.id,b.id))]);
  if (clusterThresholds && !budget.check()) {
    starts.push(['clustered',clusteredOrdering(items,item=>signatures.get(item.id),clusterThresholds)]);
  }
  return starts;
}

function scorePlacement(free,next,roofMargin,index,box,policy,previousFree,contact) {
  let useful=0, largest=0;
  for(const space of free) {
    const area=rectArea(space);
    largest=Math.max(largest,area);
    if(next?.orientations.some(shape=>fitsSize(space,shape))) useful=Math.max(useful,area);
  }
  const coordinates=[index,box.y,box.x,box.yaw];
  const tail=[free.length,-(roofMargin??0),...coordinates];
  if (policy==='vcs') return [-useful,-largest,free.length,-(roofMargin??0),-contact,...coordinates];
  if (policy==='residual') return [-useful,-largest,...tail];
  let cavityWaste=Infinity,shortWaste=Infinity;
  for (const rect of previousFree) {
    if(box.x<rect.x0-EPS||box.y<rect.y0-EPS||box.x+box.w>rect.x1+EPS||box.y+box.l>rect.y1+EPS) continue;
    const waste=rectArea(rect)-box.w*box.l;
    const short=Math.min(rect.x1-rect.x0-box.w,rect.y1-rect.y0-box.l);
    if(waste<cavityWaste||(waste===cavityWaste&&short<shortWaste)) {cavityWaste=waste;shortWaste=short;}
  }
  return [cavityWaste,shortWaste,-useful,-largest,...tail];
}

function search(start, context, budget, policy) {
  const {profile,geometry,footprint,maxPallets,vcsBoundaryWeight}=context;
  const roof=geometry.contour?.roof, width=profile.deck.nominalMm.value.width;
  const [strategy,items]=start;
  const pallets=[], missed=[], placements=[];
  let minimumContourMm=null, stopped=null;
  const freshPallet=()=>({free:[footprint],boxes:[]});
  for(let ordinal=0;ordinal<items.length;ordinal++){
    const item=items[ordinal], next=items[ordinal+1];
    let best=null;
    const available=pallets.length<maxPallets?[...pallets,freshPallet()]:pallets;
    for(const [index,pallet] of available.entries()) {
      if(index===pallets.length && best) break;
      for(const box of candidates(item,pallet,roof,width,geometry.mirrored,budget)) {
        if(!budget.spend('generated')) break;
        budget.collisionQueries++;
        const finding=validateSingleLayerCandidate(box,item,profile,geometry,pallet.boxes);
        if(!finding.eligible) {budget.rejected++;continue;}
        const free=subtractRectangle(pallet.free,boxRect(box));
        const contact=policy==='vcs' ? footprintContact(box,pallet.boxes,footprint,vcsBoundaryWeight).normalized : 0;
        const score=scorePlacement(free,next,finding.roofMarginMm,index,box,policy,pallet.free,contact);
        if(!best||compareScore(score,best.score)<0) best={box,pallet,index,free,score,finding};
      }
      stopped=budget.check();
      if(stopped) break;
    }
    if(best && stopped!=='CANCELLED'){
      const {box,pallet,index,free,finding}=best;
      if(index===pallets.length) pallets.push(pallet);
      pallet.free=free;
      pallet.boxes.push(box);
      placements.push({box,index,item});
      if(finding.roofMarginMm!==null) minimumContourMm=Math.min(minimumContourMm??Infinity,finding.roofMarginMm);
    } else missed.push({item,stopped});
    if(stopped) {
      for(const pending of items.slice(ordinal+1)) missed.push({item:pending,stopped});
      break;
    }
  }
  const usefulResidualMm2=pallets.reduce((sum,pallet)=>sum+Math.max(0,...pallet.free.map(rectArea)),0);
  return {strategy,policy,pallets,missed,placements,minimumContourMm,usefulResidualMm2,stopped};
}

function convertPlan(layout,context,held,requested) {
  const {profile,rows,config}=context;
  const length=mmToCm(profile.deck.nominalMm.value.length);
  const placements=layout.placements.map(({box,index,item})=>({
    id:box.id,rowId:item.row.id,name:item.row.name??item.row.id,color:item.row.color,
    x:mmToCm(box.x),y:legacyPalletGlobalY(mmToCm(box.y),index,length),z:0,
    w:mmToCm(box.w),l:mmToCm(box.l),h:mmToCm(box.h),orientationFace:'upright',rotated:box.yaw===90,
    weight:item.row.weight??null,stackable:item.row.stackable===true,
    palletIndex:index,touchedPallets:[index],overhangCm:0,reviewRequired:false,supportIds:[],supportId:null,
  }));
  const unplaced=layout.missed.map(({item,stopped})=>({id:item.id,rowId:item.row.id,name:item.row.name??item.row.id,
    quantity:1,reason:stopped?'Arama bütçesi veya iptal nedeniyle kalan adaylar incelenmedi.':
      'İzinli tek katman konumları, kontur ve PMC sınırı içinde yer bulunamadı.'}));
  const pallets=[...indexPalletMembers(placements)].sort(([a],[b])=>a-b).map(([index,items])=>({index,items}));
  const summary={requestedCount:requested,placedCount:placements.length,unplacedCount:unplaced.length,heldCount:held.length,
    palletCount:pallets.length,physicalPmcCount:pallets.length,overhangCount:0,
    volumeM3:placements.reduce((sum,b)=>sum+b.w*b.l*b.h/1e6,0),
    knownWeightKg:placements.reduce((sum,b)=>sum+(b.weight??0),0),
    unknownWeightCount:placements.filter(b=>b.weight===null).length};
  const result={config,geometryProfile:config.geometryProfile,profile:{name:profile.label,mirrored:!!config.mirrored,status:profile.evidence},
    placements,unplaced:[...unplaced,...held],pallets,summary,errors:[],
    warnings:['Tek katmanlı araştırma yerleşimi. Operasyonel uygunluk doğrulanmadı.']};
  result.geometryReview=validateGeometryPlan({rows,config,result,fresh:true});
  return result;
}

function better(layout, incumbent) {
  if (!incumbent) return true;
  const count=layout.placements.length-incumbent.placements.length;
  const pallets=incumbent.pallets.length-layout.pallets.length;
  const margin=layout.minimumContourMm===null||incumbent.minimumContourMm===null ? 0 :
    layout.minimumContourMm-incumbent.minimumContourMm;
  return (count||pallets||(Math.abs(margin)>EPS?margin:0)||layout.usefulResidualMm2-incumbent.usefulResidualMm2)>0;
}

export function runPackingV2(rows, config={}, {candidateBudget=DEFAULT_CANDIDATE_BUDGET,signal,includeHeavyFirst=false,hint,timeBudgetMs=Infinity,onIncumbent,clustering=false,clusterThresholds:thresholdOverrides,vcs=false,vcsBoundaryWeight=0.25}={}) {
  const started=performance.now();
  const profile=resolveProfile(config.geometryProfile);
  const maxPallets=config.maxPallets??6;
  const {pieces,held,errors,requested}=singleLayerInput(rows);
  if(!profile) errors.push('Geometri profili veya revizyonu bilinmiyor.');
  if(!Number.isInteger(maxPallets)||maxPallets<1||maxPallets>30) errors.push('PMC sınırı 1–30 olmalı.');
  if(config.longCargo||config.allowOverhang) errors.push('V2 yalnız taşmasız, tek katmanlı standart yerleşim yapar.');
  if(!Number.isInteger(candidateBudget)||candidateBudget<0||candidateBudget>200_000) errors.push('Aday bütçesi geçersiz.');
  const clusterThresholds=clustering ? {...DEFAULT_CLUSTER_THRESHOLDS,...thresholdOverrides} : null;
  if (clusterThresholds && !validClusterThresholds(clusterThresholds)) errors.push('Küme eşikleri 0–1 aralığında olmalı.');
  if (vcs && (!Number.isFinite(vcsBoundaryWeight) || vcsBoundaryWeight<0 || vcsBoundaryWeight>1)) {
    errors.push('VCS sınır temas ağırlığı 0–1 aralığında olmalı.');
  }
  const scope=profile?.kind==='recorded'?'FOOTPRINT_ONLY':profile?.kind==='conditional'?'CONDITIONAL_TC_MCZ':
    profile?.kind==='legacy'?'LEGACY_ZX11':null;
  const assumptions=[
    'Tek taban katmanı, yatay yönler, kaynakça doğrulanmamış operasyonel uygunluk.',
    ...(profile?.assumptions??[]),
    ...(scope==='FOOTPRINT_ONLY'?['Gerçek TC-MCZ tavanı ve fiziksel datum dönüşümü bilinmiyor. Hesap yalnız taban alanını sınar.']:[]),
  ];
  const base={engineVersion:OPTIMIZER_VERSION,scope,assumptions,operationalApproved:false,candidateBudget,
    eligibleCount:pieces.length};
  if(errors.length) return {config,placements:[],unplaced:[],pallets:[],errors,
    optimization:{...base,termination:'INVALID_INPUT',runtimeMs:performance.now()-started}};
  const normalized={...config,maxPallets,packingEngine:'v2',allowOverhang:false,geometryProfile:profileRef(profile)};
  const footprint=usableFootprint(profile.deck);
  const geometry=positionGeometry(profile,undefined,config.mirrored===true);
  const context={profile,geometry,footprint,maxPallets,signal,rows,config:normalized,vcsBoundaryWeight};
  const budget=createSearchBudget(candidateBudget,{signal,deadline:started+timeBudgetMs});
  let best, result, iterations=0, evaluated=0, invalidLayouts=0, termination='COMPLETED_STARTS';
  const starts=budget.check()?[]:sortingStarts(pieces,footprint,geometry,profile,includeHeavyFirst,hint,budget,clusterThresholds);
  if(budget.check()) termination=budget.stopped;
  const policies=vcs?['residual','cavity','vcs']:['residual','cavity'];
  // Run established policies first within the same total budget.
  const startsByPolicy=[...starts.flatMap(start=>policies.slice(0,2).map(policy=>[start,policy])),
    ...(vcs?starts.map(start=>[start,'vcs']):[])];
  for (const [start,policy] of startsByPolicy) {
    if(budget.check()) {termination=budget.stopped;break;}
    const layout=search(start,context,budget,policy);
    evaluated++;
    if(better(layout,best)) {
      const reviewed=convertPlan(layout,context,held,requested);
      if(researchCandidateEligible(reviewed.geometryReview,{allowEmpty:true})) {
        best=layout;result=reviewed;
        if (reviewed.placements.length) onIncumbent?.({...reviewed,optimization:{...base,
          sortingStrategy:layout.strategy,fitPolicy:layout.policy,termination:'INCUMBENT'}});
      }
      else invalidLayouts++;
    }
    if(layout.stopped) {termination=layout.stopped;break;}
    iterations++;
  }
  if(!result){
    result=convertPlan({placements:[],pallets:[],missed:pieces.map(item=>({item,stopped:termination!=='COMPLETED_STARTS'}))},
      context,held,requested);
    if(invalidLayouts&&termination==='COMPLETED_STARTS') termination='NO_VALID_INCUMBENT';
  }
  return {...result,optimization:{...base,sortingStrategy:best?.strategy??null,fitPolicy:best?.policy??null,
    candidatesGenerated:budget.generated,candidatesRejected:budget.rejected,
    feasibilityProbes:budget.probes,collisionQueries:budget.collisionQueries,searchWork:budget.generated+budget.probes,
    iterationsCompleted:iterations,startsEvaluated:evaluated,invalidLayouts,
    minimumContourMm:best?.minimumContourMm??null,usefulResidualMm2:best?.usefulResidualMm2??0,
    termination,runtimeMs:performance.now()-started}};
}
