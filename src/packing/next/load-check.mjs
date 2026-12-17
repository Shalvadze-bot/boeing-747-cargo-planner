import {balanceBasis} from '../p04/stability.mjs';
import {EPS} from './spatial.mjs';

// For a hypothetical support or an overhanging group. Coordinates must be
// local to its physical PMC, in cm. Unknown tare is not a zero tare.
export function checkMass(boxes,pmcBalance) {
  const basis=balanceBasis({pmcBalance});
  if(basis.invalid)throw new RangeError('Invalid PMC limits');
  const {input:t,hasCgLimit}=basis;
  const known=boxes.filter(b=>b.weight!=null);
  if(known.some(b=>!Number.isFinite(b.weight)||b.weight<=0))throw new RangeError('Bad mass');
  const lowerKg=known.reduce((s,b)=>s+b.weight,t.tare??0);
  const grossKg=known.length===boxes.length&&t.tare!=null?lowerKg:null;
  const violations=[],missing=[];
  if(t.maxGross!=null) {
    if(lowerKg>t.maxGross+EPS)violations.push('GROSS_LIMIT');
    else if(grossKg==null)missing.push('GROSS_LIMIT');
  }
  let cg=null;
  if(grossKg!=null&&grossKg>0&&(basis.hasTare||t.tare===0)) {
    cg={};
    for(const [k,d] of [['x','w'],['y','l'],['z','h']]) {
      const upper=k.toUpperCase(),lo=t['min'+upper],hi=t['max'+upper];
      cg[k]=boxes.reduce((s,b)=>s+(b[k]+b[d]/2)*b.weight,(t['tare'+upper]??0)*t.tare)/grossKg;
      if(!Number.isFinite(cg[k])||(lo!=null&&cg[k]<lo-EPS)||(hi!=null&&cg[k]>hi+EPS))violations.push('CG_'+upper);
    }
  } else if(hasCgLimit)missing.push('CG_LIMIT');
  return {violations,missing,cg,grossKg,lowerKg};
}
