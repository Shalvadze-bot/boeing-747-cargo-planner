import {rank} from '../p04/search.mjs';
import {stable,EPS} from '../next/spatial.mjs';
import {exceeds,pathClear} from './capacity.mjs';

// Construct two different lists of possible bins from the remaining positions.
// A bin guides a fresh packing start. It never reserves a position or certifies
// compatibility. Only fitFlight and replayFlight may validate an assignment.
function slotStarts(f){
  const starts=new Map();
  if(!f?.open.length)return starts;
  const usable=f.open.filter(slot=>pathClear(slot.path,0));
  function capacity(slot,k){
    const deck=f.decks[slot.kind]?.[k]??Infinity;
    return Math.min(slot.limit[k]??Infinity,deck,f.limits[k]);
  }
  const net=slot=>Math.min(capacity(slot,'netKg'),capacity(slot,'grossKg'),f.maxPmc??Infinity);
  const space=slot=>capacity(slot,'volumeM3');
  starts.set('position-mass',[...usable].sort((a,b)=>net(b)-net(a)||space(b)-space(a)||stable(a.id,b.id)));
  if(new Set(usable.map(space)).size>1||usable.some(p=>p.limit.volumeM3!=null))
    starts.set('position-space',[...usable].sort((a,b)=>space(b)-space(a)||net(b)-net(a)||stable(a.id,b.id)));
  return starts;
}

// Additional starts share the P05–P15 candidate generator. They never
// replace the original starts. Final acceptance is independent of ordering.
export function shipmentOrders(manifest,{allowMixedDestinations=false,spread=2}={},flight=null){
  const {byRow,list,order}=manifest;
  const group=piece=>byRow.get(piece.item.id);
  const destinationVolume=new Map();
  for(const g of list)destinationVolume.set(g.destination,(destinationVolume.get(g.destination)??0)+g.volumeM3);
  const policies=['restricted','waybill','destination'];
  if(order?.size>1)policies.push('unload');
  if(spread>1)policies.push('spread');
  const starts=slotStarts(flight);
  policies.push(...starts.keys());
  function sorted(pieces,policy){
    const entries=pieces.map(p=>({p,g:group(p),priority:[p.faces.length,-Number(p.canSupport),-p.base,
      -(p.kg??0),-p.height]}));
    return entries.sort((a,b)=>{
      const x=a.g,y=b.g;
      const dest=destinationVolume.get(y.destination)-destinationVolume.get(x.destination)||
        stable(x.destination,y.destination);
      const awb=y.volumeM3-x.volumeM3||stable(x.awb,y.awb);
      const byStop=policy==='unload'?order.get(y.destination)-order.get(x.destination):0;
      const prefer=policy==='restricted'?rank(a.priority,b.priority):
        policy==='position-space'?b.p.volume-a.p.volume:
        policy==='spread'||policy==='position-mass'?(b.p.kg??0)-(a.p.kg??0):policy==='waybill'?awb:byStop||dest||awb;
      return prefer||rank(a.priority,b.priority)||stable(a.p.item.instanceId,b.p.item.instanceId);
    }).map(e=>e.p);
  }
  function joins(deck,piece,policy){
    const g=group(piece);
    let same=false,sameDest=false,other=false;
    for(const box of deck.boxes){
      const member=byRow.get(box.rowId);
      if(g.awb===member.awb)same=true;
      if(g.destination===member.destination)sameDest=true;
      else other=true;
    }
    if(other&&!allowMixedDestinations)return null;
    if(starts.has(policy)){
      const slot=starts.get(policy)[deck.index];
      if(!slot)return null;
      const {tareKg,epsKg,auxiliaryKg}=flight.supply(deck.index);
      const netKg=deck.kg+piece.kg,grossKg=netKg+tareKg+epsKg+auxiliaryKg;
      const volumeM3=(piece.volume+deck.boxes.reduce((v,b)=>v+b.w*b.l*b.h,0))/1e6;
      const values={netKg,volumeM3,grossKg};
      if(exceeds(values,slot.limit).length||exceeds(values,flight.decks[slot.kind]).length||
        grossKg>(flight.maxPmc??Infinity)+EPS)return null;
      return [deck.boxes.length?0:1,same?0:1,sameDest?0:1,deck.index];
    }
    if(policy==='spread')return [deck.index<spread?0:1,deck.kg,deck.boxes.length];
    if(policy==='waybill'||policy==='destination'||policy==='unload'){
      return [same?0:1,sameDest&&!other?0:!deck.boxes.length?1:2,deck.boxes.length?0:1];
    }
    return [];
  }
  function supports(deck,piece,point){
    if(!order||order.size<2||point.z<EPS)return true;
    // A later-stop piece cannot depend on a support removed earlier.
    const stop=order.get(group(piece).destination);
    return deck.boxes.every(b=>Math.abs(b.z+b.h-point.z)>EPS||b.x+b.w<=point.x+EPS||
      point.x+point.w<=b.x+EPS||b.y+b.l<=point.y+EPS||point.y+point.l<=b.y+EPS||
      order.get(byRow.get(b.rowId).destination)>=stop);
  }
  return {policies,sorted,joins,supports};
}
