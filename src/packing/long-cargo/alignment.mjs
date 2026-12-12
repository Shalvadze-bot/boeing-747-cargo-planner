import { PMC, supportCoverage } from '../../pmc-engine.mjs';
import { measurePmcBalance } from '../../pmc-long-balance.mjs';
import { EPS, clamp, overlap, placementBounds } from './geometry-bounds.mjs';
import { addToPallet, emptyPallet } from './occupancy.mjs';

const AXIS_SIZE = {x:'w',y:'l'};

function footprintCenter(boxes, axis) {
  const size = AXIS_SIZE[axis];
  return (Math.min(...boxes.map(box => box[axis])) + Math.max(...boxes.map(box => box[axis]+box[size])))/2;
}

export function scoreGeometry(boxes) {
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
    const bounds=placementBounds(box,mirrored,box.z);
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

export function placeLayerGroups(pallet, mirrored, profile, weightDriven) {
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
