import {stackLimits} from './stack-limits.mjs';
import {mechanics} from '../next/mechanics.mjs';
import {dunnageStudy} from '../next/dunnage.mjs';
import {measureLong} from '../next/long.mjs';
import {studyAircraft} from '../next/aircraft.mjs';

import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';

export function inspectPlan(plan,{includeAircraft=true}={}) {
  const gate=evaluateCandidate({originalRows:plan.validationOrigin?.rows,result:plan,
    currentConfiguration:plan.validationOrigin?.configuration,action:plan.config.longCargo?'research':'accept-standard'});
  if(!gate.permitted)return {error:'Güncel plan doğrulanamadı. İnceleme bekliyor.'};
  if(plan.config.longCargo)return {long:measureLong(plan)};
  if(plan.config.allowOverhang)return {special:true};
  const mechanical=mechanics(plan,stackLimits(plan.config)??{});
  const stack=mechanical.pieces.filter(b=>b.layer>1);
  const maxLayer=Math.max(0,...mechanical.pieces.map(b=>b.layer));
  const byId=new Map(plan.placements.map(b=>[b.id,b]));
  const grouping=new Map();
  for(const box of plan.placements) {
    const below=[...new Set(box.supportIds.map(id=>byId.get(id)?.name))].join(' + ');
    const key=JSON.stringify([box.name,box.orientationFace,box.h,below]);
    if(!grouping.has(key))grouping.set(key,{name:box.name,face:box.orientationFace,h:box.h,below,count:0});
    grouping.get(key).count++;
  }
  return {mechanical:{model:mechanical.model,raised:stack.length,maxLayer,
    unknown:mechanical.missing,groups:[...grouping.values()],missingMass:mechanical.missing.includes('MASS'),
    gaps:mechanical.violations.filter(x=>x.code==='SUPPORT_GAP').length,
    unverified:mechanical.pieces.filter(p=>p.capacity==='UNKNOWN').length},
    dunnage:dunnageStudy(plan),aircraft:includeAircraft?studyAircraft(plan,{includeViews:true}):undefined};
}
