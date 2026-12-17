// Research-only whole-flight search. No writes to an aircraft, project or history.
import {SCHEMATIC_AIRCRAFT_RULES as sketch} from '../../profiles/profile-registry.mjs';
import {evaluateAircraftPmc} from '../../p03/aircraft-gateway.mjs';
import {evaluateCandidate,placementHash} from '../../p03/candidate-gateway.mjs';
import {validatePmcCandidate} from '../../pmc-candidate-validation.mjs';
import {sideItem} from '../next/aircraft.mjs';
import {mechanics} from '../next/mechanics.mjs';
import {stable,EPS} from '../next/spatial.mjs';
import {rank} from '../p04/search.mjs';
import {verifyShipmentPlan,ManifestError} from './manifest.mjs';
import {empty,add,exceeds,pathClear,fitsLower,weighPallet} from './capacity.mjs';

const reject=reason=>({ok:false,reason});
const direction=slot=>slot.side==='L'?1:slot.side==='R'?-1:0;
const keyOf=x=>x.slot.id;
function afterStop(x,stage){
  if(x.lastStop<stage)return null;
  if(!stage||stage<=x.firstStop)return x.mass;
  // A mixed pallet keeps its own tare and support material until its last stop.
  const left=x.byStop.filter(t=>t.stop>=stage);
  const netKg=left.reduce((s,b)=>s+b.kg,0);
  return {netKg,volumeM3:left.reduce((s,b)=>s+b.m3,0),grossKg:x.mass.grossKg-x.mass.netKg+netKg};
}
function accessible(set,next){
  for(const other of set){
    const a=other.slot.access,b=next.slot.access;
    if(a.door===b.door&&(a.rank-b.rank)*(other.firstStop-next.firstStop)<0)return false;
    if(a.blockedBy.includes(next.slot.id)&&next.lastStop>other.firstStop)return false;
    if(b.blockedBy.includes(other.slot.id)&&other.lastStop>next.firstStop)return false;
  }
  return true;
}
function emptyState(f){
  return {total:empty(),decks:{main:empty(),lower:empty()},zones:new Map(),combined:f.combined.map(empty),
    moment:0,lateral:0,real:0,loads:[],turns:0,tie:''};
}
function extend(state,x,f,stage=0){
  const {slot}=x,m=afterStop(x,stage);
  if(!m)return state;
  if(state.loads.some(other=>keyOf(other)===slot.id)||exceeds(m,slot.limit).length||
    (f.route&& !accessible(state.loads,x)))return null;
  const total=add(state.total,m),k=slot.kind;
  const deck=add(state.decks[k],m);
  const zone=(state.zones.get(slot.slot.zone)??0)+m.grossKg;
  if(exceeds(total,f.limits).length||exceeds(deck,f.decks[k]).length||zone>sketch.zone+EPS)return null;
  const combined=state.combined.slice();
  for(const [i,g] of f.combined.entries())if(g.positions.has(slot.id)){
    combined[i]=add(combined[i],m);
    if(exceeds(combined[i],g.limits).length)return null;
  }
  return {total,decks:{...state.decks,[k]:deck},zones:new Map(state.zones).set(slot.slot.zone,zone),combined,
    moment:state.moment+slot.slot.x*m.grossKg,lateral:state.lateral+direction(slot)*m.grossKg,
    real:state.real+(f.envelope?.armsM[slot.id]??0)*m.grossKg,loads:state.loads.concat(x),
    turns:state.turns+Number(x.rotation===180),tie:state.tie+'|'+slot.id};
}
function balance(s,f){
  const kg=s.total.grossKg;
  if(!kg)return {ok:true,center:null,side:null,drift:0,cgM:null};
  const center=s.moment/kg,side=Math.abs(s.lateral)/kg,e=f.envelope;
  const cgM=e?(e.initialMomentKgM+s.real)/(e.initialKg+kg):null;
  const ok=Number.isFinite(center)&&Number.isFinite(side)&&center>=sketch.centerMin-EPS&&
    center<=sketch.centerMax+EPS&&side<=sketch.sideMax+EPS&&
    (!e||Number.isFinite(cgM)&&cgM>=e.minM-EPS&&cgM<=e.maxM+EPS);
  return {ok,center,side,cgM,drift:Math.abs(.5-center)+side};
}
function journey(loads,f){
  const legs=[];
  for(let stage=0;stage<(f.route?.size??1);stage++){
    let node=emptyState(f);
    for(const x of loads){
      node=extend(node,x,f,stage);
      if(!node)return reject('POSITION_GROUP_OR_SEQUENCE');
    }
    const b=balance(node,f);
    if(!b.ok)return reject(stage?'LATER_LEG_BALANCE':'FLIGHT_BALANCE');
    legs.push({stage,total:node.total,decks:node.decks,balance:b});
  }
  return {ok:true,legs,drift:Math.max(...legs.map(l=>l.balance.drift))};
}

