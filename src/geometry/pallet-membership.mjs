const placementFields = [
  'id', 'rowId', 'palletIndex', 'x', 'y', 'z', 'w', 'l', 'h', 'localY',
  'orientationFace', 'rotated', 'weight', 'stackable', 'overhangCm', 'reviewRequired', 'supportId',
];
const listFields = ['touchedPallets', 'supportIds'];

function sameList(a, b) {
  if (a === undefined && b === undefined) return true;
  return Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((value, index) => value === b[index]);
}

export function indexPalletMembers(placements) {
  const indexed = new Map();
  for (const placement of placements) {
    if (!placement) continue;
    const indices = Array.isArray(placement.touchedPallets)
      ? new Set([placement.palletIndex, ...placement.touchedPallets]) : [placement.palletIndex];
    for (const index of indices) {
      if (!indexed.has(index)) indexed.set(index, []);
      indexed.get(index).push(placement);
    }
  }
  return indexed;
}

export function matchesPalletMembers(list, expected) {
  if (!Array.isArray(list) || list.length !== expected.length) return false;
  const remaining = new Map(expected.map(box => [box.id, box]));
  return list.every(box => {
    const canonical = remaining.get(box?.id);
    if (!canonical || !placementFields.every(key => Object.is(box[key], canonical[key])) ||
        !listFields.every(key => sameList(box[key], canonical[key]))) return false;
    remaining.delete(box.id);
    return true;
  });
}
