import {PMC,orientations} from '../../pmc-engine.mjs';
import {runLongCargo} from '../../pmc-long-cargo.mjs';
import {placementGeometry} from '../long-cargo/occupancy.mjs';
import {placementBounds,within} from '../long-cargo/geometry-bounds.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {stampPlannerResult} from '../../p03/planner-validation.mjs';
import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';
import {rank} from '../p04/search.mjs';
import {EPS,boundsOK,cover,intersects,stable} from './spatial.mjs';
import {supportHull,signedMargin} from './mechanics.mjs';
import {withReservedRows,stripRows,P14_VERSION,P14_FRAME} from './long-frame.mjs';
import {checkMass} from './load-check.mjs';
import {balanceProfile,measurePmcBalance} from '../../pmc-long-balance.mjs';
import {lateralBounds} from '../../pmc-long-cargo.mjs';

// P14. An equal-pitch cell is a local reservation, not an aircraft position.
// The two evaluations below never grant a physical or operational approval.
const directions=['left','right','front','rear'];
const key=(x,y)=>'S('+x+','+y+')';
const same=(a,b)=>Math.abs(a-b)<=EPS;
const status={scope:'LONG_RESEARCH_ONLY',operationalApproved:false,transferAllowed:false};
function policyCheck(p) {
  for(const k of ['minSupportFraction','minSupportLengthCm','maxOverhangCm','maxGrossKg','tareKg'])
    if(p[k]!=null&&(!Number.isFinite(p[k])||p[k]<0))throw new RangeError('Invalid '+k);
  if(p.minSupportFraction>1||p.maxGrossKg===0)throw new RangeError('Support fraction or gross');
  if(p.sides!=null&&(!Array.isArray(p.sides)||p.sides.some(s=>!directions.includes(s))))throw new RangeError('Sides');
  if(p.additionalSupports!=null&&!(p.additionalSupports instanceof Map))throw new RangeError('Support map');
  if(p.neighbourEnvelopes!=null&&!(p.neighbourEnvelopes instanceof Map))throw new RangeError('Neighbour map');
}
function unionLength(segments) {
  let end=-Infinity,total=0;
  for(const [a,b] of segments.sort((p,q)=>p[0]-q[0])) {
    total+=Math.max(0,b-Math.max(a,end));end=Math.max(b,end);
  }
  return total;
}
function clipVolume(b,cell) {
  const dx=cell.x*PMC.width,dy=cell.y*PMC.length;
  return Math.max(0,Math.min(b.x+b.w,dx+PMC.width)-Math.max(b.x,dx))*
    Math.max(0,Math.min(b.y+b.l,dy+PMC.length)-Math.max(b.y,dy))*b.h/1e6;
}
// A supplied free region is relative to the reserved cell's origin. It
// describes a space that could have been used *before* the intrusion.
// Count the clipped intersection once across all boxes and Z levels. No
// remaining volume is released for other cargo or copied to the aircraft.
function neighbourVolume(cell,boxes,region) {
  if(!boundsOK(region)||region.x<0||region.y<0||region.z<0||
    region.x+region.w>PMC.width+EPS||region.y+region.l>PMC.length+EPS||
    !Number.isFinite(region.w*region.l*region.h))throw new RangeError('Neighbour region');
  const x=cell.x*PMC.width+region.x,y=cell.y*PMC.length+region.y;
  const z=region.z,top=z+region.h;
  const levels=[...new Set([z,top,...boxes.flatMap(b=>[b.z,b.z+b.h]).filter(h=>h>z&&h<top)])].sort((a,b)=>a-b);
  let cm3=0;
  for(let i=1;i<levels.length;i++) {
    const lo=levels[i-1],hi=levels[i];
    const active=boxes.filter(b=>b.z<hi&&b.z+b.h>lo);
    cm3+=cover({...region,x,y},active).area*(hi-lo);
  }
  const total=region.w*region.l*region.h;
  return {inputRegionM3:total/1e6,occupiedInRegionM3:cm3/1e6,
    usableNeighbourM3:Math.max(0,total-cm3)/1e6,availability:'RESERVED'};
}
function capacityCheck(boxes,rows,fail,unknown) {
  const paths=new Map();
  for(const b of [...boxes].sort((a,b)=>a.z-b.z)) {
    const supports=b.z<=EPS?[]:boxes.filter(a=>a.stackable===true&&same(a.z+a.h,b.z));
    const surface=cover(b,supports);
    if(b.z>EPS&&!surface.full)fail(b.id,'UPPER_GAP');
    const direct=surface.spans.map(s=>s.id).sort(stable);
    if(JSON.stringify(direct)!==JSON.stringify([...(b.supportIds??[])].sort(stable)))fail(b.id,'SUPPORT_CHANGED');
    const ancestors=new Set(direct);
    for(const id of direct)for(const k of paths.get(id)?.ancestors??[])ancestors.add(k);
    for(const id of ancestors) {
      const node=paths.get(id);
      if(!node) {fail(b.id,'BROKEN_SUPPORT');continue;}
      node.kg+=b.weight??0;
      if(node.limit==null)unknown.add('BEARING');
      else if(b.weight==null||node.kg>node.limit+EPS)fail(id,'STACK_CAPACITY');
    }
    paths.set(b.id,{ancestors,kg:0,limit:rows.get(b.rowId)?.maxStackLoadKg});
  }
}

