// P14 keeps physical PMC numbers and the source payload's legacy centimetre
// coordinates. Each independent long-load group owns its full strip of rows.
// Empty pitch cells are not cargo, support surfaces or aircraft positions.
export const P14_VERSION='pmc-p14-r1';
export const P14_FRAME='P14_RESERVED_ORIGINS';
const EPS=1e-6;
export function stripRows(plan,pitch) {
  if(!Number.isFinite(pitch)||pitch<100||pitch>1000||!plan?.config?.longCargo||
    !Array.isArray(plan.pallets)||plan.pallets.length>200||!Array.isArray(plan.placements)||
    plan.placements.length>200||plan.pallets.some((p,i)=>p?.index!==i))return null;
  const spans=plan.pallets.map(()=>({min:0,max:0,occupied:false}));
  const ids=new Set();
  for(const b of plan.placements) {
    const i=b?.palletIndex;
    if(!Number.isSafeInteger(i)||!spans[i]||typeof b.id!=='string'||!b.id||ids.has(b.id)||
       !Number.isFinite(b.y)||!Number.isFinite(b.localY)||Math.abs(b.localY)>10000||
       !(b.l>EPS&&b.l<=10000&&Number.isFinite(b.l))||
       Math.abs(b.y-i*pitch-b.localY)>EPS)return null;
    ids.add(b.id);
    const s=spans[i];
    s.min=Math.min(s.min,Math.floor((b.localY+EPS)/pitch));
    s.max=Math.max(s.max,Math.ceil((b.localY+b.l-EPS)/pitch)-1);
    s.occupied=true;
  }
  if(spans.some(s=>!s.occupied))return null;
  let end;
  return spans.map(s=>{
    const start=end==null?0:end+1-s.min;
    end=start+s.max;
    return start;
  });
}
export function withReservedRows(plan,pitch) {
  const originRows=stripRows(plan,pitch);
  if(!originRows)throw new RangeError('Long cargo frame');
  return {...plan,positionModel:P14_FRAME,originRows,engineVersion:P14_VERSION};
}

// Recreate the frame from coordinates, never trust offsets in a payload.
// Only the C04 validation copy has intermediate empty pitches. No fake PMC
// enters the planner's inventory or its physical count.
export function validationStrip(plan,pallets,pitch) {
  const rows=stripRows(plan,pitch);
  if(!rows||plan.positionModel!==P14_FRAME||!Array.isArray(plan.originRows)||
     rows.length!==plan.originRows.length||rows.some((v,i)=>v!==plan.originRows[i]))return null;
  const strip=[];
  for(const [i,deck] of pallets.entries()) {
    while(strip.length<rows[i])strip.push({id:'Reserved-'+strip.length,mirrored:deck.mirrored,reserved:true});
    strip.push(deck);
  }
  return strip;
}
