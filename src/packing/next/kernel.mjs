import {loadPath,commitPath} from './stack-limits.mjs';
import {PMC,supportCoverage} from '../../pmc-engine.mjs';
import {palletSearchLimit} from '../pallet-limit.mjs';
import {rank} from '../p04/search.mjs';
import {slenderness} from '../p04/stability.mjs';
import {boundary,cutSpaces,planes,points,roofRange} from './mep.mjs';
import {faceContact,footprintContact} from './contact.mjs';
import {clusterPieces} from './clusters.mjs';
import {layerKey} from './layer-first.mjs';
import {floorPotential} from './redistribution-quality.mjs';
import {Grid3D,EPS,round,stable,intersects} from './spatial.mjs';

export function workBudget(limit) {
  if(!Number.isInteger(limit)||limit<0||limit>1000000)throw new RangeError('Invalid work budget');
  const counters={work:0,probes:0,candidates:0,collisions:0,exactChecks:0,feasible:0,
    gridQueries:0,gridHits:0,pruned:0,trials:0,rejected:0,duplicate:0,iterations:0,improvements:0};
  return {limit,counters,spend(kind) {
    if(counters.work>=limit)return false;
    counters.work++;
    counters[kind]++;
    return true;
  },get exhausted(){return counters.work>=limit;}};
}

const wideArea=p=>Math.max(...p.faces.map(f=>f.w*f.l));
const foundationPolicy=policy=>policy.startsWith('foundation-');
function orderPieces(pieces,policy,opts) {
  if(opts.shipments?.policies.includes(policy))return opts.shipments.sorted(pieces,policy);
  if(policy==='cluster'&&opts.cluster)return clusterPieces(pieces,f=>{
    const range=roofRange(f.h);
    return !range||range.right-range.left<f.w-EPS?'blocked':f.h<=PMC.lowHeight?'low':'curved';
  },opts.thresholds);
  const key={
    'foundation-v67-ground-balance':p=>[-floorPotential(p),-Number(p.canSupport),-(p.kg??0)],
    'foundation-v67-balance':p=>[-floorPotential(p),-(p.kg??0),-Number(p.canSupport)],
    'foundation-v67-ground':p=>[-floorPotential(p),-Number(p.canSupport),-(p.kg??0),-p.volume],
    'foundation-v67-fill':p=>[-floorPotential(p),-Number(p.canSupport),-(p.kg??0),-p.height],
    'foundation-v67-level':p=>[-floorPotential(p),-p.height,-Number(p.canSupport),-(p.kg??0)],
    'foundation-v67-compact':p=>[-floorPotential(p),-Number(p.canSupport),-p.volume],
    'foundation-wide':p=>[-wideArea(p),-Number(p.canSupport),-(p.kg??0),-p.volume],
    'foundation-support':p=>[-Number(p.canSupport),-wideArea(p),-(p.kg??0)],
    'foundation-heavy':p=>[-(p.kg??-1),-wideArea(p),-Number(p.canSupport)],
    'foundation-low':p=>[-wideArea(p),-Number(p.canSupport),-p.height],
    'count':p=>[p.volume,-p.base],
    'mass':p=>[-Number(p.canSupport),-(p.kg??0),-p.base],
    'low-top':p=>[-p.height,-p.longest,-p.volume],
    'cavity':p=>[-p.longest,-p.base,-p.height],
    'cluster':p=>[-p.base,-p.height,-p.volume],
    'best-fit':p=>[-p.base,-p.longest,-(p.kg??0)],
  }[policy];
  if(!key)throw Error('Repair policy');
  return pieces.map(p=>({p,key:key(p)})).sort((a,b)=>rank(a.key,b.key)||
    stable(a.p.item.instanceId,b.p.item.instanceId)).map(x=>x.p);
}

function deckAt(index,opts) {
  const bounds=boundary(index);
  return {index,boundary:bounds,boxes:[],tops:new Map(),links:new Map(),spaces:[bounds],
    kg:0,mx:0,my:0,grid:opts.grid?new Grid3D(opts.cellCm):null};
}

function ancestry(deck,ids,kg) {
  const all=new Set(ids);
  for(const id of ids) {
    const lower=deck.links.get(id);
    if(!lower||!lower.canSupport)return null;
    for(const parent of lower.ancestors)all.add(parent);
  }
  for(const id of all) {
    const {above,limit}=deck.links.get(id);
    if(limit!=null&&(kg==null||above+kg>limit+EPS))return null;
  }
  return all;
}

