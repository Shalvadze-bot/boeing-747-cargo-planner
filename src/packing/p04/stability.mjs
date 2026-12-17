import { PMC, supportCoverage } from '../../pmc-engine.mjs';
import { contourWidthAtHeight, contourHeight } from '../../pmc-right-contour.mjs';
import { balanceProfile } from '../../pmc-long-balance.mjs';

const EPS = 1e-6;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round = n => Math.round(n * 1e6) / 1e6;

// Dimensionless comparison of upright boxes with a centred mass on a full base.
// No friction, restraints, packaging strength or acceleration is inferred.
export const slenderness = ({ w, l, h }) => h / Math.min(w, l);

export function balanceBasis(config) {
  const profile = balanceProfile(config.pmcBalance);
  const { input } = profile;
  const axes = ['minX','maxX','minY','maxY','maxZ'];
  const hasCgLimit = axes.some(k => input[k] != null);
  const invalid = Object.keys(input).some(k => {
    const raw = config.pmcBalance?.[k];
    return raw != null && String(raw).trim() !== '' && input[k] == null;
  }) || (input.maxGross != null && input.maxGross <= 0)
    || (input.tare != null && input.tare < 0)
    || (input.maxZ != null && input.maxZ < 0)
    || ['X','Y'].some(k => input['min'+k] != null && input['max'+k] != null && input['min'+k] > input['max'+k]);
  const targetAxis = (axis, center) => {
    const lo = input['min'+axis], hi = input['max'+axis];
    return lo != null && hi != null ? (lo+hi)/2 : clamp(center, lo ?? -Infinity, hi ?? Infinity);
  };
  return { ...profile, invalid, hasCgLimit,
    target: { x:targetAxis('X', PMC.width/2), y:targetAxis('Y', PMC.length/2) } };
}

export function moments(boxes, index, basis) {
  if (!boxes.length || boxes.some(b => !Number.isFinite(b.weight) || b.weight <= 0)) return null;
  let kg=0, x=0, y=0, z=0;
  for (const box of boxes) {
    kg += box.weight;
    x += (box.x + box.w/2) * box.weight;
    y += (box.y - index*PMC.length + box.l/2) * box.weight;
    z += (box.z + box.h/2) * box.weight;
  }
  const t = basis.input;
  const tare = basis.hasTare ? t.tare : 0;
  const total = kg + tare;
  const center = { x:(x + tare*(t.tareX ?? 0))/total, y:(y + tare*(t.tareY ?? 0))/total,
    z:(z + tare*(t.tareZ ?? 0))/total };
  if (![center.x,center.y,center.z,total].every(Number.isFinite)) return null;
  return { center, kg, total, scope:basis.hasTare?'WITH_TARE':'CARGO_ONLY',
    offset:Math.hypot(center.x-basis.target.x, center.y-basis.target.y) };
}

// Constrain a common translation for every box in a PMC. Support, contact,
// identity and in-plane orientation therefore remain invariant. The independent
// P03 validator still checks the final positions against the pinned contour.
export function centerLayout(result, basis) {
  const shifts = new Map();
  for (const { index, items } of result.pallets) {
    const m = moments(items, index, basis);
    if (!m) continue;
    let left=-Infinity, right=Infinity, front=-Infinity, rear=Infinity;
    let bothLeft=-Infinity, bothRight=Infinity;
    for (const b of items) {
      const extent = contourWidthAtHeight(b.z+b.h);
      const minX = Math.max(PMC.margin, PMC.width-extent);
      const maxX = Math.min(PMC.width-PMC.margin, extent);
      const localY = b.y-index*PMC.length;
      left = Math.max(left,(result.config.mirrored ? minX : PMC.margin)-b.x);
      right = Math.min(right,(result.config.mirrored ? PMC.width-PMC.margin : maxX)-b.x-b.w);
      bothLeft = Math.max(bothLeft,minX-b.x);
      bothRight = Math.min(bothRight,maxX-b.x-b.w);
      front = Math.max(front,PMC.margin-localY);
      rear = Math.min(rear,PMC.length-PMC.margin-localY-b.l);
    }
    if (left > right+EPS || front > rear+EPS) continue;
    const dx = (basis.target.x-m.center.x)*m.total/m.kg;
    // At equal or better balance preserve access to both SBS contours without
    // granting a new permission to turn the finished pallet.
    const both = bothLeft <= bothRight && Math.abs(clamp(dx,bothLeft,bothRight)-dx) <= Math.abs(dx)+EPS;
    const x = round(both ? clamp(dx,bothLeft,bothRight) : clamp(dx,left,right));
    const y = round(clamp((basis.target.y-m.center.y)*m.total/m.kg,front,rear));
    if (x || y) shifts.set(index,{x,y});
  }
  if (!shifts.size) return null;
  return result.placements.map(b => {
    const d = shifts.get(b.palletIndex);
    return d ? { ...b, x:b.x+d.x, y:b.y+d.y } : b;
  });
}

