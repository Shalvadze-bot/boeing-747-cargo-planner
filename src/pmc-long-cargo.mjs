import { palletSearchLimit } from './packing/pallet-limit.mjs';
import { longRoofBoundsCm } from './geometry/pmc-geometry.mjs';
import { legacyPalletGlobalY } from './geometry/coordinates.mjs';
import { LEGACY_ZX11, resolveProfile, profileRef } from './profiles/aircraft-profiles.mjs';
import { strategyOrder, strategyOrientations } from './pmc-search-strategies.mjs';
import { balanceProfile, measurePmcBalance } from './pmc-long-balance.mjs';
import { PMC, orientations, ORIENTATION_MODES, supportCoverage } from './pmc-engine.mjs';

const EPS = 1e-6;
const ALIGNMENTS = ['center', 'front', 'rear', 'left', 'right'];
export const TECHNICAL_CHECKS = ['Kapı açıklığı ve kapıdan geçiş','Uçak içinde dönüş ve yerleştirme yolu','Gerçek pozisyon aralıkları ve konturları','Yükün desteği ve sehim/dayanım','Ağırlık merkezi ve devrilme','PMC, pozisyon ve zemin yük limitleri','Bağlama ve operatör onayı'];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const overlap = (start, size, otherStart, otherSize) =>
  start < otherStart + otherSize - EPS && otherStart < start + size - EPS;

/** Bounds for dragging within the base and contour on a single PMC. */
export function lateralBounds(box, mirrored = false, neighbors = [], geometry = LEGACY_ZX11) {
  const { w, h, z = 0 } = box ?? {};
  const bad = reason => ({ valid:false, min:null, max:null, reason });
  if (![w,h,z].every(Number.isFinite) || w <= 0 || h <= 0 || z < 0)
    return bad('Geçerli genişlik, yükseklik ve taban yüksekliği gerekli.');
  const roof = geometry && longRoofBoundsCm(geometry,z+h);
  if (!roof)
    return bad('Yükün üstü şematik kontur yüksekliğini aşıyor.');
  const limit = roof.width;
  let min = Math.max(PMC.margin, mirrored ? PMC.width - limit : 0);
  let max = Math.min(PMC.width - PMC.margin - w, mirrored ? PMC.width - w : limit - w);
  if (max < min - EPS)
    return bad('8,5 cm taban payı ve yük yüksekliğinde kontur içinde yan hareket alanı yok.');

  for (const other of neighbors) {
    if (!overlap(box.y, box.l, other.y, other.l)) continue;
    if (other.x + other.w <= box.x + EPS) min = Math.max(min, other.x + other.w);
    else if (box.x + w <= other.x + EPS) max = Math.min(max, other.x - w);
    else return bad('Bu yük, aynı PMC’deki başka bir parçayla çakışıyor.');
  }
  if (max < min - EPS) return bad('Aynı PMC’deki parçalar arasında hareket alanı yok.');
  return { valid:true, min, max:Math.max(min,max), reason:null };
}

// A smaller dimension stays inside the net deck. An oversized one can extend
// beyond the deck, while continuing to span the net deck in that direction.
function axisRange(size, deckSize) {
  const far = deckSize - PMC.margin - size;
  return { min:Math.min(PMC.margin, far), max:Math.max(PMC.margin, far) };
}

function placementBounds({w,l,h}, mirrored, z, geometry) {
  const roof = longRoofBoundsCm(geometry,z+h);
  if (!roof) return null;
  const x = axisRange(w, PMC.width);
  const y = axisRange(l, PMC.length);
  if (!roof.belowLowest) {
    // Check the contour over the physical plate. Adjacent cells are only
    // reservations, so there is no aircraft profile to apply outside it.
    const limit = roof.width;
    if (mirrored) x.min = Math.max(x.min, PMC.width - limit);
    else x.max = Math.min(x.max, limit - w);
  }
  if (x.max < x.min - EPS) return null;
  x.max = Math.max(x.min, x.max);
  return {x,y};
}

