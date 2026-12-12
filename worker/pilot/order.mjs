// The V51 compressor hashes JSON.stringify(document). PostgreSQL jsonb reorders keys.
// Record key sequences, never values. Only objects deviating from the first order for
// their field set require an extra ordinal. Walk both directions in sorted-key order.
export function keyOrder(document,template){
  const orders=template?.orders??[],exceptions=template?.exceptions??{};
  const first=new Map(),seen=new Map();
  orders.forEach((keys,i)=>{
    const shape=JSON.stringify([...keys].sort());
    if(!first.has(shape))first.set(shape,i);
  });
  let ordinal=0;
  function visit(v){
    if(Array.isArray(v))return v.map(visit);
    if(v===null||typeof v!=='object')return v;
    const keys=Object.keys(v),sorted=[...keys].sort(),shape=JSON.stringify(sorted);
    const n=ordinal++;
    if(!template){
      const order=JSON.stringify(keys);
      if(!seen.has(order)){seen.set(order,orders.length);orders.push(keys)}
      const i=seen.get(order);
      if(!first.has(shape))first.set(shape,i);
      else if(first.get(shape)!==i)exceptions[n]=i;
      sorted.forEach(k=>visit(v[k]));return;
    }
    const order=orders[exceptions[n]??first.get(shape)];
    if(!order||JSON.stringify([...order].sort())!==shape)throw Error('dictionary shape');
    const values=new Map(sorted.map(k=>[k,visit(v[k])]));
    return Object.fromEntries(order.map(k=>[k,values.get(k)]));
  }
  const restored=visit(document);
  return template?restored:{orders,exceptions};
}
