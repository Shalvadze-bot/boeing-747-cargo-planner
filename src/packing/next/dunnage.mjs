// P13. Proposals only: the packing engine and P03 keep their original cargo
// accounting. No EPS is installed, treated as cargo, or used to turn an
// unsupported box into an accepted plan.
import {PMC,contourHeight,orientations,preparePacking} from '../../pmc-engine.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {boundary} from './mep.mjs';
import {EPS,boundsOK,cover,intersects,overlapsXY,stable} from './spatial.mjs';
import {mechanics} from './mechanics.mjs';
import {rank} from '../p04/search.mjs';
import {checkMass} from './load-check.mjs';

const volume=b=>b.w*b.l*b.h;
const unique=values=>[...new Set(values)].sort((a,b)=>a-b);
const sized=b=>[b.w,b.l,b.h].every(n=>Number.isFinite(n)&&n>EPS)&&Number.isFinite(volume(b));
const same=(a,b)=>Math.abs(a-b)<=EPS;
const canBear=b=>b.stackable===true&&b.maxStackLoadKg!==0;
function inside(b,mirrored) {
  const r=boundary(b.palletIndex);
  return boundsOK(b)&&b.x>=r.x0-EPS&&b.y>=r.y0-EPS&&b.z>=0&&b.x+b.w<=r.x1+EPS&&
    b.y+b.l<=r.y1+EPS&&b.z+b.h<=contourHeight(mirrored?b.x:b.x+b.w,mirrored)+EPS;
}
const pending={operationalApproved:false,strength:'UNKNOWN',compression:'UNKNOWN',restraint:'UNKNOWN',
  physicalDeployment:'NOT_INSTALLED'};
const permutations=([w,l,h])=>[[w,l,h],[l,w,h],[h,l,w],[l,h,w],[w,h,l],[h,w,l]];

// A deterministic guillotine cut plan. Reuse offcuts, do not double-spend
// inventory. A block that will not fit one stock piece remains unresolved;
// stacking pieces of EPS or splicing them is not silently allowed.
export function cutInventory(blocks,stock) {
  if(!Array.isArray(blocks)||!blocks.every(sized))throw new RangeError('Bad cut');
  if(stock==null)return {status:blocks.length?'UNKNOWN':'NOT_NEEDED',cuts:[],stockUsedM3:0,remaining:null};
  if(!Array.isArray(stock)||new Set(stock.map(s=>s.id)).size!==stock.length||
    stock.some(s=>!s.id||!sized(s)||!Number.isInteger(s.quantity)||s.quantity<=0))
    throw new RangeError('Bad EPS stock');
  let pieces=[];
  const inventory=stock.map(s=>({...s}));
  const initial=inventory.reduce((n,s)=>n+s.quantity*volume(s),0);
  if(!Number.isFinite(initial))throw new RangeError('EPS inventory volume');
  const cuts=[],unresolved=[];
  for(const b of [...blocks].sort((a,b)=>volume(b)-volume(a)||stable(a.id,b.id))) {
    let chosen;
    for(const s of [...pieces,...inventory.filter(s=>s.quantity>0)]) {
      const choices=s.rotate===false?[[b.w,b.l,b.h]]:permutations([b.w,b.l,b.h]);
      for(const [w,l,h] of choices) {
        if(w>s.w+EPS||l>s.l+EPS||h>s.h+EPS)continue;
        const score=[volume(s)-volume(b),Number(s.quantity!=null),Math.min(s.w-w,s.l-l,s.h-h)];
        if(!chosen||rank(score,chosen.score)<0)chosen={s,w,l,h,score};
      }
    }
    if(!chosen){unresolved.push(b.id);continue;}
    const {s,w,l,h}=chosen;
    const sheet=s.sheet??(s.id+'#'+s.quantity);
    const origin={x:s.x??0,y:s.y??0,z:s.z??0};
    if(s.quantity!=null)s.quantity--;
    else pieces=pieces.filter(p=>p!==s);
    cuts.push({block:b.id,sheet,...origin,w,l,h});
    const remnants=[
      {...origin,x:origin.x+w,w:s.w-w,l:s.l,h:s.h},
      {...origin,y:origin.y+l,w,l:s.l-l,h:s.h},
      {...origin,z:origin.z+h,w,l,h:s.h-h},
    ];
    pieces.push(...remnants.filter(sized).map(p=>({...p,sheet,rotate:s.rotate})));
  }
  const stockUsedM3=cuts.reduce((n,c)=>n+volume(c),0)/1e6;
  const remainingM3=(inventory.reduce((n,s)=>n+volume(s)*s.quantity,0)+pieces.reduce((n,s)=>n+volume(s),0))/1e6;
  return {status:!blocks.length?'NOT_NEEDED':unresolved.length?'INSUFFICIENT':'CUTTABLE',
    cuts,unresolved,stockUsedM3,remainingM3,remaining:{inventory,offcuts:pieces}};
}

