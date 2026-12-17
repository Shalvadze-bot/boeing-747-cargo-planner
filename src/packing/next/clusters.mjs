const stableId=(a,b)=>a<b?-1:a>b?1:0;

export const DEFAULT_CLUSTER_THRESHOLDS = Object.freeze({
  dimensions:0.08, height:0.10, area:0.14, aspect:0.10,
});

export function validClusterThresholds(thresholds) {
  return thresholds!=null && Object.keys(DEFAULT_CLUSTER_THRESHOLDS).every(k=>Object.hasOwn(thresholds,k)) && Object.values(thresholds).every(value=>Number.isFinite(value) && value>=0 && value<=1);
}

const relativeDifference = (a,b) => Math.abs(a-b)/Math.max(a,b);

/** Complete-link clusters. Each pair in a cluster meets every tolerance, so
 * chains of near-matches cannot join incompatible endpoints. */
export function clusteredOrdering(items, signature, thresholds = DEFAULT_CLUSTER_THRESHOLDS) {
  if(!validClusterThresholds(thresholds)) throw new RangeError('Invalid cluster thresholds');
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

// P06. Order only, never change a piece's admissible faces. A different
// permission, weight limit or usable roof band cannot inherit a peer's fit.
export function clusterPieces(pieces,band,thresholds) {
  const inputs=pieces.map(piece=>{
    const {w,l,h}=piece.faces[0];
    const {item}=piece;
    const signature=JSON.stringify([item.allowRotation,item.orientationMode,piece.canSupport,
      item.maxStackLoadKg??null,piece.faces.map(f=>[f.orientationFace,band(f)])]);
    return {id:item.instanceId,w,l,h,area:w*l,piece,signature};
  });
  return clusteredOrdering(inputs,x=>x.signature,thresholds).map(x=>x.piece);
}