function insert(deck,piece,box,ancestors,counters,path) {
  commitPath(deck,path,piece.kg);
  const next=cutSpaces(deck.spaces,box,160);
  if(next.length===160)counters.pruned++;
  deck.spaces=next;
  deck.boxes.push(box);
  deck.grid?.insert(box);
  deck.links.set(box.id,{path,above:0,ancestors,canSupport:piece.canSupport,weight:piece.kg,limit:piece.item.maxStackLoadKg,
    layer:1+Math.max(0,...box.supportIds.map(id=>deck.links.get(id)?.layer??0))});
  if(piece.canSupport) {
    const z=round(box.z+box.h);
    if(!deck.tops.has(z))deck.tops.set(z,{boxes:[]});
    const layer=deck.tops.get(z);
    layer.boxes.push(box);
    layer.rects=null;
  }
  deck.kg+=piece.kg??0;
  deck.mx+=(piece.kg??0)*(box.x+box.w/2-PMC.width/2);
  deck.my+=(piece.kg??0)*(box.y+box.l/2-deck.index*PMC.length-PMC.length/2);
  for(const id of ancestors)deck.links.get(id).above+=piece.kg??0;
}

function evaluatePoint(deck,point,piece,opts,counters) {
  const useIndex=deck.grid&&deck.boxes.length>=opts.gridThreshold;
  const nearby=useIndex?deck.grid.query(point):deck.boxes;
  if(useIndex) {
    counters.gridQueries++;
    counters.gridHits+=nearby.length;
  }
  counters.collisions++;
  if(nearby.some(b=>{counters.exactChecks++;return intersects(point,b);}))return null;
  const raised=point.z>EPS;
  let supportIds=[],ancestors=new Set(),inversion=0;
  if(raised) {
    if(opts.shipments&&!opts.shipments.supports(deck,piece,point))return null;
    const tops=deck.tops.get(round(point.z));
    if(!tops)return null;
    const contact=supportCoverage(point,tops.boxes);
    if(!contact.fullySupported||!contact.supportIds.length)return null;
    supportIds=contact.supportIds;
    ancestors=ancestry(deck,supportIds,piece.kg);
    if(!ancestors)return null;
    inversion=Number(supportIds.some(id=>{
      const lower=deck.links.get(id).weight;
      return lower!=null&&piece.kg!=null&&piece.kg>lower+EPS;
    }));
  }
  const path=opts.stackLimits&&loadPath(deck,point,supportIds,piece.kg,opts.stackLimits);
  if(opts.stackLimits&&!path)return null;
  counters.feasible++;
  const contact=opts.vcs?(opts.stack?faceContact:footprintContact)(point,nearby,deck.boundary).normalized:0;
  const kg=piece.kg??0;
  const mass=deck.kg+kg;
  const offset=opts.redistributionProbe&&mass>0?Math.hypot(deck.mx+kg*(point.x+point.w/2-PMC.width/2),
    deck.my+kg*(point.y+point.l/2-deck.index*PMC.length-PMC.length/2))/mass:0;
  return {point,supportIds,ancestors,inversion,contact,offset,path};
}

function pointKey(option,space,deck,policy,mirrored) {
  const {point:b,inversion,contact,supportIds,offset}=option;
  const dw=space.x1-space.x0-b.w,dl=space.y1-space.y0-b.l;
  const gap=Math.min(dw,dl),voidCm2=(dw+b.w)*(dl+b.l)-b.w*b.l;
  const cx=b.x+b.w/2-PMC.width/2,cy=b.y+b.l/2-deck.index*PMC.length-PMC.length/2;
  const highSide=mirrored?PMC.width-b.x-b.w:b.x;
  const top=b.z+b.h,shape=slenderness(b);
  const layer=1+Math.max(0,...supportIds.map(id=>deck.links.get(id)?.layer??0));
  const common=[inversion,shape];
  const stable=[supportIds.length,Math.abs(cx)+Math.abs(cy),b.y,highSide];
  switch(policy) {
    case 'foundation-v67-ground-balance':return [inversion,b.z,-b.w*b.l,offset,gap,top,-contact,...stable];
    case 'foundation-v67-balance':return [inversion,Number(b.z>EPS),top,layer,offset,b.z,-contact,gap,...stable];
    case 'foundation-v67-ground':return [inversion,b.z,-b.w*b.l,gap,voidCm2,top,-contact,...stable];
    case 'foundation-v67-fill':return [inversion,Number(b.z>EPS),top,layer,b.z,shape,-contact,gap,...stable];
    case 'foundation-v67-level':return [inversion,Number(b.z>EPS),layer,top,b.z,shape,-contact,gap,...stable];
    case 'foundation-v67-compact':return [inversion,Number(b.z>EPS),top,layer,gap,-contact,shape,...stable];
    case 'foundation-wide':
    case 'foundation-support':
    case 'foundation-heavy':return [inversion,b.z,-b.w*b.l,shape,top,-contact,gap,...stable];
    case 'foundation-low':return [inversion,b.z,top,shape,-contact,gap,...stable];
    case 'mass':return [...common,b.z,-contact,gap,...stable];
    case 'cavity':return [inversion,gap,voidCm2,shape,b.z,-contact,...stable];
    case 'count':return [inversion,top,gap,-contact,shape,...stable];
    case 'low-top':return [inversion,top,shape,b.y,highSide,-contact,...stable];
    case 'cluster':return [...common,b.z,-contact,voidCm2,highSide,b.y,...stable];
    default:return [...common,b.z,gap,-contact,voidCm2,highSide,b.y,...stable];
  }
}