function cargoInfo(deck,totals,manifest,f){
  const mass=weighPallet(totals,f);
  const byStop=deck.items.map(b=>{
    const p=manifest.pieces.get(b.id);
    return {stop:f.route?.get(p.destination)??0,kg:p.weight,m3:p.width*p.height*p.length/1e6};
  });
  return {deck,mass,byStop,index:deck.index,parts:totals.count,
    firstStop:Math.min(...byStop.map(p=>p.stop)),lastStop:Math.max(...byStop.map(p=>p.stop)),
    top:Math.max(...deck.items.map(b=>b.z+b.h))};
}
function permittedAt(cargo,slot,f){
  return slot?.enabled&&f.open.includes(slot)&&!exceeds(cargo.mass,slot.limit).length&&
    (!f.maxPmc||cargo.mass.grossKg<=f.maxPmc+EPS)&&pathClear(slot.path,cargo.top);
}
function targetCheck(item,slot,rotation){
  const check=evaluateAircraftPmc(item,slot.slot,{rotation,rotationPermission:rotation?'allowed':'unknown'});
  const proof=check.assignment;
  return check.permitted&&proof&&proof.targetPositionId===slot.id&&proof.rotationDegrees===rotation&&
    proof.targetValidationStatus==='PASS'&&placementHash(proof.placements)===proof.transformedPlacementHash?proof:null;
}
function choices(p,source,f){
  const out=[],partial=sideItem(p.deck,source),cache=new Map();
  for(const slot of f.open){
    if(!permittedAt(p,slot,f))continue;
    const turns=f.rotation==='prohibited'||slot.rotation==='prohibited'?[0]:[0,180];
    for(const rotation of turns){
      // Equivalent sides share a pruning check only. Replay uses the complete
      // source and actual position, not the first position of a side.
      let fit;
      if(slot.kind==='lower')fit=fitsLower(p.deck,slot.profile,rotation);
      else {
        const key=slot.side+rotation;
        if(!cache.has(key))cache.set(key,!!targetCheck(partial,slot,rotation));
        fit=cache.get(key);
      }
      if(fit){
        out.push({...p,slot,rotation});
        break; // same slot, same mass, zero turns wins an exact tie
      }
    }
  }
  return out;
}

function sourceOf(plan){
  return {rows:plan.validationOrigin.rows,configuration:plan.validationOrigin.configuration,result:plan};
}
function checkedClaim(x,source,flight){
  const {slot,rotation,index,mass,parts}=x;
  if(!permittedAt(x,slot,flight)||![0,180].includes(rotation)||
    rotation===180&&(flight.rotation==='prohibited'||slot.rotation==='prohibited'))return null;
  const target=slot.kind==='main'?targetCheck({pmc:{index,source}},slot,rotation):null;
  if(slot.kind==='main'?!target:!fitsLower(x.deck,slot.profile,rotation))return null;
  return {index,position:slot.id,deck:slot.kind,rotation,parts,...mass,firstStop:x.firstStop,lastStop:x.lastStop,
    limitKg:slot.limit.grossKg,geometry:target?'P03_PASS':'SUPPLIED_LOWER_FIT',
    profile:target?.geometryProfileId??slot.profile.profileId,marginMm:target?.signedMargin??null,
    targetHash:target?.transformedPlacementHash??null,path:slot.path?'STATIC_ONLY':'UNKNOWN'};
}

