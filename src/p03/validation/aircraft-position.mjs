import {getProfile} from '../geometry/profile-registry.mjs';
import {rotate180,SBS} from '../geometry/pallet-transform.mjs';
import {worst} from './report.mjs';
import {safeList} from './manifest.mjs';
export function targetAssessment(input,report,assess){
 const t=input.target??{}, pos=t.positionId, p=(Array.isArray(input.pallets)?input.pallets:[]).find(p=>p?.id===t.palletId);
 const profile=report.profileStatus==='PASS'?getProfile(input.profileId,input.profileRevision):null;
 const source=safeList(input.placements).filter(q=>q.palletId===t.palletId);
 const rotation=t.rotation??0, rotStatus=rotation===0?'NOT_APPLICABLE':t.rotationPermission==='prohibited'?'FAIL':t.rotationPermission==='allowed'?'PASS':'UNKNOWN';
 const empty={positionId:pos,palletId:t.palletId,rotation,rotationPermissionStatus:rotStatus,actualAircraftGeometryStatus:'UNKNOWN',signedMargin:null,placements:[],checks:[],status:'UNKNOWN',disposition:'WAIT',rrCandidatesMm:pos==='RR'?[2150,2200]:null};
 if(!p||!source.length||!profile||profile.id!=='a330f-curved-v36'||!SBS.includes(pos)||![0,180].includes(rotation)||input.mode==='long')return empty;
 const transformed=source.map(q=>rotation===180?rotate180(q,profile.deck.width,profile.deck.length):{...q});
 // Retain the original manifest and accounting. Only the selected pallet is transformed.
 const test=assess({...input,target:undefined,pallets:input.pallets.map(d=>d.id===p.id?{...d,mirrored:pos.endsWith('L')}:d),placements:[...safeList(input.placements).filter(q=>q.palletId!==p.id),...transformed]});
 const pr=test.palletReports.find(d=>d.id===p.id);
 const status=worst([pr.simulationGeometryStatus,test.checks[0].status]);
 const c=pr.checks.find(c=>c.checkId==='C07');
 return {...empty,status,signedMargin:c.signedMargin,placements:transformed,checks:pr.checks,mirrored:pos.endsWith('L'),disposition:status==='FAIL'?'REPACK_REQUIRED':status!=='PASS'||rotStatus==='UNKNOWN'||rotStatus==='FAIL'?'WAIT':'SIMULATION_FIT'};
}
