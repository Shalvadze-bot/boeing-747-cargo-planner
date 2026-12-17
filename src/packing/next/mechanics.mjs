import {PMC} from '../../pmc-engine.mjs';
import {EPS,cover,intersects,boundsOK,stable} from './spatial.mjs';

// P10. Static, axis-aligned research model in cm and kg. A capacity check
// charges every ancestor once. A second, explicitly approximate flow uses the
// fraction of contact area to split each load and conserve total mass. Neither
// calculation supplies real contact reactions, friction, strength or restraint.
const finite=n=>Number.isFinite(n)&&n>=0;
const centroid=b=>({x:b.x+b.w/2,y:b.y+b.l/2,z:b.z+b.h/2});
const turn=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function chain(points) {
  const stack=[];
  for(const p of points) {
    while(stack.length>1&&turn(stack.at(-2),stack.at(-1),p)<=0)stack.pop();
    stack.push(p);
  }
  return stack.slice(0,-1);
}
export function supportHull(spans) {
  const corners=spans.flatMap(s=>[s.x0,s.x1].flatMap(x=>[s.y0,s.y1].map(y=>({x,y}))));
  const points=[...new Map(corners.map(p=>[p.x+':'+p.y,p])).values()].sort((a,b)=>a.x-b.x||a.y-b.y);
  return chain(points).concat(chain([...points].reverse()));
}
export function signedMargin(point,hull) {
  if(!point||hull.length<3)return null;
  return Math.min(...hull.map((a,i)=>{
    const b=hull[(i+1)%hull.length];
    return turn(a,b,point)/Math.hypot(b.x-a.x,b.y-a.y);
  }));
}
const weighted=()=>({kg:0,x:0,y:0,z:0,unknown:false});
function add(m,kg,point) {
  if(kg==null||!point) {m.unknown=true;return;}
  m.kg+=kg;
  for(const a of ['x','y','z'])m[a]+=kg*point[a];
}
function center(m) {
  if(m.unknown||!(m.kg>0))return null;
  const p={x:m.x/m.kg,y:m.y/m.kg,z:m.z/m.kg};
  return Object.values(p).every(Number.isFinite)?p:null;
}
function ownCenter(b,offset) {
  if(offset==null)return centroid(b);
  if(![['x','w'],['y','l'],['z','h']].every(([a,d])=>finite(offset[a])&&offset[a]<=b[d]))
    throw new RangeError('CG offset outside oriented box');
  return {x:b.x+offset.x,y:b.y+offset.y,z:b.z+offset.z};
}

