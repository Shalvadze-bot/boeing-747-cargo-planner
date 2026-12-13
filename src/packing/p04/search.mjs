import { PMC, orientations, supportCoverage, contourHeight } from '../../pmc-engine.mjs';
import { palletSearchLimit } from '../pallet-limit.mjs';
import { slenderness } from './stability.mjs';

const EPS=1e-6;
const area = r => (r.x1-r.x0)*(r.y1-r.y0);
const contains = (a,b) => a.x0<=b.x0+EPS && a.x1>=b.x1-EPS && a.y0<=b.y0+EPS && a.y1>=b.y1-EPS;

// V2 maximal-space subtraction adapted to the current profile in cm. The four
// residual strips may overlap. Remove contained spaces, never sum their areas.
export function subtract(spaces, box) {
  const split=[];
  for (const r of spaces) {
    const left=box.x, right=box.x+box.w, front=box.y, rear=box.y+box.l;
    if (left>=r.x1-EPS || right<=r.x0+EPS || front>=r.y1-EPS || rear<=r.y0+EPS) {
      split.push(r);
      continue;
    }
    if (left>r.x0+EPS) split.push({...r,x1:left});
    if (right<r.x1-EPS) split.push({...r,x0:right});
    if (front>r.y0+EPS) split.push({...r,y1:front});
    if (rear<r.y1-EPS) split.push({...r,y0:rear});
  }
  const kept=[];
  for (const r of split.sort((a,b)=>area(b)-area(a))) {
    if (!kept.some(k=>contains(k,r))) kept.push(r);
  }
  return kept;
}

export function rank(a,b) {
  for (let i=0;i<a.length;i++) {
    if (Math.abs(a[i]-b[i])>EPS) return a[i]-b[i];
  }
  return 0;
}

export function preparePieces(items) {
  return items.map(item=>{
    // Unknown yaw permission must not introduce a new 90-degree rotation.
    const faces=orientations(item).map(([w,l,h,orientationFace])=>({w,l,h,orientationFace}));
    const low=faces[0];
    return {item,faces,kg:item.weight??null,base:low.w*low.l,volume:item.width*item.length*item.height,
      height:low.h,longest:Math.max(low.w,low.l),canSupport:item.stackable && item.maxStackLoadKg!==0};
  });
}

export const policies=[
  {id:'single-space',single:true,order:b=>[-b.base,-b.longest,-b.height]},
  {id:'longitudinal',narrow:true,order:b=>[-b.height,-b.volume]},
  {id:'low-edge',narrow:true,order:b=>[-b.longest,-b.height,-(b.kg??0)]},
  {id:'stable-base',order:b=>[-b.base,-(b.kg??0),-b.height]},
  {id:'mass-first',order:b=>[-(b.kg??0),-b.base,-b.height]},
  {id:'support-first',order:b=>[-Number(b.canSupport),-b.base,-(b.kg??0)]},
  {id:'tight-space',tight:true,order:b=>[-b.height,-b.longest,-b.volume]},
  {id:'thin-first',order:b=>[-b.longest,-b.height,-b.base]},
  {id:'count-first',tight:true,order:b=>[b.volume,-b.base]},
];

function newDeck(index) {
  return {index, boxes:[],kg:0,paths:new Map(),surfaces:new Map(),
    spaces:[{x0:PMC.margin,x1:PMC.width-PMC.margin,
      y0:index*PMC.length+PMC.margin,y1:(index+1)*PMC.length-PMC.margin}]};
}

function fitsRoof(x,w,top,mirrored) {
  return top<=contourHeight(mirrored?x:x+w,mirrored)+EPS;
}