export function measureLayout(result, basis) {
  const decks=[];
  let peak=0, sum=0, inversions=0, raised=0, weightedZ=0, total=0, worstOffset=0, offset=0;
  let bilateral=0;
  for (const { index,items } of result.pallets) {
    const m=moments(items,index,basis);
    const byId=new Map(items.map(b=>[b.id,b]));
    let fitsBoth=true;
    for (const b of items) {
      const ratio=slenderness(b);
      peak=Math.max(peak,ratio);
      sum+=ratio;
      if (b.z>EPS) {
        const supports=supportCoverage(b,items);
        if (!supports.fullySupported) return null;
        raised+=ratio*b.z;
        if (b.weight != null && supports.supportIds.some(id => {
          const below=byId.get(id);
          return below.weight != null && below.weight < b.weight-EPS;
        })) inversions++;
      }
      if (b.z+b.h > Math.min(contourHeight(b.x,true),contourHeight(b.x+b.w,false))+EPS) fitsBoth=false;
    }
    if (fitsBoth) bilateral++;
    if (m) {
      weightedZ += m.center.z*m.total;
      total+=m.total;
      offset+=m.offset;
      worstOffset=Math.max(worstOffset,m.offset);
    }
    decks.push({ index, fitsBoth, estimate:m });
  }
  const complete = decks.length>0 && decks.every(d=>d.estimate);
  return { placed:result.placements.length, pmcs:decks.length, peak, sum, inversions, raised,
    meanHeight:complete ? weightedZ/total : null, worstOffset:complete ? worstOffset : null,
    meanOffset:complete ? offset/decks.length : null, bilateral, decks, operationalApproved:false };
}

// Move a connected support group as a rigid body. Shared supports join the
// same component. Each slide is constrained by the entire swept stack, not
// merely by the carton on the floor.
function components(items) {
  const parent=new Map(items.map(b=>[b.id,b.id]));
  function root(id) {
    while (parent.get(id)!==id) id=parent.get(id);
    return id;
  }
  for (const box of items) for (const id of box.supportIds) {
    if (parent.has(id)) parent.set(root(box.id),root(id));
  }
  const groups=new Map();
  for (const box of items) {
    const key=root(box.id);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(box);
  }
  return [...groups.values()].map(boxes=>({boxes,kg:boxes.reduce((s,b)=>s+b.weight,0)}))
    .sort((a,b)=>b.kg-a.kg);
}

const intersect=(a,b,axis,size)=>a[axis]+a[size]>b[axis]+EPS && b[axis]+b[size]>a[axis]+EPS;

export function travel(group,others,axis,index,mirrored,keepBoth) {
  const lateral=axis==='x';
  const [size,cross,span]=lateral?['w','y','l']:['l','x','w'];
  let lo=-Infinity,hi=Infinity;
  for (const b of group) {
    if (lateral) {
      const roofLimit=contourWidthAtHeight(b.z+b.h);
      const left=(mirrored || keepBoth) ? Math.max(PMC.margin,PMC.width-roofLimit) : PMC.margin;
      const right=(!mirrored || keepBoth) ? Math.min(PMC.width-PMC.margin,roofLimit) : PMC.width-PMC.margin;
      lo=Math.max(lo,left-b.x);
      hi=Math.min(hi,right-b.x-b.w);
    } else {
      lo=Math.max(lo,index*PMC.length+PMC.margin-b.y);
      hi=Math.min(hi,(index+1)*PMC.length-PMC.margin-b.y-b.l);
    }
    for (const c of others) {
      if (!intersect(b,c,cross,span) || !intersect(b,c,'z','h')) continue;
      if (c[axis]+c[size]<=b[axis]+EPS) lo=Math.max(lo,c[axis]+c[size]-b[axis]);
      else hi=Math.min(hi,c[axis]-b[axis]-b[size]);
    }
  }
  return {lo,hi};
}

