import { useMemo, useState } from 'react';
import { validatePlannerResult } from '../../p03/planner-validation.mjs';

export function usePmcAssessment({ result, rows, stale, busy, restoring, selectedPallet }) {
  const [targetPosition,setTargetPosition] = useState('');
  const [palletRotation,setPalletRotation] = useState(0);
  const p03Assessment = useMemo(()=>{
    if (!result || stale || busy || restoring) return null;
    const target = targetPosition && selectedPallet !== null
      ? {palletId:'P'+(selectedPallet+1),positionId:targetPosition,rotation:palletRotation,rotationPermission:'hypothetical'}
      : null;
    return validatePlannerResult(result,rows,target);
  },[result,rows,stale,busy,restoring,selectedPallet,targetPosition,palletRotation]);
  const inspectedView = useMemo(()=>{
    if (!result) return null;
    const failed=new Set(p03Assessment?.report?.placementReports.filter(p=>p.simulationGeometryStatus==='FAIL').map(p=>p.id)??[]);
    return failed.size ? {...result,placements:result.placements.map(p=>failed.has(p.id)?{...p,color:'#e15454'}:p)} : result;
  },[result,p03Assessment]);
  return { p03Assessment, inspectedView, targetPosition, setTargetPosition, palletRotation, setPalletRotation };
}