function floorPlacement(deck,piece,policy,mirrored) {
  let best=null;
  for (const space of deck.spaces) for (const face of piece.faces) {
    const {w,l,h}=face;
    const dw=space.x1-space.x0-w, dl=space.y1-space.y0-l;
    if (dw < -EPS || dl < -EPS) continue;
    const x=mirrored ? space.x1-w : space.x0;
    if (!fitsRoof(x,w,h,mirrored)) continue;
    const gap=Math.min(dw,dl);
    const score=policy.narrow ? [slenderness(face),space.y0,w,gap] : policy.tight ?
      [gap,Math.max(dw,dl),slenderness(face),space.y0] :
      [slenderness(face),space.y0,gap,Math.max(dw,dl)];
    if (!best || rank(score,best.score)<0)
      best={...face,x,y:space.y0,z:0,score,supportIds:[],ancestors:new Set()};
  }
  return best;
}

const overlap = (b,c) => b.x<c.x+c.w-EPS && b.x+b.w>c.x+EPS &&
  b.y<c.y+c.l-EPS && b.y+b.l>c.y+EPS && b.z<c.z+c.h-EPS && b.z+b.h>c.z+EPS;

// As in the independent candidate validator, charge the full box once to
// every reachable supporting carton, including shared/branching load paths.
function loadPath(deck,ids,kg) {
  const ancestors=new Set(ids);
  for (const id of ids) for (const parent of deck.paths.get(id).ancestors) ancestors.add(parent);
  for (const id of ancestors) {
    const node=deck.paths.get(id);
    if (node.limit != null && (kg==null || node.kg+kg>node.limit+EPS)) return null;
  }
  return ancestors;
}

function stackPlacement(deck,piece,mirrored,budget) {
  let best=null;
  const front=deck.index*PMC.length+PMC.margin;
  for (const [z,surface] of deck.surfaces) {
    if (z+piece.height>PMC.maxHeight+EPS) continue;
    for (const face of piece.faces) {
      const {w,l,h}=face;
      if (z+h>PMC.maxHeight+EPS) continue;
      for (const base of surface) {
        for (const x of new Set([base.x,base.x+base.w-w])) {
          if (x<PMC.margin-EPS || x+w>PMC.width-PMC.margin+EPS || !fitsRoof(x,w,z+h,mirrored)) continue;
          for (const y of new Set([base.y,base.y+base.l-l])) {
            if (--budget.left<0) return best;
            if (y<front-EPS || y+l>front+PMC.usableLength+EPS) continue;
            const box={...face,x,y,z};
            if (deck.boxes.some(b=>overlap(b,box))) continue;
            const support=supportCoverage(box,surface);
            if (!support.fullySupported) continue;
            const ancestors=loadPath(deck,support.supportIds,piece.kg);
            if (!ancestors) continue;
            const heavyAbove=support.supportIds.some(id=>{
              const below=deck.paths.get(id).weight;
              return below!=null && piece.kg!=null && piece.kg>below+EPS;
            });
            const score=[slenderness(face),Number(heavyAbove),z,support.supportIds.length,y];
            if (!best || rank(score,best.score)<0) best={...box,score,supportIds:support.supportIds,ancestors};
          }
        }
      }
    }
  }
  return best;
}

function add(deck, piece, placement) {
  const {item,kg}=piece;
  const {score,ancestors,supportIds,...geometry}=placement;
  const box={...geometry,id:item.instanceId,rowId:item.id,name:item.name,color:item.color,
    weight:kg,stackable:item.stackable,palletIndex:deck.index,touchedPallets:[deck.index],
    overhangCm:0,reviewRequired:false,supportIds,supportId:supportIds.length===1?supportIds[0]:null,
    rotated:Math.abs(geometry.w-item.width)>EPS};
  if (geometry.z===0) deck.spaces=subtract(deck.spaces,box);
  if (piece.canSupport) {
    const z=Math.round((geometry.z+geometry.h)*1e6)/1e6;
    if (!deck.surfaces.has(z)) deck.surfaces.set(z,[]);
    deck.surfaces.get(z).push(box);
  }
  deck.paths.set(box.id,{ancestors,kg:0,weight:kg,limit:item.maxStackLoadKg});
  for (const id of ancestors) deck.paths.get(id).kg+=kg??0;
  deck.kg+=kg??0;
  deck.boxes.push(box);
}