function coalesce(cells) {
  let work=cells;
  for(const [a,d,other,span] of [['x','w','y','l'],['y','l','x','w']]) {
    const next=[];
    for(const c of work.sort((p,q)=>p[a]-q[a])) {
      const prev=next.find(p=>same(p[a]+p[d],c[a])&&same(p[other],c[other])&&same(p[span],c[span])&&
        same(p.z,c.z)&&same(p.h,c.h));
      if(prev)prev[d]+=c[d];else next.push({...c});
    }
    work=next;
  }
  return work;
}

function gapsBelow(target,boxes,lease) {
  const below=boxes.filter(b=>overlapsXY(target,b)&&b.z+b.h<=target.z+EPS);
  const xs=unique([target.x,target.x+target.w,...below.flatMap(b=>[Math.max(b.x,target.x),Math.min(b.x+b.w,target.x+target.w)])]);
  const ys=unique([target.y,target.y+target.l,...below.flatMap(b=>[Math.max(b.y,target.y),Math.min(b.y+b.l,target.y+target.l)])]);
  const gaps=[];
  let touch=false;
  for(let i=1;i<xs.length;i++)for(let j=1;j<ys.length;j++) {
    if(!lease())return {error:'WORK_LIMIT'};
    const region={x:xs[i-1],y:ys[j-1],w:xs[i]-xs[i-1],l:ys[j]-ys[j-1]};
    if(region.w<=EPS||region.l<=EPS)continue;
    const base=below.filter(b=>overlapsXY(region,b)).sort((a,b)=>b.z+b.h-a.z-a.h)[0];
    if(base&&!canBear(base))return {error:'FORBIDDEN_SUPPORT'};
    const z=base?base.z+base.h:0;
    if(same(z,target.z))touch=true;
    else gaps.push({...region,z,h:target.z-z,palletIndex:target.palletIndex});
  }
  if(!touch)return {error:'NO_CARGO_CONTACT'};
  return {gaps:coalesce(gaps)};
}

function findReal(gaps,items,target) {
  let best;
  for(const item of items) {
    if(!canBear(item)||item.instanceId===target.id)continue;
    for(const [w,l,h,orientationFace] of orientations(item))for(const g of gaps) {
      if(!same(h,g.h)||w>g.w+EPS||l>g.l+EPS)continue;
      if(item.maxStackLoadKg!=null&&(target.weight==null||target.weight>item.maxStackLoadKg+EPS))continue;
      if(!best||w*l*h>volume(best))best={...g,w,l,h,orientationFace,id:item.instanceId,rowId:item.id,
        weight:item.weight??null,stackable:true,maxStackLoadKg:item.maxStackLoadKg};
    }
  }
  return best;
}

// Input is a frozen set of real cartons and a proposed, as-yet-unaccepted
// upper carton. Inspect the entire underside, including interior and side gaps.
export function proposeSupport({boxes,target,remaining=[],stock=null,densityKgM3=null,mirrored=false,pmcBalance,
    rows=[],lease=()=>true}) {
  const hold=reason=>({...pending,status:'HOLD',reason,blocks:[],addedCargo:[]});
  if(densityKgM3!=null&&!(Number.isFinite(densityKgM3)&&densityKgM3>0))throw new RangeError('EPS density');
  if(!target||!(target.z>EPS)||!inside(target,mirrored)||boxes.some(b=>b.palletIndex!==target.palletIndex||
      !inside(b,mirrored)||b.id===target.id||intersects(b,target)))return hold('INVALID_TARGET');
  const available=[...remaining],placed=[...boxes],addedCargo=[];
  let result=gapsBelow(target,placed,lease);
  if(result.error)return hold(result.error);
  // Before an EPS proposal try actual unplaced pieces. Never cut a carton,
  // move an existing support, borrow a piece twice or invent a permission.
  while(result.gaps.length&&available.length) {
    if(!lease())return hold('WORK_LIMIT');
    const next=findReal(result.gaps,available,target);
    if(!next)break;
    if(placed.some(b=>b.id===next.id||intersects(b,next)))return hold('INVALID_FILLER');
    addedCargo.push(next);placed.push(next);
    available.splice(available.findIndex(b=>b.instanceId===next.id),1);
    result=gapsBelow(target,placed,lease);
    if(result.error)return hold(result.error);
  }
  const blocks=result.gaps.map((gap,i)=>({...gap,id:'EPS@'+target.id+'-'+(i+1),kind:'DUNNAGE',
    weight:densityKgM3==null?null:volume(gap)*densityKgM3/1e6,stackable:true}));
  if(blocks.length+placed.length+1>200)return hold('ANALYSIS_CAPACITY');
  for(const b of blocks) {
    if(!inside(b,mirrored)||placed.some(p=>p.id===b.id||intersects(b,p))||intersects(b,target))return hold('BLOCK_CONFLICT');
    if(b.z>EPS&&!cover(b,placed.filter(p=>canBear(p)&&same(p.z+p.h,b.z))).full)return hold('BLOCK_WITHOUT_BASE');
    placed.push(b);
  }
  const contacts=placed.filter(p=>canBear(p)&&same(p.z+p.h,target.z));
  if(!cover(target,contacts).full)return hold('UNCOVERED');
  const calculation=mechanics({placements:[...placed,target]},{rows,requireDeclaredSupport:false});
  if(calculation.violations.length)return hold(calculation.violations[0].code);
  const load=checkMass([...placed,target].map(b=>({...b,y:b.y-b.palletIndex*PMC.length})),pmcBalance);
  if(load.violations.length)return hold(load.violations[0]);
  if(load.missing.length)return hold('MISSING_MASS_OR_TARE');
  const inventory=cutInventory(blocks,stock);
  const epsM3=blocks.reduce((sum,b)=>sum+volume(b),0)/1e6;
  const epsKg=!blocks.length?0:densityKgM3==null?null:epsM3*densityKgM3;
  const cargoM3=[...boxes,...addedCargo,target].reduce((n,b)=>n+volume(b),0)/1e6;
  return {...pending,status:inventory.status==='INSUFFICIENT'?'HOLD':blocks.length?'EPS_PROPOSAL':'CARGO_ONLY',
    reason:inventory.status==='INSUFFICIENT'?'INSUFFICIENT_STOCK':null,
    target,blocks,addedCargo,inventory,epsM3,epsKg,cargoM3,occupiedM3:cargoM3+epsM3,load,
    geometry:'CONTACT_ONLY',mechanicalUnknowns:calculation.missing};
}

