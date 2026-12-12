import { PMC, supportCoverage } from '../../pmc-engine.mjs';
import { EPS, clamp, overlap, placementBounds, within } from './geometry-bounds.mjs';
import { addToPallet, emptyPallet, positionsFor } from './occupancy.mjs';
import { ALIGNMENTS } from './candidates.mjs';
import { placeLayerGroups, scoreGeometry } from './alignment.mjs';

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
    const bounds = z > EPS ? placementBounds(choice,mirrored,z) : floorBounds;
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
      unplaced.push({id:item.id,name:item.row.name,reason:'İzin verilen yön ve hizalamada parça PMC konturuna veya taban sınırına sığmadı.'});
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

export function compareLayouts(items,max,mirrored,profile) {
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