function gridBounds({x,y,w,l}) {
  return {
    x0:Math.floor((x + EPS) / PMC.width), x1:Math.ceil((x + w - EPS) / PMC.width) - 1,
    y0:Math.floor((y + EPS) / PMC.length), y1:Math.ceil((y + l - EPS) / PMC.length) - 1,
  };
}

function positionsFor(box) {
  const {x0,x1,y0,y1}=gridBounds(box);
  const positions = [];
  for (let y=y0; y<=y1; y++) for (let x=x0; x<=x1; x++)
    positions.push({x,y,id:`S(${x},${y})`,support:x===0 && y===0});
  return positions;
}

function placementGeometry(box) {
  const {x,y,w,l}=box;
  const positions=positionsFor(box);
  return {
    ...box, z:box.z ?? 0, positions, physicalPmcCount:1, positionCount:positions.length,
    blockedPositions:positions.filter(p=>!p.support),
    overhang:{left:Math.max(0,-x),right:Math.max(0,x+w-PMC.width),front:Math.max(0,-y),rear:Math.max(0,y+l-PMC.length)},
    usableBoundaryExcess:{left:Math.max(0,PMC.margin-x),right:Math.max(0,x+w-(PMC.width-PMC.margin)),front:Math.max(0,PMC.margin-y),rear:Math.max(0,y+l-(PMC.length-PMC.margin))},
    status:'TECHNICAL_VALIDATION_PENDING', flightApproved:false,
  };
}

function baseCandidates(row, strategy) {
  return strategyOrientations(orientations(row),strategy).flatMap(([w,l,h,orientationFace]) => ALIGNMENTS.map(alignment => ({
    w,l,h,orientationFace,alignment,rotated:w!==row.width,
    x:alignment==='front' ? PMC.margin : alignment==='rear' ? PMC.width-PMC.margin-w : (PMC.width-w)/2,
    y:alignment==='left' ? PMC.margin : alignment==='right' ? PMC.length-PMC.margin-l : (PMC.length-l)/2,
  })));
}

/** Individual candidate outlines on a schematic grid. */
export function longCargoCandidates(row) {
  return baseCandidates(row).map(placementGeometry);
}

function within(value, range) {
  return value >= range.min - EPS && value <= range.max + EPS;
}

function prepareItem(row, number, config, warnings, strategy, geometry) {
  const id = `${row.id}:${number}`;
  const mirrored = !!config.mirrored;
  const requested = config.longCargoAlignment ?? 'auto';
  const face = row.pieceOrientations?.[number] ?? row.orientationMode;
  const held = geometry.kind!=='legacy' && face==null;
  const candidates = held ? [] : baseCandidates({...row, orientationMode:face ?? 'upright',
    allowRotation:geometry.kind==='legacy' ? row.allowRotation : row.allowRotation===true},strategy);
  const match = anchor => candidates.find(candidate =>
    candidate.w===anchor.w && candidate.l===anchor.l && candidate.h===anchor.h && candidate.rotated===anchor.rotated);
  const validY = anchor => Number.isFinite(anchor.y) && within(anchor.y, axisRange(anchor.l, PMC.length));
  const manual = config.manualXAnchors?.[id];
  const high = config.highEdgeAnchors?.[id];
  let choices;

  if (manual) {
    const shape = validY(manual) && Number.isFinite(manual.x) && match(manual);
    const bounds = shape && lateralBounds(manual, mirrored, [], geometry);
    if (bounds?.valid) {
      const x = clamp(manual.x, bounds.min, bounds.max);
      choices = [{ ...shape, x, y:manual.y, alignment:'manual', fixedX:true, fixedY:true }];
      if (Math.abs(x-manual.x)>EPS) warnings.push(id+': yan konum şematik kontur ve 8,5 cm taban sınırına kısıtlandı.');
    } else {
      warnings.push(id+': elle yan konum uygulanmadı; '+(bounds?.reason || 'ölçüler/yön değişti veya konum geçersiz; yeniden yerleştirin.'));
    }
  }
  if (!choices && high) {
    const shape = validY(high) && match(high);
    const bounds = shape && placementBounds(shape, mirrored, 0, geometry);
    if (bounds) {
      choices = [{ ...shape, x:mirrored ? bounds.x.max : bounds.x.min, y:high.y, alignment:'high', fixedY:true }];
    } else {
      warnings.push(id+': ölçüler/yön değişti veya kontura sığmadı; yüksek kenar hizalaması yeniden uygulanmalı.');
    }
  }

  if (!choices) {
    choices = candidates.filter(candidate => requested==='auto' || candidate.alignment===requested).map(candidate => ({
      ...candidate,
      // An oversized width must keep equal transverse overhangs in centered mode.
      fixedX:candidate.alignment==='front' || candidate.alignment==='rear' ||
        (requested==='center' && candidate.w>PMC.usableWidth),
      fixedY:candidate.alignment==='left' || candidate.alignment==='right' || requested==='center' || candidate.l>PMC.usableLength,
    }));
  }
  choices = choices.flatMap(choice => {
    const bounds = placementBounds(choice, mirrored, 0, geometry);
    if (!bounds || (choice.fixedX && !within(choice.x,bounds.x)) || (choice.fixedY && !within(choice.y,bounds.y))) return [];
    return [{choice, bounds}];
  });
  const minArea = Math.min(...choices.map(({choice}) => Math.min(choice.w,PMC.usableWidth)*Math.min(choice.l,PMC.usableLength)));
  return {id,row,candidates,choices,minArea,requested,geometry,held};
}

