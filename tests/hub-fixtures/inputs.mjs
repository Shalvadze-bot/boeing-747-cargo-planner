// P05. Offline parser only. Never bundle the input files or witness coordinates.
import { parseCsv } from '../../src/manifest-parser.mjs';
const cleanRow=(id,length,width,height,quantity,weight)=>({id,name:id,length,width,height,quantity,
  weight,allowRotation:false,stackable:false,orientationMode:'upright'});
const numeric=value=>value?.trim() ? Number(value) : NaN;

function sheet(table,name) {
  const marker=row=>row[0]==='Sheet'||row[0]==='[Sheet]';
  const start=table.findIndex(row=>marker(row)&&row[1]===name);
  if(start<0) throw new Error(name+' veri bölümü bulunamadı.');
  const end=table.findIndex((row,index)=>index>start&&marker(row));
  return table.slice(start+1,end<0?undefined:end);
}

export function parsePrivateBenchmark(csv, kind) {
  const table=parseCsv(csv,',');
  let rows;
  if(kind==='BD001') {
    const cargo=sheet(table,'Cargo');
    const header=cargo.findIndex(row=>row[1]==='item_id');
    if(header<0) throw new Error('BD-001 Cargo başlıkları bulunamadı.');
    rows=cargo.slice(header+1).filter(row=>/^BD001-\d+$/.test(row[1])&&/^\d+$/.test(row[2]))
      .map(row=>({...cleanRow(row[1],...row.slice(3,6).map(x=>numeric(x)/10),numeric(row[6]),numeric(row[7])),
        orientationMode:null,allowRotation:null,
        sourceEvidence:{sourceRow:row[2],yaw:row[10],tilt:row[11],stacking:row[12]}}));
  } else if(kind==='BD002') {
    const packages=sheet(table,'Packages');
    const header=packages.findIndex(row=>row[0]==='Package ID');
    if(header<0) throw new Error('BD-002 Packages başlıkları bulunamadı.');
    rows=packages.slice(header+1).filter(row=>/^\d{2}\/50$/.test(row[0]))
      .map(row=>({...cleanRow(row[0],...row.slice(8,11).map(x=>numeric(x)/10),1,numeric(row[5])),
        orientationMode:null,allowRotation:null,
        sourceEvidence:{sourceRows:row[1],netKg:numeric(row[4]),grossKg:numeric(row[5]),
          sourceHold:numeric(row[5])<numeric(row[4])?'GROSS_BELOW_NET':null,axes:'SOURCE_ORDER'}}));
  } else throw new Error('Bilinmeyen benchmark veri şeması.');
  if(rows.some(r=>![r.width,r.height,r.length,r.weight].every(x=>Number.isFinite(x)&&x>0) ||
      r.quantity!==1 || (kind==='BD002' && !(r.sourceEvidence.netKg>=0 && Number.isFinite(r.sourceEvidence.netKg))))) {
    throw Error('Geçersiz ölçü veya ağırlık.');
  }
  if(kind==='BD002' && rows.some(row=>Number(row.id.split('/')[0])<1 || Number(row.id.split('/')[0])>50)) throw Error('Paket kimliği geçersiz.');
  const count=kind==='BD001'?39:50, total=kind==='BD001'?6022:45305.5;
  if(new Set(rows.map(r=>r.id)).size!==count||rows.length!==count||
      Math.abs(rows.reduce((sum,row)=>sum+row.weight*row.quantity,0)-total)>1e-6) {
    throw new Error(kind+' paket, ölçü veya brüt kontrol toplamı P01 kaydıyla uyuşmuyor.');
  }
  return rows;
}

export function benchmarkCase(source,kind,{yaw=false,mirrored=false,maxPallets=null}={}) {
  // Axis order, rotations and stacking are separate hypotheses, never inferred
  // from a missing permission. Quarantine bad gross mass before every engine.
  const held=[],rows=[];
  for(const row of source) {
    if(row.sourceEvidence.sourceHold) {
      held.push({id:row.id+':1',reason:row.sourceEvidence.sourceHold});
    } else {
      rows.push({...cleanRow(row.id,row.length,row.width,row.height,1,row.weight),allowRotation:yaw});
    }
  }
  return {kind,rows,held,config:{mirrored,maxPallets},scope:'RESEARCH_SINGLE_LAYER',
    assumptions:{yaw,tilt:false,stacking:false,axes:kind==='BD002'?'SOURCE_ORDER_UNCONFIRMED':'AS_TRANSCRIBED'}};
}
