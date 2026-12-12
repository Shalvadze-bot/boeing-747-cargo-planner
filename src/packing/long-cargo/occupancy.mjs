import { PMC } from '../../pmc-engine.mjs';
import { EPS } from './geometry-bounds.mjs';

function gridBounds({x,y,w,l}) {
  return {
    x0:Math.floor((x + EPS) / PMC.width), x1:Math.ceil((x + w - EPS) / PMC.width) - 1,
    y0:Math.floor((y + EPS) / PMC.length), y1:Math.ceil((y + l - EPS) / PMC.length) - 1,
  };
}

export function positionsFor(box) {
  const {x0,x1,y0,y1}=gridBounds(box);
  const positions = [];
  for (let y=y0; y<=y1; y++) for (let x=x0; x<=x1; x++)
    positions.push({x,y,id:`S(${x},${y})`,support:x===0 && y===0});
  return positions;
}

export function placementGeometry(box) {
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

export function addToPallet(pallet, box) {
  pallet.boxes.push(box);
  pallet.weight += box.item.row.weight ?? 0;
  if (box.z <= EPS) pallet.minArea += box.item.minArea;
  for (const position of positionsFor(box)) pallet.reserved.set(position.id,position);
}

export const emptyPallet = () => ({boxes:[], minArea:0, reserved:new Map(), weight:0});