export function measureLong(plan,policy={}) {
  if(!plan?.config?.longCargo)throw Error('Special mode only');
  policyCheck(policy);
  const rows=new Map((plan.validationOrigin?.rows??[]).map(r=>[r.id,r]));
  if([...rows.values()].some(r=>r.maxStackLoadKg!=null&&(!Number.isFinite(r.maxStackLoadKg)||r.maxStackLoadKg<0)))
    throw new RangeError('Stack capacity');
  const violations=[],unknown=new Set(['ADJACENT_CONTOUR','PATH','RESTRAINT','DEFLECTION','STATIONS','ACTUAL_SUPPORT']);
  const fail=(id,reason)=>violations.push({id,reason});
  const origins=stripRows(plan,PMC.length);
  if(!origins||plan.engineVersion===P14_VERSION&&(plan.positionModel!==P14_FRAME||
     !Array.isArray(plan.originRows)||plan.originRows.length!==origins.length||
     origins.some((v,i)=>v!==plan.originRows[i])))fail('PMC','INVALID_FRAME');
  const byDeck=new Map(),ids=new Set();
  for(const b of plan.placements) {
    if(!boundsOK(b)||b.w>10000||b.l>10000||b.h>10000||b.z<0||
      (b.weight!=null&&(!Number.isFinite(b.weight)||b.weight<=0))||
      !Number.isInteger(b.palletIndex)||b.palletIndex<0||!b.id||ids.has(b.id))throw new RangeError('Long cargo input');
    ids.add(b.id);
    const y=b.y-b.palletIndex*PMC.length;
    if(!Number.isFinite(y)||!same(y,b.localY)||Math.abs(b.x)>10000||Math.abs(y)>10000)throw new Error('Long cargo coordinate mismatch');
    if(!byDeck.has(b.palletIndex))byDeck.set(b.palletIndex,[]);
    byDeck.get(b.palletIndex).push({...b,y});
  }
  const groups=[];
  for(const [index,boxes] of byDeck) {
    const cells=new Map(),supports=new Map(),parts=[];
    const added=policy.additionalSupports?.get(index)??[];
    if(added.length&&policy.allowMultiple!==true)fail(index,'MULTI_SUPPORT_UNVERIFIED');
    for(const {x,y} of [{x:0,y:0},...added]) {
      if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||Math.abs(x)>50||Math.abs(y)>50||supports.has(key(x,y)))
        throw new Error('Support position');
      const id=key(x,y);
      supports.set(id,{id,x:x*PMC.width+PMC.margin,y:y*PMC.length+PMC.margin,w:PMC.usableWidth,l:PMC.usableLength});
    }
    const contacted=new Set();
    capacityCheck(boxes,rows,fail,unknown);
    for(const [i,b] of boxes.entries()) {
      const bounds=placementBounds(b,!!plan.config.mirrored,b.z);
      if(!bounds||!within(b.x,bounds.x)||!within(b.y,bounds.y))fail(b.id,'ORIGIN_CONTOUR');
      if(boxes.slice(0,i).some(a=>intersects(a,b)))fail(b.id,'COLLISION');
      const raw=placementGeometry(b);
      const anchor=plan.config.manualXAnchors?.[b.id];
      if(anchor&&(!['x','y','w','l','h'].every(k=>same(b[k],anchor[k]))||b.rotated!==anchor.rotated))fail(b.id,'MANUAL_ANCHOR');
      const high=plan.config.highEdgeAnchors?.[b.id];
      if(high&&!anchor&&(!bounds||!['y','w','l','h'].every(k=>same(b[k],high[k]))||b.rotated!==high.rotated||
         !same(b.x,plan.config.mirrored?bounds.x.max:bounds.x.min)))fail(b.id,'HIGH_ANCHOR');
      const row=rows.get(b.rowId);
      if(row) {
        const expected=row.weight===''||row.weight==null?null:Number(row.weight);
        if(expected!==(b.weight??null)||b.stackable!==(row.stackable===true))fail(b.id,'MANIFEST_MISMATCH');
        const number=b.id.slice(b.rowId.length+1);
        const faces=orientations({...row,width:Number(row.width),length:Number(row.length),height:Number(row.height),
          orientationMode:row.pieceOrientations?.[number]??row.orientationMode,allowRotation:row.allowRotation===true});
        if(!faces.some(([w,l,h,f])=>same(w,b.w)&&same(l,b.l)&&same(h,b.h)&&f===b.orientationFace))fail(b.id,'FACE_PERMISSION');
      } else unknown.add('MANIFEST');
      for(const pos of raw.positions) {
        if(!cells.has(pos.id))cells.set(pos.id,{...pos,support:supports.has(pos.id),occupiedM3:0,usableNeighbourM3:null});
        cells.get(pos.id).occupiedM3+=clipVolume(b,pos);
      }
      const extent=Math.max(...Object.values(raw.overhang));
      for(const side of directions)if(raw.overhang[side]>EPS) {
        if(policy.sides==null)unknown.add('DIRECTION');
        else if(!policy.sides.includes(side))fail(b.id,'DIRECTION');
        if(policy.maxOverhangCm==null)unknown.add('OVERHANG_LIMIT');
        else if(raw.overhang[side]>policy.maxOverhangCm+EPS)fail(b.id,'OVERHANG_LIMIT');
      }
      let fraction=null,lengthCm=null,marginCm=null;
      if(b.z<=EPS) {
        const c=cover(b,[...supports.values()]);
        for(const span of c.spans)contacted.add(span.id);
        fraction=c.area/(b.w*b.l);
        lengthCm=unionLength(c.spans.map(s=>[s.y0,s.y1]));
        marginCm=signedMargin({x:b.x+b.w/2,y:b.y+b.l/2},supportHull(c.spans));
        if(!c.spans.length)fail(b.id,'NO_SUPPORT');
        if(policy.minSupportFraction==null)unknown.add('SUPPORT_FRACTION');
        else if(fraction+EPS<policy.minSupportFraction)fail(b.id,'SUPPORT_FRACTION');
        if(policy.minSupportLengthCm==null)unknown.add('SUPPORT_LENGTH');
        else if(lengthCm+EPS<policy.minSupportLengthCm)fail(b.id,'SUPPORT_LENGTH');
        if(marginCm!=null&&marginCm<-EPS)fail(b.id,'CG_OUTSIDE');
      }
      parts.push({id:b.id,extent,overhang:raw.overhang,edgeExcess:raw.usableBoundaryExcess,
        supportFraction:fraction,supportLengthCm:lengthCm,estimatedEdgeCm:marginCm});
    }
    for(const id of supports.keys())if(!contacted.has(id))fail(id,'UNUSED_SUPPORT');
    const occupied=[...cells.values()].sort((a,b)=>a.y-b.y||a.x-b.x);
    const reserved=occupied.filter(p=>!p.support);
    const envelopes=policy.neighbourEnvelopes?.get(index);
    if(envelopes!==undefined) {
      if(!(envelopes instanceof Map))throw new RangeError('Neighbour cells');
      for(const [id,region] of envelopes) {
        const cell=cells.get(id);
        if(!cell||cell.support)fail(id,'NOT_A_RESERVATION');
        else Object.assign(cell,neighbourVolume(cell,boxes,region));
      }
    }
    if(reserved.some(p=>p.usableNeighbourM3==null))unknown.add('NEIGHBOUR_VOLUME');
    const known=boxes.reduce((n,b)=>n+(b.weight??0),0);
    const limits={...plan.config.pmcBalance};
    if(policy.tareKg!=null) {
      if(limits.tare!=null&&limits.tare!==''&&!same(limits.tare,policy.tareKg))fail(index,'INCONSISTENT_TARE');
      limits.tare=policy.tareKg;
    }
    if(policy.maxGrossKg!=null)limits.maxGross=Math.min(policy.maxGrossKg,
      limits.maxGross==null||limits.maxGross===''?Infinity:Number(limits.maxGross));
    if(limits.maxGross==null||limits.maxGross==='')unknown.add('GROSS_LIMIT');
    // Multiple supports: only aggregate gross is testable without a split.
    const load=checkMass(boxes,supports.size===1?limits:{
      tare:limits.tare==null||limits.tare===''?null:Number(limits.tare)*supports.size,
      maxGross:limits.maxGross==null||limits.maxGross===''?null:Number(limits.maxGross)*supports.size});
    if(load.grossKg==null)unknown.add('GROSS');
    if(supports.size>1) {unknown.add('LOAD_SPLIT');unknown.add('CG_LIMIT');load.cg=null;}
    for(const issue of load.violations)fail(index,issue);
    for(const issue of load.missing)unknown.add(issue);
    groups.push({index,originRow:origins?.[index],parts,cells:occupied,reserved,supports:supports.size,knownKg:known,load,
      reservedOccupiedM3:reserved.reduce((n,p)=>n+p.occupiedM3,0),
      residualRegionM3:reserved.every(p=>p.usableNeighbourM3!=null)?reserved.reduce((n,p)=>n+p.usableNeighbourM3,0):null,
      maxOverhangCm:Math.max(0,...parts.map(p=>p.extent))});
  }
  for(const anchor of Object.keys({...plan.config.highEdgeAnchors,...plan.config.manualXAnchors}))
    if(!ids.has(anchor))fail(anchor,'MISSING_ANCHOR');
  const physical=groups.reduce((n,g)=>n+g.supports,0),reserved=groups.reduce((n,g)=>n+g.reserved.length,0);
  if(plan.config.maxPallets!=null&&physical>plan.config.maxPallets)fail('PMC','PMC_LIMIT');
  if(policy.additionalSupports)for(const index of policy.additionalSupports.keys())if(!byDeck.has(index))fail(index,'UNKNOWN_SUPPORT_ORIGIN');
  if(policy.neighbourEnvelopes)for(const index of policy.neighbourEnvelopes.keys())
    if(!byDeck.has(index))fail(index,'UNKNOWN_NEIGHBOUR_ORIGIN');
  return {...status,groups,physical,reserved,occupied:groups.reduce((n,g)=>n+g.cells.length,0),
    violations,unknown:[...unknown].sort(),status:violations.length?'HOLD':'REVIEW'};
}

