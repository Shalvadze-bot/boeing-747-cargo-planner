export const PMC_ULD_ID = 'PMC';
// Physical dimensions in mm; the live v36 deck retains its existing policy.
const nominal = Object.freeze({width:2438.4, length:3175});
const edge = 85;
export const PMC_DECK_MM = Object.freeze({
  nominal, edge,
  usable:Object.freeze({width:nominal.width - 2*edge,length:nominal.length - 2*edge}),
});
