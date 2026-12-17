import {positions} from '../next/aircraft.mjs';
import {aircraftSlots,SCHEMATIC_AIRCRAFT_RULES as sketch} from '../../profiles/profile-registry.mjs';
import {PMC} from '../../pmc-engine.mjs';
import {EPS} from '../next/spatial.mjs';
import {ManifestError,record} from './manifest.mjs';

const fail=(code)=>{throw new ManifestError(code);};
export const positive=n=>Number.isFinite(n)&&n>0;
const mass=n=>Number.isFinite(n)&&n>=0;
const string=s=>typeof s==='string'&&!!s.trim();
const setOf=(arr,valid,code)=>{
  if(!Array.isArray(arr)||new Set(arr).size!==arr.length||!arr.every(valid))fail(code);
  return new Set(arr);
};
const amounts=['netKg','volumeM3','grossKg'];
export const empty=()=>({netKg:0,volumeM3:0,grossKg:0});
export function add(a,b){
  const sum={netKg:a.netKg+b.netKg,volumeM3:a.volumeM3+b.volumeM3,grossKg:a.grossKg+b.grossKg};
  if(!amounts.every(k=>mass(sum[k])))fail('MASS_OR_VOLUME_REQUIRED');
  return sum;
}
export function exceeds(values,limits){
  return amounts.filter(k=>limits?.[k]!=null&&values[k]>limits[k]+EPS);
}
function checkLimits(limits){
  if(!record(limits)||!amounts.some(k=>limits[k]!=null)||Object.keys(limits).some(k=>!amounts.includes(k))||
    amounts.some(k=>limits[k]!=null&&!positive(limits[k])))fail('INVALID_CAPACITY');
  return {...limits};
}
function validPath(path){
  if(!path||![path.widthCm,path.lengthCm,path.heightCm].every(positive)||
     path.blocked!=null&&typeof path.blocked!=='boolean')fail('INVALID_PATH');
}
export function pathClear(path,top){
  return !path||(!path.blocked&&path.widthCm+EPS>=PMC.width&&path.lengthCm+EPS>=PMC.length&&path.heightCm+EPS>=top);
}

function lowerProfile(p){
  const {profileId,configuration,insetsCm,contourCm,path,limit}=p;
  if(!string(profileId)||!string(configuration)||!insetsCm||!Array.isArray(contourCm)||contourCm.length<2||
    !limit||!positive(limit.grossKg)||!positive(limit.volumeM3)||!path)fail('LOWER_PROFILE_INCOMPLETE');
  const {left,right,front,back}=insetsCm;
  if(![left,right,front,back].every(mass)||left+right>=PMC.width||front+back>=PMC.length)
    fail('LOWER_PROFILE_INCOMPLETE');
  if(contourCm[0]?.[0]!==0||contourCm.at(-1)?.[0]!==PMC.width||
    contourCm.some((p,i)=>!Array.isArray(p)||p.length!==2||!mass(p[0])||!mass(p[1])||
      (i&&p[0]<=contourCm[i-1][0])))fail('LOWER_CONTOUR');
  return {profileId,configuration,insetsCm,contourCm};
}
export function fitsLower(deck,profile,rotation){
  // Piecewise-linear transverse roof supplied in PMC-local centimetres.
  // Its minimum over a box lies at an endpoint or an interior breakpoint.
  const {left,right,front,back}=profile.insetsCm,roof=profile.contourCm;
  const height=x=>{
    const i=Math.max(1,roof.findIndex(p=>p[0]>=x));
    const [x1,h1]=roof[i-1],[x2,h2]=roof[i];
    return h1+(x-x1)*(h2-h1)/(x2-x1);
  };
  for(const b of deck.items){
    const localY=b.y-deck.index*PMC.length;
    const x=rotation?PMC.width-b.x-b.w:b.x,y=rotation?PMC.length-localY-b.l:localY;
    if(x<left-EPS||x+b.w>PMC.width-right+EPS||y<front-EPS||y+b.l>PMC.length-back+EPS)return false;
    const top=b.z+b.h;
    if(top>Math.min(height(x),height(x+b.w))+EPS||
      roof.some(([at,h])=>at>x&&at<x+b.w&&top>h+EPS))return false;
  }
  return true;
}