// Map reservations only against an explicit schematic adjacency table. A
// missing mapping or a lock invalidates the whole group; never partly claim it.
export function reserveCells(report,origins,{blocked=[],locked=[]}={}) {
  const unavailable=new Set([...blocked,...locked]),claimed=new Set();
  const reject=reason=>({...status,reason,held:true,claims:[]});
  if(report.status!=='REVIEW'||!report.groups?.length)return reject('REVIEW_REQUIRED');
  const claims=[];
  for(const group of report.groups)for(const pos of group.cells) {
    const label=origins.get(group.index)?.get(pos.id);
    if(typeof label!=='string'||!label)return reject('MISSING_MAPPING');
    if(unavailable.has(label)||claimed.has(label))return reject('OCCUPANCY_CONFLICT');
    claimed.add(label);
    claims.push({label,origin:group.index,support:pos.support});
  }
  return {...status,held:false,claims};
}

export function solveLong(originalRows,currentConfiguration,policy={}) {
  const normalized=normalizePmcInput(originalRows,currentConfiguration);
  const config={mirrored:false,...normalized.config};
  if(config.longCargo!==true)throw Error('Long cargo disabled');
  const rows=normalized.rows.map(r=>({...r,allowRotation:r.allowRotation===true,stackable:r.stackable===true}));
  const fixed=!!(config.manualXAnchors||config.highEdgeAnchors);
  const trials=[{}];
  if(!fixed&&rows.reduce((n,r)=>n+r.quantity,0)<=40) {
    if((config.longCargoAlignment??'auto')==='auto')for(const a of ['center','left','right','front','rear'])trials.push({a});
    for(const strategy of ['heavy_first','long_first','broad_first'])trials.push({strategy});
  }
  // A capacity failure in the legacy stacking pass must not hide a
  // feasible floor placement. Keep the original permissions on the result.
  if(rows.some(r=>r.stackable&&r.maxStackLoadKg!=null))trials.push({floor:true});
  let best;
  for(const trial of trials) {
    const source=runLongCargo(trial.floor?rows.map(r=>({...r,stackable:false})):rows,
      trial.a?{...config,longCargoAlignment:trial.a}:config,trial.strategy);
    if(source.errors.length)continue;
    if(trial.floor)for(const b of source.placements)b.stackable=rows.find(r=>r.id===b.rowId).stackable;
    // Legacy long-mode omissions carry an instance ID but no row ID.
    // Restore it from the exact manifest, including row IDs containing ":".
    const identity=new Map(rows.flatMap(r=>Array.from({length:r.quantity},(_,i)=>[r.id+':'+(i+1),r.id])));
    source.unplaced=source.unplaced.map(p=>({...p,rowId:identity.get(p.id)}));
    const result=withReservedRows(stampPlannerResult({...source,config},originalRows,currentConfiguration),PMC.length);
    const evaluation=evaluateCandidate({originalRows,currentConfiguration,result,action:'research'});
    if(!evaluation.permitted)continue;
    const long=measureLong(result,policy);
    if(long.violations.length)continue;
    const key=[-result.placements.length,long.physical,long.occupied,
      Math.max(0,...long.groups.map(g=>g.maxOverhangCm)),long.groups.reduce((n,g)=>n+g.reservedOccupiedM3,0)];
    if(!best||rank(key,best.key)<0)best={result,evaluation,long,key};
  }
  return best??{error:'Uzun yük için sınırları ve sabit konumları koruyan bir deneme bulunamadı. Mevcut yerleşim korundu.'};
}

