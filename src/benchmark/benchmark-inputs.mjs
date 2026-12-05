import { validateGeometryPlan } from '../geometry/validate-plan.mjs';
import { parseCsv } from '../chat-manifest-parser.mjs';
import { SAMPLE_CARGO, runPacking } from '../pmc-engine.mjs';
import { singleLayerInput } from '../packing/single-layer-input.mjs';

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
  const input=singleLayerInput(rows);
  const count=kind==='BD001'?39:50, total=kind==='BD001'?6022:45305.5;
  if(input.errors.length||rows.length!==count||input.requested!==count||
      Math.abs(rows.reduce((sum,row)=>sum+row.weight*row.quantity,0)-total)>1e-6) {
    throw new Error(kind+' paket, ölçü veya brüt kontrol toplamı P01 kaydıyla uyuşmuyor.');
  }
  return rows;
}

export function syntheticRows(fixture) {
  if(fixture.source==='application-demo') return SAMPLE_CARGO.map(row=>({...row,orientationMode:'upright'}));
  return fixture.rows.map(row=>({...cleanRow(row.id,row.length,row.width,row.height,row.quantity??1,row.weight??null),...row}));
}

export function matchedInputs(rows) {
  const normalized=rows.map(row=>({...row,stackable:false}));
  const input=singleLayerInput(normalized);
  if(input.errors.length) throw new Error(input.errors[0]);
  const eligibleIds=new Set(input.pieces.map(piece=>piece.id));
  const mapped=new Map();
  const standardRows=[];
  // Expand only when a single original row has a mixture of held and eligible pieces.
  for(const row of normalized) {
    const eligible=Array.from({length:row.quantity},(_,i)=>i+1).filter(i=>eligibleIds.has(row.id+':'+i));
    if(eligible.length===row.quantity) {
      standardRows.push({...row,allowRotation:row.allowRotation===true,orientationMode:'upright',pieceOrientations:{}});
    } else if(eligible.length) {
      standardRows.push({...row,allowRotation:row.allowRotation===true,quantity:eligible.length,orientationMode:'upright',pieceOrientations:{}});
      eligible.forEach((ordinal,i)=>mapped.set(row.id+':'+(i+1),row.id+':'+ordinal));
    }
  }
  return {normalized,input,standardRows,mapped};
}

export function matchedStandard(bundle, config) {
  const {standardRows,mapped,input,normalized}=bundle;
  const trace={candidatesGenerated:0,candidatesAccepted:0,iterationsCompleted:0};
  const result=runPacking(standardRows,{...config,allowOverhang:false},undefined,trace);
  const rewrite=box=>({...box,id:mapped.get(box.id)??box.id});
  const placements=result.placements.map(rewrite);
  const unplaced=result.unplaced.map(rewrite);
  const pallets=result.pallets.map(pallet=>({...pallet,items:pallet.items.map(rewrite)}));
  const matched={...result,placements,unplaced:[...unplaced,...input.held],pallets,benchmarkSearch:{
    candidatesGenerated:trace.candidatesGenerated,candidatesRejected:trace.candidatesGenerated-trace.candidatesAccepted,
    collisionQueries:trace.collisionQueries??0,iterationsCompleted:trace.iterationsCompleted,termination:'STANDARD_COMPLETED',
  },summary:{...result.summary,requestedCount:input.requested,heldCount:input.held.length}};
  matched.geometryReview=validateGeometryPlan({rows:normalized,config:matched.config,result:matched,fresh:true});
  return matched;
}
