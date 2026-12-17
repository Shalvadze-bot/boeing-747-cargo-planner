import {TC_MCZ_RECORDED as recorded,aircraftSlots,SCHEMATIC_AIRCRAFT_RULES as sketch} from '../../profiles/profile-registry.mjs';
import {evaluateAircraftPmc} from '../../p03/aircraft-gateway.mjs';
import {evaluateCandidate,placementHash} from '../../p03/candidate-gateway.mjs';
import {preparePmcTransfer} from '../../pmc-aircraft.mjs';
import {validatePmcCandidate} from '../../pmc-candidate-validation.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {PMC} from '../../pmc-engine.mjs';
import {rank} from '../p04/search.mjs';
import {mechanics} from './mechanics.mjs';
import {EPS,stable} from './spatial.mjs';

// P15. Separate recorded weight data from the v36 geometric simulation and
// the normalized, schematic balance envelope. None is a dispatch authority.
export const positions=Object.freeze(recorded.positions.map((p,i)=>{
  const slot=aircraftSlots.find(s=>s.deck==='main'&&s.label===p.id);
  if(!slot||!Number.isFinite(p.grossLimitKg.value)||p.grossLimitKg.value<=0)throw Error('Position catalog');
  return Object.freeze({id:p.id,slot:Object.freeze({...slot}),bit:1<<i,cap:p.grossLimitKg.value,side:p.side,
    family:p.contourFamily,sbs:p.contourFamily==='SBS'&&slot.group==='paired'});
}));
const index=new Map(positions.map(p=>[p.id,p]));
// Existing lower-deck loads contribute mass and moments only. They are
// never destinations in the main-deck search or fabricated TC-MCZ records.
const fixedLower=new Map(aircraftSlots.filter(s=>s.deck==='lower').map(slot=>[slot.id,{
  id:slot.id,slot,bit:0,cap:slot.max,side:slot.side===null?'CENTER':slot.side===0?'L':'R',
}]));
if(index.size!==22||positions.length!==22)throw Error('TC-MCZ layout mismatch');
const validId=id=>{if(!index.has(id))throw new RangeError('Unknown main deck position');return index.get(id);};
const positive=n=>Number.isFinite(n)&&n>0;
const mass=n=>Number.isFinite(n)&&n>=0;
const pending={operationalApproved:false,operationalStatus:'UNKNOWN',physicalRotationPermission:'UNKNOWN',
  scope:'LOCAL_RESEARCH',aircraftGeometry:'UNKNOWN',profile:recorded.id,revision:recorded.revision};
const hold=reason=>({...pending,status:'HOLD',reason,assignments:[],proposals:[],waiting:[]});

function gross(p,entry,config) {
  const {grossKg=null,tareKg,auxiliaryKg=null,epsKg=null}=entry;
  const raw=config.pmcBalance?.tare;
  const supplied=raw==null||String(raw).trim()===''?null:Number(raw);
  if(supplied!=null&&(!mass(supplied)||typeof raw==='boolean'||tareKg!=null&&Math.abs(tareKg-supplied)>EPS))
    throw Error('Conflicting tare');
  const tare=tareKg??supplied;
  if([tare,auxiliaryKg,epsKg].some(n=>n!=null&&!mass(n))||grossKg!=null&&!positive(grossKg))throw Error('Gross input');
  const lower=p.knownWeight+(tare??0)+(auxiliaryKg??0)+(epsKg??0);
  const complete=!p.unknownWeight&&[tare,auxiliaryKg,epsKg].every(mass);
  if(!mass(lower)||grossKg!=null&&(grossKg<lower-EPS||complete&&Math.abs(grossKg-lower)>EPS))
    throw Error('Gross below known mass or inconsistent');
  const value=grossKg??(complete?lower:null);
  const cap=config.pmcBalance?.maxGross;
  if(cap!=null&&cap!==''&&(!positive(Number(cap))||(value??lower)>Number(cap)+EPS))throw Error('PMC gross limit');
  return {grossKg:value,lowerKg:value??lower,cargoKg:p.unknownWeight?null:p.knownWeight,
    basis:grossKg!=null?'DECLARED_GROSS':complete?'SUM_OF_INPUTS':'LOWER_BOUND_ONLY'};
}

