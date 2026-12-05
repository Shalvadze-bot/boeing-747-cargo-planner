// With at most 200 pieces per calculation, one new pallet per piece is sufficient.
export const MAX_MANUAL_PALLETS = 30;
export function palletSearchLimit(limit) {
  if (limit == null) return 200;
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_MANUAL_PALLETS ? limit : NaN;
}