function originOptions(range, preferred, fixed, blockers, supports, axis, sizeKey, size) {
  if (fixed) return [preferred];
  const options = new Set([clamp(preferred,range.min,range.max), range.min,range.max]);
  const add = coordinate => {
    if (within(coordinate,range)) options.add(clamp(coordinate,range.min,range.max));
  };
  for (const box of blockers) {
    add(box[axis]+box[sizeKey]);
    add(box[axis]-size);
  }
  for (const surface of supports) {
    add(surface[axis]);
    add(surface[axis]+surface[sizeKey]-size);
  }
  return [...options].sort((a,b) => Math.abs(a-preferred)-Math.abs(b-preferred));
}

function findOrigin(choice, bounds, blockers, supports, {bias,compact,z}) {
  const preferredX = choice.fixedX ? choice.x : bias==='high-x' ? bounds.x.max : bias==='low-x' ? bounds.x.min : choice.x;
  const preferredY = !choice.fixedY && compact && blockers.length ? bounds.y.min : choice.y;
  const xs = originOptions(bounds.x,preferredX,choice.fixedX,blockers,supports,'x','w',choice.w);
  const ys = originOptions(bounds.y,preferredY,choice.fixedY,blockers,supports,'y','l',choice.l);
  for (const y of ys) {
    const row = blockers.filter(box => overlap(y,choice.l,box.y,box.l));
    for (const x of xs) {
      if (row.some(box => overlap(x,choice.w,box.x,box.w))) continue;
      const {fixedX,fixedY,...dimensions}=choice;
      const box = {...dimensions,x,y,z};
      const support = z > EPS ? supportCoverage(box,supports) : null;
      if (support && !support.fullySupported) continue;
      const shifted = Math.abs(x-choice.x)>EPS || Math.abs(y-choice.y)>EPS;
      return {...box,
        alignment:shifted && choice.alignment==='center' ? 'group' : choice.alignment,
        supportIds:support?.supportIds ?? [],
        lockX:fixedX || choice.alignment==='high',
        lockY:fixedY,
      };
    }
  }
  return null;
}

function compareScore(a,b) {
  for (let i=0; i<a.length; i++) if (a[i]!==b[i]) return a[i]-b[i];
  return 0;
}