function probeDeck(deck,piece,config,policy,opts,budget,lookAhead) {
  let best=null;
  const seen=new Map();
  for(const space of planes(deck,opts.stack))for(const f of piece.faces) {
    if(!budget.spend('probes'))return best;
    for(const point of points(space,f,config.mirrored,lookAhead)) {
      if(!budget.spend('candidates'))return best;
      const key=[point.x,point.y,point.z,point.w,point.l,point.h].join('/');
      if(!seen.has(key))seen.set(key,evaluatePoint(deck,point,piece,opts,budget.counters));
      const option=seen.get(key);
      if(!option)continue;
      const value=opts.layerPass?layerKey(option,space,deck,piece,config.mirrored,opts.layerPass):
        pointKey(option,space,deck,policy,config.mirrored);
      if(!value)continue;
      if(!best||rank(value,best.value)<0)best={...option,value};
    }
  }
  return best;
}

export function placed(option,deck,piece) {
  const {point,supportIds}=option;
  const {item}=piece;
  return {...point,id:item.instanceId,rowId:item.id,name:item.name,color:item.color,weight:piece.kg,
    stackable:item.stackable,palletIndex:deck.index,touchedPallets:[deck.index],overhangCm:0,
    reviewRequired:false,supportIds,supportId:supportIds.length===1?supportIds[0]:null,
    rotated:Math.abs(point.w-item.width)>EPS};
}

// Non-removed boxes are replayed exactly and never reoriented. The work budget
// is shared by fresh starts, obstruction probes and repair. A partial trial
// cannot displace the incumbent if its work lease ends mid-candidate.
export function buildLayout({pieces,fixed=[],cap,policy,byIdMap,config,basis,opts,budget}) {
  if(budget.exhausted)return null;
  const ordered=orderPieces(pieces,policy,opts);
  const decks=[],unplaced=[];
  const limit=Math.min(cap??Infinity,palletSearchLimit(config.maxPallets));
  const getDeck=i=>decks[i]??=deckAt(i,opts);
  const {maxGross,tare}=basis.input;
  for(const box of [...fixed].sort((a,b)=>a.z-b.z||stable(a.id,b.id))) {
    if(box.palletIndex>=limit)return null;
    const deck=getDeck(box.palletIndex),piece=byIdMap.get(box.id);
    const ancestors=piece&&ancestry(deck,box.supportIds,piece.kg);
    if(!ancestors)return null;
    const path=opts.stackLimits&&loadPath(deck,box,box.supportIds,piece.kg,opts.stackLimits);
    if(opts.stackLimits&&!path)return null;
    insert(deck,piece,box,ancestors,budget.counters,path);
  }
  for(const [idx,piece] of ordered.entries()) {
    const lookAhead=opts.stack&&piece.canSupport&&policy==='cluster'?ordered[idx+1]?.height??0:0;
    const end=Math.min(limit,decks.length+1);
    let winner=null;
    for(let i=0;i<end;i++) {
      if(opts.floorTarget!=null&&i!==opts.floorTarget)continue;
      if(!budget.spend('probes'))return null;
      const deck=decks[i]??deckAt(i,opts);
      if(maxGross!=null&&(piece.kg==null||deck.kg+piece.kg+(tare??0)>maxGross+EPS))continue;
      const priority=opts.shipments?opts.shipments.joins(deck,piece,policy):[];
      if(!priority||winner&&!deck.boxes.length&&!priority.length)continue;
      const candidate=probeDeck(deck,piece,config,policy,opts,budget,lookAhead);
      if(budget.exhausted)return null;
      if(!candidate)continue;
      const value=priority.length?[...priority,...candidate.value]:candidate.value;
      if(!winner||rank(value,winner.value)<0)winner={deck,option:candidate,value};
      if(!priority.length&&policy!=='cavity'&&policy!=='mass'&&!foundationPolicy(policy))break;
    }
    if(winner) {
      const {deck,option}=winner;
      decks[deck.index]=deck;
      insert(deck,piece,placed(option,deck,piece),option.ancestors,budget.counters,option.path);
    } else {
      const {instanceId:id,id:rowId,name}=piece.item;
      unplaced.push({id,rowId,name,quantity:1,reason:'İzin verilen yüzey, kontur, destek ve palet sınırları içinde yer bulunamadı.'});
    }
  }
  // Keep deck numbering stable on repair. A hole would misstate physical count.
  for(let i=0;i<decks.length;i++)if(!decks[i]?.boxes.length)return null;
  return {placements:decks.flatMap(d=>d.boxes),allocated:decks.length,unplaced};
}

