export const isSingleLayerEngine = engine => engine === 'v2' || engine === 'v3';

export const V3_DEFAULT_FEATURES = Object.freeze({
  clustering: true,
  vcs: true,
  lns: true,
  grid: false,
});