export function search(pieces,config,policy,basis) {
  const decks=[],unplaced=[],limit=palletSearchLimit(config.maxPallets);
  const budget={left:90000};
  const {maxGross,tare}=basis.input;
  const ordered=pieces.map(piece=>({piece,key:policy.order(piece)})).sort((a,b)=>rank(a.key,b.key));
  for (const {piece} of ordered) {
    let placed=false;
    const end=Math.min(limit,decks.length+1);
    for (let i=0;i<end;i++) {
      const deck=decks[i]??newDeck(i);
      if (maxGross!=null && (piece.kg==null || deck.kg+piece.kg+(tare??0)>maxGross+EPS)) continue;
      let option=floorPlacement(deck,piece,policy,config.mirrored);
      if (!option && !policy.single && budget.left>0)
        option=stackPlacement(deck,piece,config.mirrored,budget);
      if (!option) continue;
      if (!decks[i]) decks.push(deck);
      add(deck,piece,option);
      placed=true;
      break;
    }
    if (!placed) unplaced.push({id:piece.item.instanceId,rowId:piece.item.id,name:piece.item.name,
      quantity:1,reason:'Bu aramada izinli yön, destek, ağırlık ve palet sınırlarına uygun yer bulunamadı.'});
  }
  return {placements:decks.flatMap(d=>d.boxes),unplaced,allocated:decks.length};
}

// Homogeneous lanes are useful for repeated footprints. Two different widths
// can often share a deck by reserving the low side of the contour for shorter
// cargo. Work only on full-height floor candidates, never on a partial layer.
export function laneSearch(pieces, config, basis) {
  if (pieces.length<4) return null;
  const widths=[...new Set(pieces.flatMap(p=>p.faces.map(f=>f.w)))].filter(w=>w<=PMC.usableWidth+EPS);
  if (!widths.length || widths.length>12) return null;
  const options=pieces.flatMap(piece=>piece.faces.map(face=>({piece,face})));
  const lanes=new Map(widths.map(w=>[w,options.filter(o=>o.face.w===w).sort((a,b)=>
    a.face.l-b.face.l || b.face.h-a.face.h || (b.piece.kg??0)-(a.piece.kg??0))]));
  const remaining=new Set(pieces);
  const placements=[];
  const {maxGross,tare}=basis.input;
  const limit=palletSearchLimit(config.maxPallets);
  let allocated=0;
  while (remaining.size && allocated<limit) {
    let winner;
    for (const first of widths) for (const second of widths) {
      const used=new Set();
      const deck=newDeck(allocated);
      let offset=PMC.margin, areaUsed=0, risk=0;
      for (const width of [first,second]) {
        const x=config.mirrored ? PMC.width-offset-width : offset;
        if (offset+width>PMC.width-PMC.margin+EPS) break;
        let length=0;
        for (const {piece,face} of lanes.get(width)) {
          if (!remaining.has(piece) || used.has(piece) || length+face.l>PMC.usableLength+EPS) continue;
          if (!fitsRoof(x,width,face.h,config.mirrored)) continue;
          if (maxGross!=null && (piece.kg==null || deck.kg+piece.kg+(tare??0)>maxGross+EPS)) continue;
          add(deck,piece,{...face,x,y:allocated*PMC.length+PMC.margin+length,z:0,supportIds:[],ancestors:new Set()});
          used.add(piece);
          length+=face.l;
          areaUsed+=face.w*face.l;
          risk+=slenderness(face);
        }
        offset+=width;
      }
      const score=[-used.size,risk,-areaUsed];
      if (used.size && (!winner || rank(score,winner.score)<0)) winner={score,used,deck};
    }
    if (!winner) break;
    for (const p of winner.used) remaining.delete(p);
    placements.push(...winner.deck.boxes);
    allocated++;
  }
  if (remaining.size) return null;
  return {placements,allocated,unplaced:[]};
}