export function mechanics(plan,{rows=plan.validationOrigin?.rows??[],centres=new Map(),maxLayers=null,
    maxFloorKgM2=null,maxContactKgM2=null,requireDeclaredSupport=true}={}) {
  if(maxLayers!=null&&(!Number.isInteger(maxLayers)||maxLayers<=0))throw new RangeError('Layer cap');
  for(const n of [maxFloorKgM2,maxContactKgM2])if(n!=null&&!finite(n))throw new RangeError('Area load');
  const limits=new Map(rows.map(r=>[r.id,r]));
  const violations=[],missing=new Set(['RESTRAINT','DYNAMIC_STABILITY','MATERIAL_PROPERTIES']);
  const fail=(id,code)=>violations.push({id,code});
  const nodes=new Map(),decks=new Map();
  const boxes=[...plan.placements].sort((a,b)=>a.z-b.z||stable(a.id,b.id));
  if(boxes.length>200||boxes.some(b=>!boundsOK(b)||b.z<0||!Number.isInteger(b.palletIndex)||b.palletIndex<0))
    throw new RangeError('Mechanical input');
  for(const b of boxes) {
    if(!b.id||nodes.has(b.id))throw new Error('Duplicate mechanical node');
    const row=limits.get(b.rowId);
    const limit=row?.maxStackLoadKg??b.maxStackLoadKg??null;
    if(limit!=null&&!finite(limit))throw new RangeError('Stack capacity');
    if(b.weight!=null&&(!finite(b.weight)||b.weight===0))throw new RangeError('Mass');
    if(b.weight==null)missing.add('MASS');
    if(!centres.has(b.id))missing.add('TRUE_CG');
    const cg=ownCenter(b,centres.get(b.id));
    const d=b.palletIndex;
    if(!decks.has(d))decks.set(d,{index:d,boxes:[],receivedKg:0,totals:weighted()});
    const deck=decks.get(d);
    add(deck.totals,b.weight,{...cg,y:cg.y-d*PMC.length});
    const floor=b.z<=EPS;
    if(deck.boxes.some(a=>intersects(a,b)))fail(b.id,'COLLISION');
    const bases=floor?[{id:null,x:PMC.margin,y:d*PMC.length+PMC.margin,w:PMC.usableWidth,l:PMC.usableLength}]
      :deck.boxes.filter(a=>a.stackable===true && limits.get(a.rowId)?.stackable!==false &&
        Math.abs(a.z+a.h-b.z)<=EPS);
    const {area,full,spans}=cover(b,bases);
    if(!full)fail(b.id,'SUPPORT_GAP');
    const contacts=floor?[]:spans.map(s=>s.id).sort(stable);
    if(requireDeclaredSupport&&JSON.stringify(contacts)!==JSON.stringify([...(b.supportIds??[])].sort(stable)))
      fail(b.id,'SUPPORT_IDENTITY');
    const ancestors=new Set(contacts);
    let layer=1;
    for(const id of contacts) {
      const parent=nodes.get(id);
      for(const k of parent.ancestors)ancestors.add(k);
      layer=Math.max(layer,parent.layer+1);
    }
    if(maxLayers!=null&&layer>maxLayers)fail(b.id,'LAYER_LIMIT');
    if(layer>1&&maxLayers==null)missing.add('LAYER_LIMIT');
    for(const k of ancestors) {
      const lower=nodes.get(k);
      lower.loaded=true;
      if(b.weight==null)lower.unknownAbove=true;
      else lower.conservativeKg+=b.weight;
    }
    const hull=supportHull(spans);
    const marginCm=signedMargin(cg,hull);
    if(marginCm!=null&&marginCm<-EPS)fail(b.id,'CG_OUTSIDE');
    const flow=weighted();
    add(flow,b.weight,cg);
    nodes.set(b.id,{b,cg,layer,area,hull,spans,ancestors,contacts,limit,marginCm,flow,loaded:false,
      conservativeKg:0,unknownAbove:false,floor,deck});
    deck.boxes.push(b);
  }
  const pieces=[];
  for(const n of [...nodes.values()].reverse()) {
    const {b,area,flow,limit,deck}=n;
    if(n.loaded) {
      if(limit==null)missing.add('BEARING_CAPACITY');
      else if(n.unknownAbove)fail(b.id,'MISSING_LOAD_FOR_LIMIT');
      else if(n.conservativeKg>limit+EPS)fail(b.id,'BEARING_EXCEEDED');
    }
    const resultant=center(flow);
    const edgeCm=signedMargin(resultant,n.hull);
    if(edgeCm!=null&&edgeCm<-EPS)fail(b.id,'RESULTANT_OUTSIDE');
    const loadKgM2=resultant && area>0?flow.kg*10000/area:null;
    const cap=n.floor?maxFloorKgM2:maxContactKgM2;
    if(cap==null)missing.add(n.floor?'FLOOR_LIMIT':'CONTACT_LIMIT');
    else if(loadKgM2==null)fail(b.id,'UNKNOWN_AREA_LOAD');
    else if(loadKgM2>cap+EPS)fail(b.id,'AREA_LOAD');
    if(n.floor)deck.receivedKg+=flow.kg;
    else {
      if(n.spans.length>1)missing.add('REACTION_SPLIT');
      for(const s of n.spans) {
        const parent=nodes.get(s.id);
        const share=(s.x1-s.x0)*(s.y1-s.y0)/area;
        // A single contact transmits its projected resultant. For multiple
        // supports no exact share is assumed; report the approximation.
        const at=n.spans.length===1?resultant:{x:(s.x0+s.x1)/2,y:(s.y0+s.y1)/2,z:b.z};
        add(parent.flow,resultant?flow.kg*share:null,at);
      }
    }
    pieces.push({id:b.id,layer:n.layer,contactIds:n.contacts,areaCm2:area,supportFraction:area/(b.w*b.l),
      ownCg:n.cg,ownMarginCm:n.marginCm,resultant,edgeCm,
      estimatedThroughKg:resultant?flow.kg:null,estimatedKgM2:loadKgM2,
      conservativeAboveKg:n.unknownAbove?null:n.conservativeKg,knownAboveKg:n.conservativeKg,
      limitKg:limit,capacity:n.loaded?limit==null||n.unknownAbove?'UNKNOWN':n.conservativeKg>limit+EPS?'EXCEEDED':'WITHIN_INPUT':'UNLOADED'});
  }
  const pallets=[...decks.values()].map(d=>{
    const cg=center(d.totals);
    if(cg&&Math.abs(d.receivedKg-d.totals.kg)>EPS)fail('PMC-'+d.index,'UNBALANCED_FLOW');
    return {index:d.index,cargoCg:cg,cargoKg:cg?d.totals.kg:null,estimatedBaseKg:cg?d.receivedKg:null};
  });
  return {pieces:pieces.reverse(),pallets,violations,missing:[...missing].sort(),
    model:violations.length?'FAIL':!pieces.length?'EMPTY':'WITHIN_INPUT',
    strength:'UNKNOWN',operationalStatus:'UNKNOWN',operationalApproved:false};
}