// Keep the original, complete source for final validation. For early pruning,
// all slots of one SBS side share the same pinned contour and transformation.
// Test once per side and pallet, then independently re-evaluate the actual slot.
function target(item,pos,permission) {
  const straight=evaluateAircraftPmc(item,pos.slot);
  if(straight.permitted)return straight;
  if(permission==='allowed')return evaluateAircraftPmc(item,pos.slot,{rotation:180,rotationPermission:permission});
  return straight;
}
export function sideItem(p,source) {
  const subset=source.result.placements.filter(b=>b.palletIndex===p.index);
  const rowIds=new Set(subset.map(b=>b.rowId)),ids=new Set(subset.map(b=>b.id));
  const rows=source.rows.filter(r=>rowIds.has(r.id));
  const held=rows.flatMap(row=>Array.from({length:Number(row.quantity)},(_,i)=>({id:row.id+':'+(i+1),
    rowId:row.id,disposition:'HELD',reason:'Kaynak plandaki diğer PMC.'}))).filter(b=>!ids.has(b.id));
  const result={...source.result,placements:subset,pallets:source.result.pallets.filter(d=>d.index===p.index),
    validationOrigin:{...source.result.validationOrigin,rows},unplaced:held,held:[],
    summary:{requestedCount:held.length+ids.size,placedCount:ids.size,unplacedCount:held.length,palletCount:1}};
  return {pmc:{index:p.index,source:{rows,result,configuration:source.configuration}}};
}

function pathStatus(p,route) {
  if(route==null)return 'UNKNOWN';
  if(!Array.isArray(route)||!route.length)throw Error('Route');
  for(const r of route) {
    if(r.blocked===true)return 'BLOCKED';
    const {clearWidthCm:w,clearLengthCm:l,clearHeightCm:h}=r;
    if(![w,l,h].every(positive))throw Error('Path dimensions');
    if(w<PMC.width-EPS||l<PMC.length-EPS||h<p.height-EPS)return 'BLOCKED';
  }
  return 'STATIC_CLEARANCES_ONLY';
}