// Manual X edits are transactional. Do not re-pack unrelated cargo merely
// to move one unlocked floor piece, or reinterpret a different row as it.
export function moveLong(plan,rows,config,id,x) {
  const reject=()=>({error:'Yan konum doğrulanamadı. Mevcut yerleşim korundu.'});
  if(plan?.engineVersion!==P14_VERSION||!Number.isFinite(x)||
     !evaluateCandidate({originalRows:rows,currentConfiguration:config,result:plan,action:'research'}).permitted||
     measureLong(plan).violations.length)return reject();
  const copy=structuredClone(plan);
  const item=copy.placements.find(b=>b.id===id);
  if(!item||item.z>EPS||item.locked||copy.placements.some(b=>b.supportIds?.includes(id)))return reject();
  const deck=copy.pallets[item.palletIndex];
  const local=deck.items.map(b=>({...b,y:b.localY,item:{row:{weight:b.weight}}}));
  const bounds=lateralBounds({...item,y:item.localY},config.mirrored,
    local.filter(b=>b.id!==id&&b.z<item.h-EPS));
  if(!bounds.valid||!within(x,bounds))return reject();
  const anchor={x,y:item.localY,w:item.w,l:item.l,h:item.h,rotated:item.rotated};
  const next={...config,manualXAnchors:{...config.manualXAnchors,[id]:anchor}};
  const b=placementGeometry({...item,x,y:item.localY,alignment:'manual'});
  Object.assign(item,b,{y:item.localY+item.palletIndex*PMC.length,overhangCm:Math.max(...Object.values(b.overhang)),
    rationale:'Elle yan konum. Boyuna konum ve dönüş korundu.'});
  deck.items=copy.placements.filter(p=>p.palletIndex===deck.index);
  deck.positions=[...new Map(deck.items.flatMap(p=>p.positions).map(p=>[p.id,p])).values()].sort((a,b)=>a.y-b.y||a.x-b.x);
  deck.blockedPositions=deck.positions.filter(p=>!p.support);
  deck.positionCount=deck.positions.length;
  copy.summary.positionCount=copy.pallets.reduce((n,p)=>n+p.positionCount,0);
  deck.balance=measurePmcBalance(local.map(p=>p.id===id?{...p,x}:p),balanceProfile(config.pmcBalance));
  copy.config={...copy.config,manualXAnchors:next.manualXAnchors};
  copy.validationOrigin.configuration=structuredClone(next);
  copy.validationOrigin.resultConfiguration=structuredClone(copy.config);
  const evaluation=evaluateCandidate({originalRows:rows,currentConfiguration:next,result:copy,action:'research'});
  if(!evaluation.permitted||measureLong(copy).violations.length)return reject();
  return {result:copy,config:next,evaluation};
}