// P06 repeated-footprint start. For each pair of exact widths, intersect
// permissible translation intervals across both active contour directions.
// No completed pallet is reflected. Alternative candidates are fresh starts.
export function pairedLayout({pieces,config,basis,budget},mode='tall') {
  if(pieces.length<6)return null;
  const byWidth=new Map(),unpacked=new Set(pieces);
  for(const p of pieces)for(const f of p.faces) {
    if(f.w>PMC.usableWidth+EPS||f.l>PMC.usableLength+EPS)continue;
    const range=roofRange(f.h);
    if(!range||range.right-range.left<f.w-EPS)continue;
    if(!byWidth.has(f.w))byWidth.set(f.w,[]);
    byWidth.get(f.w).push({p,f,outer:range.right});
  }
  if(!byWidth.size||byWidth.size>12)return null;
  const widths=[...byWidth.keys()].sort((a,b)=>a-b);
  for(const list of byWidth.values())list.sort((a,b)=>a.f.l-b.f.l||
      b.f.h-a.f.h||(b.p.kg??0)-(a.p.kg??0)||stable(a.p.item.instanceId,b.p.item.instanceId));
  const {maxGross,tare}=basis.input;
  let index=0;
  const placements=[];
  while(unpacked.size&&index<palletSearchLimit(config.maxPallets)) {
    let best;
    for(const first of widths)for(const second of widths) {
      if(first+second>PMC.usableWidth+EPS&&first!==second)continue;
      for(const both of [true,false]) {
        if(!budget.spend('candidates'))return null;
        const used=new Set(),slots=[];
        let offset=0,kg=0,minimum=PMC.margin,maximum=PMC.width-PMC.margin;
        let risk=0,hSum=0,area=0,moment=0;
        for(const w of [first,second]) {
          if(offset+w>PMC.usableWidth+EPS)break;
          const lane=[];
          let y=0;
          for(const {p,f,outer} of byWidth.get(w)) {
            if(!unpacked.has(p)||used.has(p))continue;
            if(!budget.spend('probes'))return null;
            if(y+f.l>PMC.usableLength+EPS)continue;
            const lo=both?Math.max(minimum,PMC.width-outer-offset):minimum;
            const hi=Math.min(maximum,outer-offset-w);
            if(lo>hi+EPS)continue;
            if(maxGross!=null&&(p.kg==null||kg+p.kg+(tare??0)>maxGross+EPS))continue;
            minimum=lo;maximum=hi;
            kg+=p.kg??0;
            moment+=(p.kg??0)*(offset+w/2);
            used.add(p);
            lane.push({p,f,offset});
            y+=f.l;
            risk+=slenderness(f);
            hSum+=f.h;
            area+=w*f.l;
            if(y>=PMC.usableLength-EPS)break;
          }
          if(!lane.length)break;
          let start=(PMC.length-y)/2+index*PMC.length;
          for(const slot of lane) {
            slots.push({...slot,y:start});
            start+=slot.f.l;
          }
          offset+=w;
        }
        if(!used.size)continue;
        const ideal=kg>0?PMC.width/2-moment/kg:(PMC.width-offset)/2;
        const x=Math.min(maximum,Math.max(minimum,ideal));
        const score=[-used.size,-Number(both),risk,...(mode==='tall'?[-hSum,-area]:[Math.abs(ideal-x),-area])];
        if(!best||rank(score,best.score)<0)best={slots,x,score};
      }
    }
    if(!best)break;
    for(const {p,f,offset,y} of best.slots) {
      const x=config.mirrored?PMC.width-best.x-offset-f.w:best.x+offset;
      const point={...f,x,y,z:0};
      placements.push(placed({point,supportIds:[]},{index},p));
      unpacked.delete(p);
    }
    index++;
  }
  return {placements,allocated:index,unplaced:[...unpacked].map(({item})=>({id:item.instanceId,rowId:item.id,
    name:item.name,quantity:1,reason:'Bu şerit düzenine izinli yönlerde başka parça sığmadı.'}))};
}