function checkOptions(settings) {
  const {locked,reserved,existing,manifest,combined,paths,beam,rotationPermission,envelope}=settings;
  if(!Number.isInteger(beam)||beam<1||beam>128)throw new RangeError('Beam');
  if(![locked,reserved,existing,combined].every(Array.isArray))throw new Error('Position lists');
  if(!(manifest instanceof Map)||!(paths instanceof Map)||!['allowed','prohibited','unknown'].includes(rotationPermission))
    throw Error('Options');
  const used=new Set(),occupied=new Set();
  for(const p of existing) {
    if(!fixedLower.has(p.position))validId(p.position);
    if(!p.id||used.has(p.id)||!positive(p.grossKg))throw Error('Existing assignment');
    if(fixedLower.has(p.position)&&occupied.has(p.position))throw Error('Duplicate lower slot');
    occupied.add(p.position);
    used.add(p.id);
  }
  for(const k of [...locked,...reserved,...paths.keys()])validId(k);
  for(const group of combined) {
    if(!Array.isArray(group.positions)||!group.positions.length||new Set(group.positions).size!==group.positions.length||
       !positive(group.maxKg))throw Error('Group limit');
    group.positions.forEach(validId);
  }
  if(envelope!=null) {
    if(!(envelope.armsM instanceof Map)||!positive(envelope.initialKg)||!Number.isFinite(envelope.initialMomentKgM)||
      !Number.isFinite(envelope.minM)||!Number.isFinite(envelope.maxM)||envelope.minM>envelope.maxM)throw Error('Envelope');
    for(const [k,v] of envelope.armsM)if(!(index.has(k)||fixedLower.has(k))||!Number.isFinite(v))throw Error('Moment arm');
  }
}
function initial(settings) {
  const state={mask:0,count:0,parts:0,rotations:0,unknown:0,kg:0,moment:0,lateral:0,
    grossMissing:false,armMissing:false,realMoment:0,zones:{},totals:settings.combined.map(()=>0),
    choices:[],tie:''};
  return state;
}
function extend(node,pos,p,settings) {
  if(node.mask&pos.bit||p.lowerKg>pos.cap+EPS)return null;
  const w=p.lowerKg,kg=node.kg+w;
  const zone=pos.slot.zone,zoneKg=(node.zones[zone]??0)+w;
  if(kg>sketch.total+EPS||zoneKg>sketch.zone+EPS)return null;
  const totals=node.totals.slice();
  for(const [i,c] of settings.combined.entries())if(c.positions.includes(pos.id)) {
    totals[i]+=w;
    if(totals[i]>c.maxKg+EPS)return null;
  }
  const arm=settings.envelope?.armsM.get(pos.id);
  return {...node,mask:node.mask|pos.bit,kg,totals,zones:{...node.zones,[zone]:zoneKg},
    moment:node.moment+pos.slot.x*w,lateral:node.lateral+(pos.side==='L'?w:pos.side==='R'?-w:0),
    grossMissing:node.grossMissing||p.grossKg==null,armMissing:node.armMissing||arm==null,
    realMoment:node.realMoment+(arm??0)*w};
}
function balance(node,settings) {
  const e=settings.envelope;
  const known=!node.grossMissing||settings.estimate;
  const center=known&&node.kg>0?node.moment/node.kg:null;
  const side=known&&node.kg>0?Math.abs(node.lateral)/node.kg:null;
  const simulated=center==null?'UNKNOWN':center>=sketch.centerMin-EPS&&center<=sketch.centerMax+EPS&&
    side<=sketch.sideMax+EPS?'WITHIN_SCHEMATIC':'OUTSIDE_SCHEMATIC';
  const cgM=e&&!node.grossMissing&&!node.armMissing?(e.initialMomentKgM+node.realMoment)/(e.initialKg+node.kg):null;
  const envelope=cgM==null?'UNKNOWN':cgM<e.minM-EPS||cgM>e.maxM+EPS?'OUTSIDE_INPUT':'WITHIN_INPUT';
  return {center,side,simulated,cgM,envelope,basis:!node.grossMissing?'GROSS_INPUT':known?'KNOWN_MASS_ESTIMATE':'UNKNOWN',
    totalGrossKg:node.grossMissing?null:node.kg,lowerBoundKg:node.kg};
}
function score(node,settings) {
  const b=balance(node,settings);
  const drift=b.center==null?0:Math.abs(.5-b.center)+b.side;
  return [-node.parts,-node.count,node.unknown,Number(b.envelope==='OUTSIDE_INPUT'),Number(b.simulated==='OUTSIDE_SCHEMATIC'),
    drift,node.rotations];
}
function search(queue,base,settings) {
  let beam=[base],visited=0,pruned=0;
  for(const pallet of queue) {
    if(!pallet.options.length)continue;
    const groups=new Map();
    function keep(state) {
      if(!groups.has(state.count))groups.set(state.count,[]);
      groups.get(state.count).push({state,score:score(state,settings)});
    }
    for(const current of beam) {
      keep(current);
      for(const option of pallet.options) {
        visited++;
        const next=extend(current,option.pos,pallet,settings);
        if(!next)continue;
        next.count++;next.parts+=pallet.parts;
        next.rotations+=Number(option.rotation===180);
        next.unknown+=Number(pallet.grossKg==null);
        next.choices=current.choices.concat({pallet,option});
        next.tie=current.tie+'|'+option.pos.id+'='+pallet.index;
        keep(next);
      }
    }
    beam=[];
    for(const group of groups.values()) {
      // Retain different masks. Permuting identical cartons in the same slots
      // must not evict other still-feasible locations from the beam.
      const masks=new Map();
      let selected=0;
      for(const {state} of group.sort((a,b)=>rank(a.score,b.score)||stable(a.state.tie,b.state.tie))) {
        const used=masks.get(state.mask)??0;
        if(used>=2||selected>=settings.beam){pruned++;continue;}
        selected++;
        masks.set(state.mask,used+1);
        beam.push(state);
      }
    }
  }
  const candidates=beam.filter(n=>n.count&&balance(n,settings).envelope!=='OUTSIDE_INPUT');
  const byOrder=(a,b)=>rank(score(a,settings),score(b,settings))||stable(a.tie,b.tie);
  const ranked=candidates.sort(byOrder);
  const best=ranked.find(n=>!n.grossMissing&&balance(n,settings).simulated==='WITHIN_SCHEMATIC'&&
    (!settings.envelope||balance(n,settings).envelope==='WITHIN_INPUT'));
  return {node:best??ranked[0]??base,accepted:!!best,visited,pruned};
}

