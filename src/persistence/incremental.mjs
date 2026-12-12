// Pure client adapter. The local transport binds project and identity outside the body.
const fields=['pmc','aircraft','optimizationHistory','recovery'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>own(b,k)&&same(a[k],b[k]));
}
export function changes(old,next){
  const list=[];
  const op=(a,b,key,path)=>{
    if(same(a[key],b[key])&&own(a,key)===own(b,key))return;
    if((path.length===1||path[0]==='pmc'&&path.length===2&&key==='config')&&key!=='recovery'&&a[key]&&b[key]&&
       typeof a[key]==='object'&&typeof b[key]==='object'){
      for(const k of new Set([...Object.keys(a[key]),...Object.keys(b[key])]))op(a[key],b[key],k,[...path,k]);
      return;
    }
    list.push(own(b,key)?{path,set:b[key]}:{path,remove:true});
  };
  for(const k of fields)op(old,next,k,[k]);
  for(const k of new Set([...Object.keys(old),...Object.keys(next)])){
    if(!fields.includes(k)&&!same(old[k],next[k]))throw Error('unsupported root change');
  }
  return list;
}
export function delta(state,next,pending=[],requestId=crypto.randomUUID()){
  const {rev,stamp,payload}=state;
  return {requestId,base:rev,expected:stamp,changes:changes(payload,next),...(pending.length?{historyArchive:pending}:{})};
}
export function apply(payload,list){
  if(!Array.isArray(list))throw Error('missing changes');
  const value=structuredClone(payload),used=new Set();
  for(const op of list){
    const p=op.path;
    if(!Array.isArray(p)||p.length<1||p.length>3||(p.length===3&&(p[0]!=='pmc'||p[1]!=='config'))||!fields.includes(p[0])||
       p.some(k=>typeof k!=='string'||!k||['__proto__','constructor','prototype'].includes(k))||
       Object.keys(op).length!==2||!(own(op,'set')||op.remove===true))throw Error('invalid operation');
    for(const other of used)if(p.slice(0,Math.min(p.length,other.length)).every((k,i)=>k===other[i]))throw Error('overlap');
    used.add(p);
    const parent=p.slice(0,-1).reduce((o,k)=>o?.[k],value);
    if(!parent||typeof parent!=='object'||Array.isArray(parent))throw Error('parent');
    if(op.remove===true){if(!own(parent,p.at(-1)))throw Error('absent');delete parent[p.at(-1)]}
    else parent[p.at(-1)]=structuredClone(op.set);
  }
  return value;
}
// One durable pending request per project + tab. Never regenerate its ID on retry.
export function outbox(storage,project,tab){
  const key='trial:'+project+':'+tab;
  return {
    pending:()=>JSON.parse(storage.getItem(key)??'null'),
    stage(req){
      const value=JSON.stringify(req),prior=storage.getItem(key);
      if(prior!==null&&prior!==value)throw Error('pending change');
      storage.setItem(key,value);
      if(storage.getItem(key)!==value)throw Error('not durable');
    },
    preserve(prior){
      const saved=key+':conflict:'+prior.requestId,raw=JSON.stringify(prior);
      if(storage.getItem(key)!==raw)throw Error('pending change');
      if(storage.getItem(saved)!==null&&storage.getItem(saved)!==raw)throw Error('conflict');
      storage.setItem(saved,raw);
      if(storage.getItem(saved)!==raw)throw Error('not durable');
      storage.removeItem(key);
    },
    ack(receipt){
      const s=storage.getItem(key);
      if(!s||receipt?.project!==project||receipt.requestId!==JSON.parse(s).requestId||
         receipt.rev!==JSON.parse(s).base+1||!receipt.stamp)throw Error('receipt mismatch');
      storage.removeItem(key);
    }
  };
}