function fitItem(item, pallet, {bias,compact=false,z=0,mirrored=false} = {}) {
  let best = null;
  let bestScore;
  const supports = z > EPS ? pallet.boxes.filter(box => box.stackable && Math.abs(box.z+box.h-z)<=EPS) : [];
  for (const {choice,bounds:floorBounds} of item.choices) {
    if (z > EPS && choice.alignment==='manual') continue;
    const bounds = z > EPS ? placementBounds(choice,mirrored,z,item.geometry) : floorBounds;
    if (!bounds || (choice.fixedX && !within(choice.x,bounds.x))) continue;
    const blockers = pallet.boxes.filter(box => overlap(z,choice.h,box.z,box.h));
    const canPreferEdge = !choice.fixedX && choice.w<=PMC.usableWidth && choice.alignment!=='high';
    const xBias = compact || canPreferEdge ? bias : undefined;
    const box = findOrigin(choice,bounds,blockers,supports,{bias:xBias,compact,z});
    if (!box) continue;
    const positions = positionsFor(box);
    const added = positions.reduce((n,position) => n + Number(!pallet.reserved.has(position.id)),0);
    const score = [
      added,positions.length,Number(choice.rotated),
      xBias==='high-x' ? -box.x : xBias==='low-x' ? box.x : 0,
      ALIGNMENTS.indexOf(choice.alignment),
    ];
    if (!best || compareScore(score,bestScore)<0) {
      best={item,...box,id:item.id,stackable:item.row.stackable === true};
      bestScore=score;
    }
  }
  return best;
}

function addToPallet(pallet, box) {
  pallet.boxes.push(box);
  pallet.weight += box.item.row.weight ?? 0;
  if (box.z <= EPS) pallet.minArea += box.item.minArea;
  for (const position of positionsFor(box)) pallet.reserved.set(position.id,position);
}

const emptyPallet = () => ({boxes:[], minArea:0, reserved:new Map(), weight:0});
const bySize = (a,b) =>
  Number(b.choices[0]?.choice.fixedX && b.choices[0]?.choice.fixedY) - Number(a.choices[0]?.choice.fixedX && a.choices[0]?.choice.fixedY) ||
  b.row.height - a.row.height || b.minArea - a.minArea;

function rearrangePallet(pallet, item, mirrored) {
  if (pallet.boxes.some(box => box.z>EPS)) return null;
  const items = [...pallet.boxes.map(box => box.item), item].sort(bySize);
  const biases = mirrored ? ['high-x','low-x'] : ['low-x','high-x'];
  for (const bias of biases) {
    const rearranged = emptyPallet();
    for (const queued of items) {
      const box = fitItem(queued, rearranged, {bias,compact:true});
      if (!box) break;
      addToPallet(rearranged, box);
    }
    if (rearranged.boxes.length===items.length) return rearranged;
  }
  return null;
}

function fitAboveFloor(item, pallet, mirrored, bias) {
  const levels = [...new Set(pallet.boxes.filter(box => box.stackable).map(box => box.z+box.h))].sort((a,b)=>a-b);
  for (const z of levels) {
    const box = fitItem(item,pallet,{z,mirrored,bias});
    if (box) return box;
  }
  return null;
}