export function studyAircraft(plan,options={}) {
  const settings={existing:[],locked:[],reserved:[],manifest:new Map(),combined:[],paths:new Map(),
    envelope:null,rotationPermission:'unknown',beam:24,...options};
  checkOptions(settings);
  const origin=plan?.validationOrigin;
  if(!origin||plan.config.longCargo||plan.config.allowOverhang)return hold('STANDARD_SOURCE_REQUIRED');
  const source={rows:origin.rows,configuration:origin.configuration,result:plan};
  const gate=evaluateCandidate({originalRows:source.rows,currentConfiguration:source.configuration,
    result:plan,action:'export',requireComplete:true});
  if(!gate.permitted)return hold(gate.blockingReasons.join(','));
  // Deck items are duplicated in some JSON snapshots. Derive gross from
  // verified cargo and reject a conflicting duplicate independently of C04.
  const placed=new Map(plan.placements.map(b=>[b.id,b]));
  for(const deck of plan.pallets)for(const member of deck.items){
    const sourceBox=placed.get(member.id);
    if(!sourceBox||sourceBox.weight!==member.weight||sourceBox.stackable!==member.stackable||
       sourceBox.palletIndex!==deck.index)return hold('CONFLICTING_LOAD');
  }
  const check=validatePmcCandidate(normalizePmcInput(source.rows,plan.config).rows,plan.config,plan);
  if(!check.valid||mechanics(plan).violations.length)return hold('INVALID_LOAD');
  const pallets=preparePmcTransfer(plan);
  if([...settings.manifest.keys()].some(i=>!pallets.some(p=>p.index===i)))throw Error('Unknown manifest index');
  let base=initial(settings);
  for(const item of settings.existing) {
    base=extend(base,fixedLower.get(item.position)??validId(item.position),{lowerKg:item.grossKg,grossKg:item.grossKg},settings);
    if(!base)return hold('EXISTING_CONFLICT');
  }
  for(const id of settings.reserved)if(base.mask&validId(id).bit)return hold('RESERVED_CONFLICT');
  for(const id of [...settings.locked,...settings.reserved])base.mask|=validId(id).bit;

  const incoming=pallets.map(p=>{
    const entry=settings.manifest.get(p.index)??{};
    const permission=entry.rotationPermission??settings.rotationPermission;
    if(!['allowed','prohibited','unknown'].includes(permission))throw Error('Rotation permission');
    const weights=gross(p,entry,plan.config);
    const geometry=new Map(),options=[],checks=[];
    const item=sideItem(p,source);
    for(const pos of positions) {
      const reasons=[];
      if(base.mask&pos.bit)reasons.push('UNAVAILABLE');
      if(!pos.sbs)reasons.push('CONTOUR_UNKNOWN');
      if(weights.lowerKg>pos.cap+EPS)reasons.push('GROSS_LIMIT');
      const route=pathStatus(p,settings.paths.get(pos.id));
      if(route==='BLOCKED')reasons.push('PATH');
      let rotation=null;
      if(pos.sbs&&!reasons.length) {
        if(!geometry.has(pos.side))geometry.set(pos.side,target(item,pos,permission));
        const checked=geometry.get(pos.side);
        if(!checked.permitted)reasons.push('CONTOUR_OR_ROTATION');
        else {
          rotation=checked.assignment.rotationDegrees;
          options.push({pos,rotation,route});
        }
      }
      checks.push({position:pos.id,reasons,limitKg:pos.cap,rotation});
    }
    return {index:p.index,parts:p.items.length,permission,...weights,checks,options};
  });
  settings.estimate=incoming.every(p=>p.cargoKg!=null||p.grossKg!=null);
  incoming.sort((a,b)=>a.options.length-b.options.length||b.parts-a.parts||b.lowerKg-a.lowerKg||a.index-b.index);
  const {node,accepted,visited,pruned}=search(incoming,base,settings);
  const proposals=[],assigned=new Set();
  let checkedBase=base;
  for(const {pallet,option} of node.choices) {
    const {pos,rotation,route}=option;
    const item={pmc:{index:pallet.index,source}};
    const final=evaluateAircraftPmc(item,pos.slot,{rotation,rotationPermission:pallet.permission});
    const stamp=final.assignment;
    if(!final.permitted||!stamp||stamp.targetPositionId!==pos.id||
       stamp.rotationDegrees!==rotation||stamp.transformedPlacementHash!==placementHash(stamp.placements)||
       assigned.has(pallet.index))return hold('FINAL_TARGET');
    checkedBase=extend(checkedBase,pos,pallet,settings);
    if(!checkedBase)return hold('FINAL_LIMIT');
    assigned.add(pallet.index);
    proposals.push({index:pallet.index,parts:pallet.parts,position:pos.id,rotation,route,limitKg:pos.cap,
      grossKg:pallet.grossKg,lowerKg:pallet.lowerKg,massBasis:pallet.basis,marginMm:stamp.signedMargin,
      geometry:stamp.targetValidationStatus,sourceHash:stamp.sourcePlacementHash,transformedHash:stamp.transformedPlacementHash,
      ...(settings.includeViews?{view:{mirrored:stamp.mirrored,count:1,displayOffset:pallet.index,
        placements:stamp.placements.map(b=>{
          const orig=plan.placements.find(p=>p.id===b.id);
          return {id:b.id,name:orig?.name,color:orig?.color,palletIndex:0,
            x:b.x/10,y:b.y/10,z:b.z/10,w:b.w/10,l:b.l/10,h:b.h/10};
        })}}:{})});
  }
  const b=balance(checkedBase,settings);
  if(accepted&&(b.simulated!=='WITHIN_SCHEMATIC'||b.totalGrossKg==null||
     settings.envelope&&b.envelope!=='WITHIN_INPUT'))return hold('FINAL_BALANCE');
  const unproposed=incoming.filter(p=>!assigned.has(p.index)).map(p=>({index:p.index,reason:p.options.length?
    'BALANCE_OR_OCCUPANCY':'NO_ELIGIBLE_POSITION'}));
  const waiting=accepted?unproposed:unproposed.concat(proposals.map(p=>({index:p.index,reason:'REVIEW_REQUIRED'})));
  return {...pending,status:!accepted?'REVIEW':waiting.length?'PARTIAL_SIMULATION':'SIMULATION',
    assignments:accepted?proposals:[],proposals,waiting,unproposed,balance:b,existing:structuredClone(settings.existing),
    locked:[...settings.locked],reserved:[...settings.reserved],visited,pruned,
    unavailableContours:positions.filter(p=>!p.sbs).map(p=>p.id),
    combined:settings.combined.length&&!checkedBase.grossMissing?'WITHIN_INPUT':'UNKNOWN',
    dynamicPath:'UNKNOWN',actualWeightBalance:'UNKNOWN',
    matrix:incoming.map(p=>({index:p.index,checks:p.checks})).sort((a,b)=>a.index-b.index)};
}
