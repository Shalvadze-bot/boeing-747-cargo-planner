// Match the engine's instance key, never a prefix in a customer-supplied name.
export function pieceLinks(rows,result,stale){
  const placed=new Map(),missing=new Set();
  if(!stale&&result){
    for(const p of result.placements)placed.set(p.id,p);
    for(const p of result.unplaced??[])missing.add(p.id);
  }
  const byRow=new Map(),byPiece=new Map();
  for(const row of rows){
    const count=Number(row.quantity);
    const links=[];
    byRow.set(row.id,links);
    if(!Number.isInteger(count)||count<1||count>200)continue;
    for(let n=1;n<=count;n++){
      const id=row.id+':'+n;
      const candidate=placed.get(id);
      const piece=candidate&&(!candidate.rowId||candidate.rowId===row.id)?candidate:null;
      const link={id,row,piece,unplaced:missing.has(id)};
      links.push(link);
      if(piece)byPiece.set(id,link);
    }
  }
  return {byRow,byPiece};
}

// A rotation can permute the three dimensions but cannot change any length.
export function dimensionConflict(rows,result){
  if(!result)return null;
  const byId=new Map(rows.map(row=>[row.id,row]));
  const sides=values=>values.map(n=>Number(String(n).replace(',','.'))).sort((a,b)=>a-b);
  for(const p of result.placements){
    const row=byId.get(p.rowId??p.id.replace(/:\d+$/,''));
    if(!row)continue;
    const original=sides([row.width,row.length,row.height]),placed=sides([p.w,p.l,p.h]);
    if(original.some((v,i)=>Math.abs(v-placed[i])>0.001))return p.id;
  }
  return null;
}