export function balanceStacks(result,basis) {
  const moved=new Map();
  for (const {index,items} of result.pallets) {
    const m=moments(items,index,basis);
    if (!m || m.offset<EPS || items.length<2) continue;
    const copies=items.map(b=>({...b}));
    const groups=components(copies);
    if (groups.length===1) continue;
    const both=copies.every(b=>b.z+b.h<=Math.min(contourHeight(b.x,true),contourHeight(b.x+b.w,false))+EPS);
    const delta={x:m.total*(basis.target.x-m.center.x),y:m.total*(basis.target.y-m.center.y)};
    for (const axis of ['x','y','x','y']) {
      for (const {boxes,kg} of groups) {
        if (Math.abs(delta[axis])<EPS*m.total) break;
        const others=copies.filter(b=>!boxes.includes(b));
        const {lo,hi}=travel(boxes,others,axis,index,result.config.mirrored,both);
        if (lo>hi || lo>EPS || hi< -EPS) continue;
        const distance=round(clamp(delta[axis]/kg,lo,hi));
        if (!distance || Math.abs(delta[axis]-distance*kg)>=Math.abs(delta[axis])) continue;
        for (const b of boxes) {
          b[axis]+=distance;
          moved.set(b.id,b);
        }
        delta[axis]-=distance*kg;
      }
    }
  }
  return moved.size ? result.placements.map(b=>moved.get(b.id)??b) : null;
}

// Generate a compact alternative for one deck. Slide whole connected
// support groups first. A translation of the entire load preserves contact.
export function closeStackGaps(items,index,mirrored,basis,towardRear) {
  const boxes=items.map(b=>({...b}));
  const groups=components(boxes);
  if(groups.length<2)return null;
  const both=boxes.every(b=>b.z+b.h<=Math.min(contourHeight(b.x,true),contourHeight(b.x+b.w,false))+EPS);
  for(const [axis,size,reverse] of [['x','w',mirrored],['y','l',towardRear]]){
    const edge=g=>Math.min(...g.boxes.map(b=>reverse?-b[axis]-b[size]:b[axis]));
    groups.sort((a,b)=>edge(a)-edge(b));
    for(const group of groups){
      const others=boxes.filter(b=>!group.boxes.includes(b));
      const {lo,hi}=travel(group.boxes,others,axis,index,mirrored,both);
      if(lo>EPS||hi< -EPS||lo>hi)return null;
      for(const b of group.boxes)b[axis]=round(b[axis]+(reverse?hi:lo));
    }
  }
  // Re-centre each transverse strip independently. Strict overlap joins
  // adjacent stacks; a touching seam lets two rows of different widths slide.
  const strips=[];
  for(const b of [...boxes].sort((a,b)=>a.y-b.y)){
    let strip=strips.at(-1);
    if(!strip||b.y>=strip.end-EPS){
      strip={boxes:[],end:b.y};
      strips.push(strip);
    }
    strip.boxes.push(b);
    strip.end=Math.max(strip.end,b.y+b.l);
  }
  for(const strip of strips){
    const row=strip.boxes;
    const {lo,hi}=travel(row,[],'x',index,mirrored,both);
    const estimate=moments(row,index,basis);
    const dx=estimate?(basis.target.x-estimate.center.x)*estimate.total/estimate.kg:
      PMC.width/2-(Math.min(...row.map(b=>b.x))+Math.max(...row.map(b=>b.x+b.w)))/2;
    for(const b of row)b.x=round(b.x+clamp(dx,lo,hi));
  }
  const packed={pallets:[{index,items:boxes}],placements:boxes,config:{mirrored}};
  const centered=centerLayout(packed,basis)??boxes;
  const before=moments(items,index,basis);
  if(!before)return centered;
  // A fully packed floor may have no freedom to translate. In that case
  // permit a common shift of a top row within its original supports only.
  const parents=new Set(centered.flatMap(b=>b.supportIds));
  const levels=[...new Set(centered.filter(b=>b.z>EPS&&!parents.has(b.id)).map(b=>b.z))];
  for(const axis of ['x','y']){
    const m=moments(centered,index,basis);
    if(m.offset<=before.offset+EPS)break;
    const delta=(basis.target[axis]-m.center[axis])*m.total;
    if(Math.abs(delta)<EPS*m.total)continue;
    for(const z of levels){
      const row=centered.filter(b=>b.z===z&&!parents.has(b.id));
      const kg=row.reduce((n,b)=>n+b.weight,0);
      if(!kg)continue;
      const shift=round(delta/kg);
      const other=centered.filter(b=>!row.includes(b));
      const {lo,hi}=travel(row,other,axis,index,mirrored,both);
      if(shift<lo-EPS||shift>hi+EPS)continue;
      if(!row.every(b=>{
        const c=supportCoverage({...b,[axis]:b[axis]+shift},other);
        return c.fullySupported&&c.supportIds.length===b.supportIds.length&&
          c.supportIds.every(id=>b.supportIds.includes(id));
      }))continue;
      for(const b of row)b[axis]=round(b[axis]+shift);
      break;
    }
  }
  return moments(centered,index,basis).offset<=before.offset+EPS?centered:null;
}