function groupItems(items, maxPallets, mirrored, bias, {maxPayload=Infinity, pieceCap=Infinity} = {}) {
  const pallets = [];
  const unplaced = [];
  const deckArea = PMC.usableWidth*PMC.usableLength;
  for (const item of items) {
    if (!item.choices.length) {
      unplaced.push({id:item.id,name:item.row.name,reason:item.held?'Yön izni bilinmiyor.':'İzin verilen yön ve hizalamada parça PMC konturuna veya taban sınırına sığmadı.', ...(item.held?{disposition:'HELD'}:{})});
      continue;
    }
    if ((item.row.weight ?? 0)>maxPayload+EPS) {
      unplaced.push({id:item.id,name:item.row.name,reason:'Parça ve boş PMC, girilen brüt ağırlık sınırını aşıyor.'});
      continue;
    }
    const acceptsItem=pallet => pallet.boxes.length<pieceCap && pallet.weight+(item.row.weight??0)<=maxPayload+EPS;
    const possible = pallets.filter(pallet => acceptsItem(pallet) && pallet.minArea+item.minArea<=deckArea+EPS);
    const shared = possible.find(pallet => {
      const box = fitItem(item,pallet,{bias});
      if (!box) return false;
      addToPallet(pallet,box);
      return true;
    });
    if (shared) continue;

    let rearranged = false;
    for (const pallet of possible) {
      const combined = rearrangePallet(pallet,item,mirrored);
      if (!combined) continue;
      pallets[pallets.indexOf(pallet)]=combined;
      rearranged = true;
      break;
    }
    if (rearranged) continue;

    const stacked = pallets.find(pallet => {
      if (!acceptsItem(pallet)) return false;
      const box = fitAboveFloor(item,pallet,mirrored,bias);
      if (!box) return false;
      addToPallet(pallet,box);
      return true;
    });
    if (stacked) continue;

    if (pallets.length<maxPallets) {
      const pallet = emptyPallet();
      const box = fitItem(item,pallet,{bias});
      if (box) {
        addToPallet(pallet,box);
        pallets.push(pallet);
        continue;
      }
    }
    unplaced.push({id:item.id,name:item.row.name,reason:'Mevcut PMC’lerde uygun taban alanı veya tam destekli bir üst yüzey bulunamadı; fiziksel PMC sınırına ulaşıldı.'});
  }
  return {pallets,unplaced};
}

const AXIS_SIZE = {x:'w',y:'l'};

function footprintCenter(boxes, axis) {
  const size = AXIS_SIZE[axis];
  return (Math.min(...boxes.map(box => box[axis])) + Math.max(...boxes.map(box => box[axis]+box[size])))/2;
}

function scoreGeometry(boxes) {
  const levels = [...new Set(boxes.map(box=>box.z))];
  return levels.reduce((total,z)=>{
    const layer=boxes.filter(box=>box.z===z);
    const support=z>EPS ? boxes.filter(box=>box.stackable && Math.abs(box.z+box.h-z)<=EPS) : [];
    const targetX=support.length ? footprintCenter(support,'x') : PMC.width/2;
    const targetY=support.length ? footprintCenter(support,'y') : PMC.length/2;
    const scoreY=layer.every(box=>box.l<=PMC.usableLength) ? Math.abs(footprintCenter(layer,'y')-targetY) : 0;
    return total+Math.abs(footprintCenter(layer,'x')-targetX)+scoreY;
  },0);
}

function refreshSupport(boxes) {
  for (const [i,a] of boxes.entries()) {
    if (boxes.slice(i+1).some(b => overlap(a.x,a.w,b.x,b.w)
      && overlap(a.y,a.l,b.y,b.l) && overlap(a.z,a.h,b.z,b.h))) return null;
    if (a.z<=EPS) continue;
    const support=supportCoverage(a,boxes);
    if (!support.fullySupported) return null;
    a.supportIds=support.supportIds;
  }
  return boxes;
}