// Rebuild from piece identities, current limits and coordinates. Never accept
// the search's cached counts, placement status, target hash or weight.
export function replayFlight(manifest,plan,held,claims,f,options={}){
  const rows=manifest.rows.filter(r=>!held.includes(r.awb));
  const shipments=verifyShipmentPlan(manifest,plan,held,{...options,assignments:claims});
  const gate=evaluateCandidate({originalRows:rows,currentConfiguration:manifest.config,
    result:plan,action:'export',requireComplete:true});
  if(!gate.permitted||!validatePmcCandidate(rows,plan.config,plan).valid||
    mechanics(plan,{rows}).violations.length)return reject('SOURCE_VALIDATION');
  const source=sourceOf(plan),loads=[...f.existing],assignments=[];
  // Keep the accumulation order independent of the beam's insertion order.
  for(const claim of [...claims].sort((a,b)=>a.index-b.index)){
    const p=plan.pallets.find(p=>p.index===claim.index),slot=f.slots.get(claim.position);
    const x={...cargoInfo(p,shipments.pallets[claim.index],manifest,f),slot,rotation:claim.rotation};
    const proof=checkedClaim(x,source,f);
    if(!proof||['grossKg','netKg','volumeM3','targetHash','deck','parts','index','rotation'].some(
      k=>Object.hasOwn(claim,k)&&claim[k]!==proof[k]))return reject('TARGET_VALIDATION');
    assignments.push(proof);loads.push(x);
  }
  const checked=journey(loads,f);
  if(!checked.ok)return checked;
  return {...checked,assignments:assignments.sort((a,b)=>a.index-b.index),scope:f.scope,
    occupiedBefore:f.existing.map(x=>x.slot.id),locked:[...f.locked],reserved:[...f.reserved],
    total:checked.legs[0].total,utilization:{net:checked.legs[0].total.netKg/f.limits.netKg,
      volume:checked.legs[0].total.volumeM3/f.limits.volumeM3},operationalApproved:false};
}

export function fitFlight(manifest,plan,shipments,f,options={}){
  const width=options.beam??32;
  if(!Number.isInteger(width)||width<1||width>128)throw new ManifestError('BEAM_RANGE');
  if(plan.pallets.length>f.open.length)return reject('INSUFFICIENT_POSITIONS');
  let base=emptyState(f);
  for(const x of f.existing){
    base=extend(base,x,f);
    if(!base)return reject('EXISTING_CONFLICT');
  }
  const source=sourceOf(plan);
  const queue=plan.pallets.map(deck=>cargoInfo(deck,shipments.pallets[deck.index],manifest,f));
  const total=queue.reduce((s,p)=>add(s,p.mass),base.total);
  if(exceeds(total,f.limits).length)return reject('FLIGHT_CAPACITY');
  for(const p of queue){
    p.choices=choices(p,source,f);
    if(!p.choices.length)return reject('NO_POSITION_FOR_PMC');
  }
  queue.sort((a,b)=>a.choices.length-b.choices.length||a.firstStop-b.firstStop||
    b.mass.grossKg-a.mass.grossKg||a.index-b.index);
  let beam=[base],visited=0,pruned=0;
  const compare=(a,b)=>rank(a.score,b.score)||stable(a.next.tie,b.next.tie);
  for(const p of queue){
    const states=[];
    for(const n of beam)for(const choice of p.choices){
      visited++;
      const next=extend(n,choice,f);
      if(!next)continue;
      const b=balance(next,f);
      states.push({next,score:[Number(!b.ok),b.drift,next.turns]});
    }
    const masks=new Map();beam=[];
    for(const {next} of states.sort(compare)){
      // Keep more than one assignment for each mask. Stops and pallet masses
      // can differ even when the set of occupied positions is identical.
      const key=next.loads.map(keyOf).sort(stable).join(',');
      const uses=masks.get(key)??0;
      if(uses>=3||beam.length===width){pruned++;continue;}
      masks.set(key,uses+1);beam.push(next);
    }
    if(!beam.length)return {...reject('POSITION_GROUP_OR_SEQUENCE'),visited,pruned};
  }
  const ranked=[];
  let reason='FLIGHT_BALANCE';
  for(const node of beam){
    const trip=journey(node.loads,f);
    if(!trip.ok){reason=trip.reason;continue;}
    ranked.push({node,score:[trip.drift,node.turns]});
  }
  ranked.sort((a,b)=>rank(a.score,b.score)||stable(a.node.tie,b.node.tie));
  for(const {node} of ranked){
    const claims=node.loads.filter(x=>!x.existing).map(x=>({index:x.index,position:x.slot.id,rotation:x.rotation,parts:x.parts}));
    const checked=replayFlight(manifest,plan,shipments.held,claims,f,options);
    if(checked.ok)return {...checked,visited,pruned};
    reason=checked.reason;
  }
  return {...reject(reason),visited,pruned};
}