function equipment(flight,config){
  const configured=config.pmcBalance?.tare;
  const fixed=configured!=null&&String(configured).trim()!==''?Number(configured):null;
  const basis=flight.tareKg??fixed;
  if(fixed!=null&&fixed!==basis)fail('CONFLICTING_TARE');
  const tareKg=basis??(flight.useReferenceTare===true?120:null);
  if(![tareKg,flight.auxiliaryKg,flight.epsKg].every(mass))fail('EQUIPMENT_MASS_REQUIRED');
  const source=basis==null?'FIELD_ESTIMATE':'INPUT';
  const byIndex=new Map();
  for(const p of flight.equipment??[]){
    if(!Number.isInteger(p?.index)||p.index<0||byIndex.has(p.index)||
       ![p.tareKg,p.auxiliaryKg,p.epsKg].every(mass)||fixed!=null&&p.tareKg!==fixed)fail('INVALID_EQUIPMENT');
    byIndex.set(p.index,{tareKg:p.tareKg,epsKg:p.epsKg,auxiliaryKg:p.auxiliaryKg,source:'PER_PALLET'});
  }
  return i=>byIndex.get(i)??{tareKg,auxiliaryKg:flight.auxiliaryKg,epsKg:flight.epsKg,source};
}

// Flight-wide limits are supplied as inputs. A position catalogue is never
// summed into an aircraft capacity. Optional profiles can only constrain it.
export function compileFlight(manifest,settings){
  if(!record(settings))fail('FLIGHT_REQUIRED');
  for(const key of ['positions','equipment','combined','existing']){
    if(settings[key]!=null&&(!Array.isArray(settings[key])||!settings[key].every(record)))
      fail('FLIGHT_INPUT');
  }
  if(settings.decks!=null&&!record(settings.decks)||
    settings.useReferenceTare!=null&&typeof settings.useReferenceTare!=='boolean')fail('FLIGHT_INPUT');
  const f=structuredClone(settings);
  const model=f.model??'A330-243F';
  if(model!=='A330-243F')fail('MODEL_PROFILE_REQUIRED');
  const limits=checkLimits(f.limits);
  if(!positive(limits.netKg)||!positive(limits.volumeM3))fail('FLIGHT_LIMITS_REQUIRED');
  const decks={};
  for(const [id,lim] of Object.entries(f.decks??{})){
    if(!['main','lower'].includes(id))fail('UNKNOWN_DECK');
    decks[id]=checkLimits(lim);
  }
  // Missing flight gross is covered only by the existing schematic ceiling.
  limits.grossKg??=sketch.total;
  const slots=new Map(positions.map(p=>[p.id,{id:p.id,kind:'main',side:p.side,slot:p.slot,enabled:p.sbs,
    limit:{grossKg:p.cap},rotation:'simulate',access:null}]));
  for(const slot of aircraftSlots.filter(s=>s.deck==='lower'))slots.set(slot.id,{id:slot.id,kind:'lower',
    side:'CENTER',slot,enabled:false,limit:{grossKg:slot.max},rotation:'simulate',access:null});
  const known=k=>slots.has(k);
  const specified=new Set(),configurations=new Set();
  const rotation=f.rotation??'simulate';
  if(!['simulate','prohibited'].includes(rotation))fail('ROTATION_RULE');
  for(const p of f.positions??[]){
    const slot=slots.get(p?.id);
    if(!slot||specified.has(p.id))fail('UNKNOWN_OR_DUPLICATE_POSITION');
    specified.add(p.id);
    if(p.path!=null){validPath(p.path);slot.path=p.path;}
    if(p.access!=null){
      if(!string(p.access.door)||!mass(p.access.rank))fail('DOOR_ACCESS');
      const blockers=setOf(p.access.blockedBy??[],k=>known(k)&&k!==p.id,'DOOR_ACCESS');
      slot.access={door:p.access.door,rank:p.access.rank,blockedBy:[...blockers]};
    }
    if(p.rotation!=null){
      if(!['simulate','prohibited'].includes(p.rotation))fail('ROTATION_RULE');
      slot.rotation=p.rotation;
    }
    if(p.limit!=null){
      const limit=checkLimits(p.limit);
      slot.limit={...limit,grossKg:Math.min(slot.limit.grossKg,limit.grossKg??Infinity)};
    }
    if(slot.kind==='lower'&&[p.profileId,p.insetsCm,p.contourCm,p.configuration].some(v=>v!=null)){
      slot.profile=lowerProfile(p);
      configurations.add(slot.profile.configuration);
      slot.enabled=true;
    }
  }
  if(configurations.size>1)fail('MUTUALLY_EXCLUSIVE_LAYOUTS');
  const locked=setOf(f.locked??[],known,'UNKNOWN_LOCK');
  const reserved=setOf(f.reserved??[],known,'UNKNOWN_RESERVATION');
  const available=f.available==null?new Set(slots.keys()):setOf(f.available,known,'UNKNOWN_POSITION');
  const blocked=new Set([...locked,...reserved]),current=new Set(),ids=new Set(),existing=[];
  const route=manifest.order?.size>1?manifest.order:null;
  for(const item of f.existing??[]){
    const slot=slots.get(item?.position);
    if(!slot||!string(item.id)||ids.has(item.id)||current.has(item.position)||
      reserved.has(item.position)||!mass(item.netKg)||!mass(item.volumeM3)||
      !positive(item.grossKg)||item.netKg>item.grossKg||exceeds(item,slot.limit).length)
      fail('EXISTING_CONFLICT');
    if(route&&(!route.has(item.destination)||!slot.access))fail('EXISTING_ROUTE_REQUIRED');
    current.add(slot.id);blocked.add(slot.id);ids.add(item.id);
    existing.push({slot,mass:item,existing:true,firstStop:route?.get(item.destination)??0,
      lastStop:route?.get(item.destination)??0});
  }
  const combined=(f.combined??[]).map(g=>{
    const set=setOf(g.positions,known,'COMBINED_LIMIT');
    if(!set.size)fail('COMBINED_LIMIT');
    return {positions:set,limits:checkLimits(g.limits)};
  });
  let envelope=null;
  if(f.envelope!=null){
    const e=f.envelope;
    if(!positive(e.initialKg)||![e.initialMomentKgM,e.minM,e.maxM].every(Number.isFinite)||
      e.minM>e.maxM||!record(e.armsM)||!Object.entries(e.armsM).every(([k,v])=>known(k)&&Number.isFinite(v)))
      fail('INVALID_ENVELOPE');
    envelope=e;
    if(existing.some(x=>!Number.isFinite(e.armsM[x.slot.id])))fail('EXISTING_ARM_REQUIRED');
  }
  const candidateSlots=[...slots.values()].filter(p=>p.enabled&&!blocked.has(p.id)&&available.has(p.id));
  const missingRoute=candidateSlots.filter(p=>route&&!p.access).map(p=>p.id);
  const missingArms=candidateSlots.filter(p=>envelope&&!Number.isFinite(envelope.armsM[p.id])).map(p=>p.id);
  const missingLower=f.available==null?[]:[...available].filter(k=>
    !blocked.has(k)&&slots.get(k).kind==='lower'&&!slots.get(k).enabled);
  const open=candidateSlots.filter(p=>!missingRoute.includes(p.id)&&!missingArms.includes(p.id));
  const supply=equipment(f,manifest.config);
  const grossCap=manifest.config.pmcBalance?.maxGross;
  const maxPmc=grossCap==null||String(grossCap).trim()===''?null:Number(grossCap);
  if(maxPmc!=null&&!positive(maxPmc))fail('INVALID_PMC_GROSS');
  return {limits,decks,slots,locked,reserved,existing,combined,open,route,envelope,rotation,supply,maxPmc,
    missingRoute,missingArms,missingLower,
    existingMass:existing.reduce((s,a)=>add(s,a.mass),empty()),
    scope:{model,grossBasis:f.limits.grossKg==null?'SCHEMATIC':'INPUT',lower:configurations.size?'SUPPLIED_SIMULATION':'AWAITING_PROFILE',
      lowerConfiguration:[...configurations][0]??null,missingRoute,missingArms,missingLower,
      physicalRotationPermission:'UNKNOWN',dynamicPath:'UNKNOWN',
      aircraftApproval:'UNKNOWN'}};
}