function translateGroup(boxes, ids, axis, desired, mirrored, {rigid=false,weightDriven=false} = {}) {
  if (Math.abs(desired)<=EPS) return boxes;
  const moving=boxes.filter(box=>ids.has(box.id));
  if (!moving.length) return boxes;
  const preserveAxis = axis==='x' ? moving.some(box=>box.lockX) : moving.some(box=>
    (box.item.requested!=='auto' && box.lockY) || box.alignment==='manual' || box.alignment==='high'
    || (!weightDriven && box.l>PMC.usableLength));
  if (preserveAxis) return boxes;
  const size = AXIS_SIZE[axis];
  let min=-Infinity, max=Infinity;
  for (const box of moving) {
    const bounds=placementBounds(box,mirrored,box.z,box.item.geometry);
    if (!bounds) return boxes;
    const range=bounds[axis];
    min=Math.max(min,range.min-box[axis]);
    max=Math.min(max,range.max-box[axis]);
  }
  if (max<min-EPS) return boxes;
  const apply = delta => boxes.map(box => ids.has(box.id) ? {...box,[axis]:box[axis]+delta} : {...box});
  const ideal = clamp(desired,min,max);
  if (rigid) return Math.abs(ideal)>EPS ? apply(ideal) : boxes;

  // Contact/collision feasibility can change when two footprint edges meet.
  const shifts=new Set([ideal,min,max,0]);
  const stayed=boxes.filter(box=>!ids.has(box.id));
  for (const box of moving) for (const other of stayed) {
    const otherAxis=axis==='x'?'y':'x';
    if (!overlap(box[otherAxis],box[AXIS_SIZE[otherAxis]],other[otherAxis],other[AXIS_SIZE[otherAxis]])) continue;
    for (const edge of [other[axis],other[axis]+other[size]]) {
      for (const own of [box[axis],box[axis]+box[size]]) {
        const delta=edge-own;
        if (delta>=min-EPS && delta<=max+EPS) shifts.add(clamp(delta,min,max));
      }
    }
  }
  for (const delta of [...shifts].sort((a,b)=>Math.abs(a-desired)-Math.abs(b-desired)).slice(0,32)) {
    if (Math.abs(delta)<=EPS) return boxes;
    const shifted=refreshSupport(apply(delta));
    if (shifted) return shifted;
  }
  return boxes;
}

function placeLayerGroups(pallet, mirrored, profile, weightDriven) {
  let boxes=pallet.boxes;
  const all=new Set(boxes.map(box=>box.id));
  const hasAnchors=boxes.some(box=>box.alignment==='high' || box.alignment==='manual');
  if (!hasAnchors) {
    for (const axis of ['x','y']) {
      const floor=boxes.filter(box=>box.z<=EPS);
      const balance=weightDriven ? measurePmcBalance(boxes,profile) : null;
      const desired=balance?.distance!==undefined
        ? (profile.target[axis]-balance.cg[axis])*balance.gross/(balance.gross-profile.input.tare)
        : (axis==='x'?PMC.width:PMC.length)/2-footprintCenter(floor,axis);
      boxes=translateGroup(boxes,all,axis,desired,mirrored,{rigid:true,weightDriven});
    }
    const levels=[...new Set(boxes.filter(box=>box.z>EPS).map(box=>box.z))].sort((a,b)=>a-b);
    for (const z of levels) for (const axis of ['x','y']) {
      const layer=boxes.filter(box=>box.z===z);
      const support=boxes.filter(box=>box.stackable && Math.abs(box.z+box.h-z)<=EPS);
      const balance=weightDriven ? measurePmcBalance(boxes,profile) : null;
      const desired=balance?.distance!==undefined
        ? (profile.target[axis]-balance.cg[axis])*balance.gross/layer.reduce((total,box)=>total+box.item.row.weight,0)
        : footprintCenter(support,axis)-footprintCenter(layer,axis);
      boxes=translateGroup(boxes,new Set(layer.map(box=>box.id)),axis,desired,mirrored,{weightDriven});
    }
  }
  const recentered=emptyPallet();
  for (const box of boxes) {
    const before=pallet.boxes.find(candidate=>candidate.id===box.id);
    const xShifted=Math.abs(box.x-before.x)>EPS;
    const yShifted=Math.abs(box.y-before.y)>EPS;
    const adjusted=(box.alignment==='center' && (xShifted || yShifted))
      || (yShifted && ['left','right'].includes(box.alignment));
    addToPallet(recentered,adjusted ? {...box,alignment:'group'} : box);
  }
  recentered.balance=measurePmcBalance(boxes,profile);
  return recentered;
}

