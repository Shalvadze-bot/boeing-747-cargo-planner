import { strategyOrientations } from '../../pmc-search-strategies.mjs';
import { PMC, orientations } from '../../pmc-engine.mjs';
import { EPS, axisRange, clamp, lateralBounds, placementBounds, within } from './geometry-bounds.mjs';
import { placementGeometry } from './occupancy.mjs';

export const ALIGNMENTS = ['center', 'front', 'rear', 'left', 'right'];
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

export function prepareItem(row, number, config, warnings, strategy) {
  const id = `${row.id}:${number}`;
  const mirrored = !!config.mirrored;
  const requested = config.longCargoAlignment ?? 'auto';
  const candidates = baseCandidates({...row, orientationMode:row.pieceOrientations?.[number] ?? row.orientationMode ?? 'upright'},strategy);
  const match = anchor => candidates.find(candidate =>
    candidate.w===anchor.w && candidate.l===anchor.l && candidate.h===anchor.h && candidate.rotated===anchor.rotated);
  const validY = anchor => Number.isFinite(anchor.y) && within(anchor.y, axisRange(anchor.l, PMC.length));
  const manual = config.manualXAnchors?.[id];
  const high = config.highEdgeAnchors?.[id];
  let choices;

  if (manual) {
    const shape = validY(manual) && Number.isFinite(manual.x) && match(manual);
    const bounds = shape && lateralBounds(manual, mirrored);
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
    const bounds = shape && placementBounds(shape, mirrored);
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
    const bounds = placementBounds(choice, mirrored);
    if (!bounds || (choice.fixedX && !within(choice.x,bounds.x)) || (choice.fixedY && !within(choice.y,bounds.y))) return [];
    return [{choice, bounds}];
  });
  const minArea = Math.min(...choices.map(({choice}) => Math.min(choice.w,PMC.usableWidth)*Math.min(choice.l,PMC.usableLength)));
  return {id,row,candidates,choices,minArea,requested};
}