export function weighPallet(p,flight){
  const equipment=flight.supply(p.index);
  if(!positive(p.netKg))fail('PIECE_MASS_REQUIRED');
  const grossKg=p.netKg+equipment.tareKg+equipment.epsKg+equipment.auxiliaryKg;
  if(!positive(grossKg))fail('INVALID_GROSS');
  return {netKg:p.netKg,volumeM3:p.volumeM3,grossKg,equipment};
}

// A *necessary* upper bound for the available positions, never a new
// aircraft limit. It deliberately ignores shape and balancing, so a plan
// below this ceiling must still be fitted and replayed independently.
export function remainingPositionBound(f){
  const zones=new Map();
  for(const slot of f.open){
    if(!pathClear(slot.path,0))continue;
    const key=slot.slot.zone;
    const row=zones.get(key)??{zone:key,occupiedGrossKg:0,positions:0,slotSumKg:0};
    row.slotSumKg+=Math.min(slot.limit.grossKg,f.maxPmc??Infinity);
    row.positions++;
    zones.set(key,row);
  }
  for(const x of f.existing){
    const row=zones.get(x.slot.slot.zone);
    if(row)row.occupiedGrossKg+=x.mass.grossKg;
  }
  const parts=[...zones.values()].map(z=>({...z,remainingKg:Math.min(z.slotSumKg,
    Math.max(0,sketch.zone-z.occupiedGrossKg))}));
  return {grossKg:parts.reduce((n,z)=>n+z.remainingKg,0),zones:parts,scope:'OPEN_POSITIONS_ONLY'};
}