function compareLayouts(items,max,mirrored,profile) {
  const anchored=items.some(item=>item.choices.some(({choice})=>choice.alignment==='high' || choice.alignment==='manual'));
  const biases=anchored ? [undefined] : [undefined,...(mirrored?['high-x','low-x']:['low-x','high-x'])];
  const completeWeights=items.length>0 && items.every(item=>Number.isFinite(item.row.weight) && item.row.weight>0);
  const canUseLimits=profile.hasTare && profile.hasLimits && completeWeights;
  // Partial weights stay visible where calculable, but the whole request uses
  // the geometry score until all of its weights and the pallet limits exist.
  const estimateProfile=completeWeights ? profile : {...profile,hasLimits:false};
  const maxPayload=canUseLimits && profile.input.maxGross!==null ? profile.input.maxGross-profile.input.tare : Infinity;
  let best, bestScore;
  let rejectedForBalance=false;
  const evaluate=layout=>{
    for (const weightDriven of canUseLimits?[true,false]:[false]) {
      const pallets=layout.pallets.map(pallet=>placeLayerGroups(pallet,mirrored,estimateProfile,weightDriven));
      const valid=pallets.filter(pallet=>pallet.balance.status!=='outside');
      const excluded=pallets.filter(pallet=>pallet.balance.status==='outside').flatMap(pallet=>pallet.boxes.map(box=>({
        id:box.id,name:box.item.row.name,reason:'Dolu PMC, girilen tahmini ağırlık merkezi veya brüt ağırlık sınırını aştı.',
      })));
      rejectedForBalance ||= excluded.length>0;
      const unplaced=[...layout.unplaced,...excluded];
      const distance=canUseLimits ? valid.reduce((total,pallet)=>total+pallet.balance.distance,0) : 0;
      const geometry=valid.reduce((total,pallet)=>total+scoreGeometry(pallet.boxes),0);
      const positions=valid.reduce((total,pallet)=>total+pallet.reserved.size-1,0);
      const score=[unplaced.length,valid.length,distance,geometry,positions];
      if (!best || compareScore(score,bestScore)<0) {
        best={pallets:valid,unplaced};
        bestScore=score;
      }
    }
  };
  for (const bias of biases) evaluate(groupItems(items,max,mirrored,bias,{maxPayload}));
  if (canUseLimits && !anchored && rejectedForBalance && best.unplaced.length) {
    // Try smaller groups if the combined center cannot meet the entered limits.
    const byWeight=[...items].sort((a,b)=>b.row.weight-a.row.weight);
    for (const pieceCap of [Math.max(2,Math.ceil(items.length/2)), 2, 1]) {
      evaluate(groupItems(byWeight,max,mirrored,undefined,{maxPayload,pieceCap}));
    }
  }
  return best;
}

function describePlacement(box, requested) {
  if (box.alignment==='manual') return 'Elle yan konum; boyuna konum ve dönüş korundu.';
  if (box.alignment==='high') return 'Yüksek kontur tarafına doğru yerleştirildi; boyuna konum ve dönüş korundu.';
  if (requested==='auto') return 'Otomatik hesap katları birlikte değerlendirdi.';
  return 'Seçilen hizalamaya göre şematik yerleşim yapıldı.';
}

