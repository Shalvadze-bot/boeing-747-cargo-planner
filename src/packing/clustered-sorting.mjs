import { stableId } from './single-layer-input.mjs';

export const DEFAULT_CLUSTER_THRESHOLDS = Object.freeze({
  dimensions:0.08, height:0.10, area:0.14, aspect:0.10,
});

export function validClusterThresholds(thresholds) {
  return Object.values(thresholds).every(value=>Number.isFinite(value) && value>=0 && value<=1);
}

const relativeDifference = (a,b) => Math.abs(a-b)/Math.max(a,b);

/** Complete-link clusters. Each pair in a cluster meets every tolerance, so
 * chains of near-matches cannot join incompatible endpoints. */
export function clusteredOrdering(items, signature, thresholds = DEFAULT_CLUSTER_THRESHOLDS) {
  const clusters=[];
  const ordered=[...items].sort((a,b)=>b.area-a.area || b.h-a.h || stableId(a.id,b.id));
  for (const item of ordered) {
    const key=signature(item);
    const cluster=clusters.find(group=>group.key===key && group.items.every(peer=>
      relativeDifference(item.w,peer.w)<=thresholds.dimensions &&
      relativeDifference(item.l,peer.l)<=thresholds.dimensions &&
      relativeDifference(item.h,peer.h)<=thresholds.height &&
      relativeDifference(item.area,peer.area)<=thresholds.area &&
      relativeDifference(item.w/item.l,peer.w/peer.l)<=thresholds.aspect));
    if (cluster) cluster.items.push(item);
    else clusters.push({key,items:[item]});
  }
  clusters.sort((a,b)=>b.items[0].area-a.items[0].area || b.items.length-a.items.length ||
    stableId(a.items[0].id,b.items[0].id));
  return clusters.flatMap(cluster=>cluster.items);
}