// After LNS/ALNS only, inspect outstanding demand. These mutually exclusive
// suggestions are never merged with the validated result or its load totals.
export function dunnageStudy(plan,{stock=null,densityKgM3=null,budget=25000}={}) {
  if(!Number.isInteger(budget)||budget<0||budget>1000000)throw new RangeError('Dunnage budget');
  const empty={...pending,installedKg:0,installedM3:0,proposed:null};
  if(plan.config.longCargo||plan.config.allowOverhang)return {...empty,status:'SPECIAL_REVIEW'};
  if(!plan.unplaced.length)return {...empty,status:'NO_GAP_REQUIRED'};
  if(!plan.validationOrigin?.rows)return {...empty,status:'MISSING_ORIGIN'};
  const {rows,config}=normalizePmcInput(plan.validationOrigin.rows,plan.config);
  const {items}=preparePacking(rows,config);
  const byRow=new Map(rows.map(r=>[r.id,r]));
  const missing=new Set(plan.unplaced.map(p=>p.id));
  const todo=items.filter(b=>missing.has(b.instanceId)).map(b=>({...b,allowRotation:byRow.get(b.id)?.allowRotation===true,
    stackable:byRow.get(b.id)?.stackable===true}));
  const lease=()=>--budget>=0;
  let best=null;
  outer:for(const item of todo)for(const deck of plan.pallets) {
    const boxes=deck.items.map(b=>({...b,maxStackLoadKg:byRow.get(b.rowId)?.maxStackLoadKg,stackable:byRow.get(b.rowId)?.stackable===true}));
    const r=boundary(deck.index);
    const seen=new Set();
    for(const [w,l,h,orientationFace] of orientations(item))for(const base of boxes.filter(canBear)) {
      if(w>PMC.usableWidth+EPS||l>PMC.usableLength+EPS||base.z+base.h+h>PMC.maxHeight+EPS)continue;
      const z=base.z+base.h;
      for(const x of [base.x,base.x+base.w-w,r.x0,r.x1-w])for(const y of [base.y,base.y+base.l-l,r.y0,r.y1-l]) {
        if(!lease())break outer;
        const k=[x,y,z,w,l,h].join('/');
        if(seen.has(k))continue;
        seen.add(k);
        const target={id:item.instanceId,rowId:item.id,x,y,z,w,l,h,palletIndex:deck.index,
          weight:item.weight??null,stackable:item.stackable,orientationFace};
        const p=proposeSupport({boxes,target,remaining:todo,stock,densityKgM3,rows,mirrored:config.mirrored,
          pmcBalance:config.pmcBalance,lease});
        if(p.status==='HOLD')continue;
        const key=[-p.addedCargo.length,p.epsM3,p.blocks.length,z];
        if(!best||rank(key,best.key)<0)best={key,p};
      }
    }
  }
  return {...empty,status:best?.p.status??(budget<0?'WORK_LIMIT':'NO_PROPOSAL'),
    proposed:best?.p??null,limited:budget<0};
}