export function runLongCargo(rows,config={},strategy) {
  const result={config:{...config,longCargo:true},positionModel:'INDEPENDENT_SCENARIOS_EQUAL_PITCH_NOT_AIRCRAFT_ALLOCATION',errors:[],warnings:['YALNIZCA TEST / GEOMETRİK ÖNİZLEME — uçuş veya yükleme onayı değildir.',...TECHNICAL_CHECKS.map(s=>s+': teknik bilgi / doğrulama bekliyor.')],placements:[],pallets:[],unplaced:[],summary:{requestedCount:0,placedCount:0,palletCount:0,physicalPmcCount:0,positionCount:0,knownWeightKg:0,unknownWeightCount:0}};
  const geometry = resolveProfile(config.geometryProfile);
  if (config.geometryProfile !== undefined) result.geometryProfile = geometry ? profileRef(geometry) : config.geometryProfile;
  if (!geometry) { result.errors.push('Geometri profili veya revizyonu bilinmiyor.'); return result; }
  if(!Array.isArray(rows)||rows.length>100){result.errors.push('En fazla 100 yük satırı.');return result;}
  const count=rows.reduce((s,r)=>s+r.quantity,0);
  if(!Number.isInteger(count)||count>200||rows.some(r=>!Number.isInteger(r.quantity)||r.quantity<1||['width','length','height'].some(k=>!Number.isFinite(r[k])||r[k]<=0||r[k]>10000)||(r.weight!=null&&(!Number.isFinite(r.weight)||r.weight<=0)))){result.errors.push('Geçerli pozitif ölçüler (en fazla 10.000 cm), adet (toplam en fazla 200) ve varsa ağırlık girin.');return result;}
  if(rows.some(r=>(r.orientationMode!=null&&!ORIENTATION_MODES.includes(r.orientationMode)) || (r.pieceOrientations!=null&&(typeof r.pieceOrientations!=='object'||Array.isArray(r.pieceOrientations)||Object.values(r.pieceOrientations).some(v=>!ORIENTATION_MODES.includes(v)))))){result.errors.push('Yön izni geçersiz.');return result;}
  if(new Set(rows.map(r=>r.id)).size!==rows.length){result.errors.push('Yük kimlikleri benzersiz olmalı.');return result;}
  const max=palletSearchLimit(config.maxPallets == null ? null : Number(config.maxPallets));
  if(!Number.isFinite(max)){result.errors.push('Fiziksel PMC sınırı 1–30 olmalı.');return result;}
  if(!['auto',...ALIGNMENTS].includes(config.longCargoAlignment??'auto')){result.errors.push('Yerleşim seçimi geçersiz.');return result;}

  const items=rows.flatMap(row=>Array.from({length:row.quantity},(_,i)=>prepareItem(row,i+1,config,result.warnings,strategy,geometry)));
  const alternate=strategyOrder(strategy,item=>item.row);
  const grouped=compareLayouts(alternate?[...items].sort(alternate):items,max,!!config.mirrored,balanceProfile(config.pmcBalance));
  const placed=new Map();
  result.pallets=grouped.pallets.map((pallet,index)=>{
    const parts=pallet.boxes.map(({item,lockX,lockY,...placement})=>{
      const box=placementGeometry(placement);
      const part={...box,id:item.id,rowId:item.row.id,name:item.row.name,color:item.row.color,
        weight:item.row.weight??null,palletIndex:index,touchedPallets:[index],
        localY:box.y,y:legacyPalletGlobalY(box.y,index,PMC.length),overhangCm:Math.max(...Object.values(box.overhang)),
        reviewRequired:true,supportId:box.supportIds.length===1 ? box.supportIds[0] : null,
        candidates:item.candidates.filter(candidate => {
          const bounds=placementBounds(candidate,!!config.mirrored,0,geometry);
          return bounds && within(candidate.x,bounds.x) && within(candidate.y,bounds.y);
        }).map(placementGeometry),
        rationale:describePlacement(box,item.requested),
      };
      placed.set(part.id,part);
      return part;
    });
    const positions=[...pallet.reserved.values()].sort((a,b)=>a.y-b.y || a.x-b.x);
    return {index,items:parts,balance:pallet.balance,positions,positionCount:positions.length,blockedPositions:positions.filter(p=>!p.support)};
  });
  result.placements=items.flatMap(item=>placed.has(item.id)?[placed.get(item.id)]:[]);
  result.unplaced=grouped.unplaced;
  result.summary={
    requestedCount:count,placedCount:result.placements.length,palletCount:result.pallets.length,physicalPmcCount:result.pallets.length,
    positionCount:result.pallets.reduce((n,pallet)=>n+pallet.positionCount,0),
    knownWeightKg:result.placements.reduce((n,part)=>n+(part.weight??0),0),
    unknownWeightCount:result.placements.filter(part=>part.weight===null).length,
    unplacedCount:result.unplaced.length,
  };
  return result;
}
