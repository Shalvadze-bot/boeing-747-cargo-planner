import {FACTORS} from '../../cargo-import-parser.mjs';

// Accept OCR noise only between cells of a labelled dimension table.
// Never correct digits from the totals or collapse repeated packages.
const header=/^\s*(?:no\.?\s+)?length\s+width\s+height\s+(?:pcs|pieces|qty)\s*$/i;
const sep=String.raw`\s*[:°.=]*\s*(?:[xX×*]{1,2}|»\s*4(?=\s))\s*`;
const value=String.raw`(\d+(?:[.,]\d+)?)`;
const record=new RegExp(String.raw`^[;|\s]*(?:(\d{1,3})\s+)?${value}${sep}${value}${sep}${value}\s+['‘’]?(\d{1,3})\s*$`);
const number=s=>Number(s.replace(',','.'));
export function dimensionTable(text){
  const first=parseTable(text,false);
  if(first?.complete)return first;
  // Only accept noisy separators when both printed totals agree.
  const recovered=parseTable(text,true);
  return recovered?.complete?recovered:first;
}
function parseTable(text,recover,requireIds=false){
  const lines=text.split(/\r?\n/);
  const start=lines.findIndex(line=>header.test(line));
  if(start<0)return null;
  const rows=[],ids=[];
  let skipped=0;
  for(const line of lines.slice(start+1)){
    if(/gross\s*weight|total\s+(pcs|mc|cbm|pieces|m³)/i.test(line))break;
    const candidate=recover?line
      .replace(/(\d)[ \t:°.=+–—-]{1,8}(?=[xX×*])/g,'$1 ')
      .replace(/(\d)[ \t]*[:;|]+\s*$/,'$1'):line;
    const match=candidate.match(record);
    if(!match){if((line.match(/\d+/g)||[]).length>=3)skipped++;continue;}
    const [,id,a,b,c,quantity]=match;
    if(requireIds&&!id)return null;
    if(id)ids.push(+id);
    rows.push({name:'Grup '+(id||rows.length+1),a,b,c,quantity,order:'LWH',unit:'',source:line.trim()});
  }
  if(!rows.length)return null;
  const pcs=text.match(/total\s*(?:pcs|pieces|qty)\s*[:=_\s]*(\d+)\b(?:\s*pcs)?/i)
    ||text.match(/total\s*(?:pcs|pieces|qty)\s*[:=_\s]*(\d+)pcs/i);
  const vol=text.match(/total\s*(?:mc|cbm|m[³3])\s*[:=_\s]*(\d+(?:[.,]\d+)?)/i);
  const volume=vol?number(vol[1]):null;
  const tolerance=vol?.[1].match(/[.,](\d+)/)?.[1].length;
  const epsilon=tolerance?0.5*10**(-tolerance)+1e-9:1e-6;
  return verify(rows,ids,skipped,{pieces:pcs?Number(pcs[1]):null,volume,epsilon});
}
function verify(rows,ids,skipped,expected){
  const {volume,epsilon}=expected;
  const raw=rows.reduce((sum,r)=>sum+number(r.a)*number(r.b)*number(r.c)*Number(r.quantity),0);
  const units=Object.keys(FACTORS).filter(u=>volume>0&&Math.abs(raw*FACTORS[u]**3/1e6-volume)<=epsilon);
  if(units.length===1)for(const row of rows)row.unit=units[0];
  const gap=ids.length>0&&(ids.length!==rows.length||ids.some((id,i)=>id!==ids[0]+i));

  const complete=!gap&&!skipped&&units.length===1&&expected.pieces===rows.reduce((n,r)=>n+Number(r.quantity),0);
  return {rows,expected,complete,gap:!!(skipped||gap)};
}

export function compareTotals(checks,expected){
  if(!expected)return null;
  const pieces=checks.reduce((n,r)=>n+(r.row?.quantity||0),0);
  const volume=checks.reduce((n,{row:r})=>n+(r?r.length*r.width*r.height*r.quantity:0),0)/1e6;
  const mismatch=checks.some(r=>!r.row)||(expected.pieces!=null&&pieces!==expected.pieces)||
    (expected.volume!=null&&Math.abs(volume-expected.volume)>expected.epsilon);
  return {mismatch,pieces,volume};
}

// Merge only complementary reads of one page. Never invent values from totals.
export function reconcileScans(firstText,secondText){
  const first=parseTable(firstText,true,true),second=parseTable(secondText,true,true);
  if(!first||!second)return null;
  const {pieces,volume,epsilon}=first.expected;
  if(!(pieces>0&&volume>0)||second.expected.pieces!==pieces||second.expected.volume!==volume)return null;
  const byId=new Map();
  for(const scan of [first,second]){
    let previous=0;
    for(const row of scan.rows){
      const id=Number(row.name.slice('Grup '.length));
      if(!(id>previous))return null;
      previous=id;
      const other=byId.get(id);
      if(other&&['a','b','c','quantity'].some(k=>number(row[k])!==number(other[k])))return null;
      byId.set(id,row);
    }
  }
  const ids=[...byId.keys()].sort((a,b)=>a-b);
  if(ids[0]!==1||ids.length<=Math.max(first.rows.length,second.rows.length))return null;
  const result=verify(ids.map(id=>byId.get(id)),ids,0,{pieces,volume,epsilon:Math.min(epsilon,second.expected.epsilon)});
  return result.complete?result:null;
}
