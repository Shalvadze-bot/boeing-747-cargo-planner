import {keyOrder} from './order.mjs';
import {normalizePmcInput,slots,readAircraftState,AIRCRAFT_STORE,hash,canonicalJson,openCloudRecord,validPlanPayload,CLOUD_RECORD,compactJson,COMPACT_FORMAT,
 MAX_EXPANDED_BYTES,matchesCargo,snapshotRows,inspectAircraft,inspectRecord,ACTIVE_PROFILE,profileRef,config_id,ORIENTATION_MODES} from './v51.mjs';

const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(o,k)=>Object.hasOwn(o,k);
const id=v=>typeof v==='string'&&v.length>0;
const array=(a,why)=>{check(Array.isArray(a),why);return a};
const equal=(a,b)=>canonicalJson(a)===canonicalJson(b);
const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).length;
const clean=v=>JSON.parse(JSON.stringify(v));
const anchors=['manualXAnchors','highEdgeAnchors'];
const evidence=['assignments','targetAssessments','waitingReasons'];
const scalarFields=['x','y','z','w','l','h'];
const tables=['plan_revisions','profile_refs','manifest_rows','pieces','plan_settings','anchors','pallets',
 'placements','piece_supports','pallet_contacts','piece_states','aircraft_cargo','aircraft_evidence',
 'slot_assignments','slot_locks','history_entries','history_links','recovery_entries','fragments'];
const shared=new Set(['fragments','history_entries','recovery_entries']);
export function unpack(stored){
  check(object(stored)&&(!own(stored,'storageFormat')||stored.storageFormat===CLOUD_RECORD),'format');
  const packed=stored.storageFormat===CLOUD_RECORD;
  check(packed||(!own(stored,'storageVersion')&&!own(stored,'document')),'ambiguous envelope');
  if(packed) {
    check(stored.version===1&&object(stored.document),'envelope');
    if(own(stored.document,'format')){
      check(stored.document.format===COMPACT_FORMAT,'dictionary format');
      check(Object.keys(stored.document).every(k=>['format','version','digest','entries','root','bytes'].includes(k)),'dictionary extension');
    }
  }
  const opened=openCloudRecord(stored);
  check(validPlanPayload(opened.payload)&&!own(opened.payload,'storageFormat'),'payload');
  const {legacy,...doc}=opened;
  const envelope=packed?{...stored}:null;
  if(packed){
    delete envelope.document;
    check(!own(stored.document,'legacy'),'ambiguous legacy flag');
  }
  check(bytes(doc)<=MAX_EXPANDED_BYTES,'expanded limit');
  return {format:legacy?'flat':stored.document.format===COMPACT_FORMAT?'dictionary':'document',envelope,doc};
}

function verifyKey(s,required=false){
  check(object(s),'snapshot');
  if(!own(s,'cargoKey')){check(!required,'missing key');return}
  check(typeof s.cargoKey==='string'&&(/^cargo-v2:sha256:[a-f0-9]{64}$/.test(s.cargoKey)||s.cargoKey.startsWith('[')),'key');
  for(const a of [s.manifest,s.result?.validationOrigin?.rows]){
    if(a!==undefined)check(matchesCargo(s.cargoKey,a),'manifest mismatch');
  }
  if(required||s.cargoKey.startsWith('['))snapshotRows(s);
}

// Preserve a structurally complete legacy projection in the same read-only
// state as V51. Never allow a broken assignment or unknown lock to reach SQL.
export function aircraftMode(a){
  if(a===null)return 'ABSENT';
  const cargo=array(a.cargo,'cargo');
  check(cargo.every(c=>object(c)&&id(c.id)&&typeof c.name==='string'&&
    ['weight','l','w','h'].every(k=>Number.isFinite(c[k]))),'cargo shape');
  const ids=new Set(cargo.map(c=>c.id)),known=new Set(slots.map(s=>s.id));
  check(ids.size===cargo.length&&object(a.plan),'aircraft shape');
  check(Object.entries(a.plan).every(([slot,item])=>known.has(slot)&&ids.has(item)),'orphan assignment');
  check(new Set(Object.values(a.plan)).size===Object.keys(a.plan).length,'duplicate assignment');
  const locks=own(a,'locked')?array(a.locked,'locks'):[];
  check(locks.every(k=>known.has(k))&&new Set(locks).size===locks.length,'locks');
  if(inspectAircraft(a))return 'V51';
  const raw=JSON.stringify(a);
  const view=readAircraftState({getItem:k=>k===AIRCRAFT_STORE?raw:null});
  check(view.readOnly===true&&view.originalRaw===raw&&equal(view.plan,a.plan)&&
    equal(view.cargo,cargo)&&equal(view.locked,locks),'unresolved aircraft');
  return 'REVIEW_ONLY';
}

export function encode(stored,project_id,rev,pending=null){
  const {format,envelope,doc}=unpack(stored);
  const fingerprint=hash({format,envelope,doc});
  const db=Object.fromEntries(tables.map(k=>[k,[]]));
  const seen=new Map();
  function put(table,row){
    if(shared.has(table)){
      const key=JSON.stringify([table,row.kind,row.digest??row.entry_id]);
      if(seen.has(key)){check(equal(seen.get(key),row.body),'collision');return}
      seen.set(key,row.body);
    }
    db[table].push({project_id,...(shared.has(table)?{}:{rev}),...row});
  }
  const fragment=(kind,body)=>{
    const digest=hash(body);put('fragments',{kind,digest,body});return digest;
  };
  const payload=doc.payload,pmc=payload.pmc,a=payload.aircraft,h=payload.optimizationHistory;
  const root={envelope,doc};
  if(format==='dictionary'){
    check(equal(compactJson(doc),stored.document),'unsupported dictionary encoding');
    root.order=fragment('order',keyOrder(doc));
    root.dictionaryDigest=stored.document.digest;
  }
  const active=h?.currentPmc;
  // Edits autosave before the next packing run. Keep the previous plan tied
  // to its own verified manifest, never to the newly edited pieces.
  if(active!=null && !matchesCargo(active.cargoKey,pmc?.rows)){
    verifyKey(active,true);
    root.previousPlan=fragment('previous-plan',active);
    h.currentPmc=null;
  }
  const currentDigest=active?hash(active):null;
  if(h!==undefined)check(object(h)&&h.version===1,'history version');
  const classification=active?inspectRecord({kind:'pmc',raw:JSON.stringify(active)}).classification:'NO_CURRENT';
  const pieceIds=new Set();
  function settings(host,scope){
    if(!own(host,'config')||host.config===null)return;
    const settings=host.config;check(object(settings),'config');host.config=null;
    for(const key of anchors)if(settings[key]!=null){
      check(object(settings[key]),'anchor');
      for(const [piece_id,spec] of Object.entries(settings[key])){
        check(pieceIds.has(piece_id),'unknown anchor');
        put('anchors',{piece_id,kind:scope+'/'+key,spec});
      }
      settings[key]={};
    }
    put('plan_settings',{scope,settings});
  }
  if(pmc){
    check(pmc.version===1&&array(pmc.rows,'rows').length<=100,'pmc');
    // V51 inputs are editable. Validate the same numeric projection as V51,
    // but store the original strings, blank weights and missing keys untouched.
    const numbers=normalizePmcInput(pmc.rows,pmc.config??{}).rows;
    pmc.rows.forEach((row,ordinal)=>{
      const numeric=numbers[ordinal], validType=k=>['number','string'].includes(typeof row[k]);
      // An empty field during typing is a draft, not a physical piece.
      if((!active||root.previousPlan)&&object(row)&&id(row.id)&&
          ['quantity','length','width','height'].some(k=>row[k]==='')){
        check(validType('quantity'),'draft quantity');
        put('manifest_rows',{row_id:row.id,ordinal,quantity:0,original:row});
        return;
      }
      check(object(row)&&id(row.id)&&validType("quantity")&&Number.isInteger(numeric.quantity)&&numeric.quantity>0&&numeric.quantity<=200,'row');
      check(['length','width','height'].every(k=>validType(k)&&Number.isFinite(numeric[k])&&numeric[k]>0),'dimensions');
      check(numeric.weight==null||(validType('weight')&&Number.isFinite(numeric.weight)&&numeric.weight>0),'weight');
      check(['allowRotation','stackable'].every(k=>row[k]==null||typeof row[k]==='boolean'),'flags');
      check(row.orientationMode==null||ORIENTATION_MODES.includes(row.orientationMode),'orientation');
      const {id:row_id,quantity:rawQuantity,...original}=row;
      const {quantity}=numeric;
      if(typeof rawQuantity==='string') original.quantity=rawQuantity;
      const overrides=original.pieceOrientations;
      if(overrides!=null){
        check(object(overrides)&&Object.entries(overrides).every(([k,v])=>/^[1-9]\d*$/.test(k)&&+k<=200&&ORIENTATION_MODES.includes(v)),'override');
        original.pieceOrientations={...overrides};
      }
      for(let seq=1;seq<=quantity;seq++){
        const piece_id=row_id+':'+seq;
        check(!pieceIds.has(piece_id)&&pieceIds.size<200,'duplicate or excess pieces');
        pieceIds.add(piece_id);
        const attributes={};
        if(overrides&&own(overrides,seq)){
          attributes.override=overrides[seq];delete original.pieceOrientations[seq];
        }
        put('pieces',{piece_id,row_id,seq,attributes});
      }
      put('manifest_rows',{row_id,ordinal,quantity,original});
    });
    settings(pmc,'input');
  }
  if(active!=null&&!root.previousPlan){
    verifyKey(active,true);
    check(pmc&&matchesCargo(active.cargoKey,pmc.rows),'stale current');
    const r=active.result;
    check(object(r)&&object(active.config)&&object(r.config),'result');
    settings(active,'snapshot');settings(r,'result');
    const ref=r.geometryProfile;
    check(object(ref)&&equal(ref,profileRef(ACTIVE_PROFILE)),'profile unverified');
    put('profile_refs',{scope:'current',ordinal:0,config_id,original:ref,profile_id:ref.id,revision:ref.revision,digest:ref.hash});
    delete r.geometryProfile;
    if(r.validationOrigin?.rows){root.originRows=true;delete r.validationOrigin.rows;}
    if(active.manifest){delete active.manifest;root.hasManifest=true}
    const placed=new Set(),pallets=new Map();
    array(r.pallets,'pallets').forEach(({index,...data},ordinal)=>{
      check(Number.isInteger(index)&&index>=0&&!pallets.has(index)&&Array.isArray(data.items),'pallet');
      pallets.set(index,data.items);
      put('pallets',{pallet_index:index,spec:{ordinal,data}});
    });
    array(r.placements,'placements').forEach((b,ordinal)=>{
      const {id:piece_id,palletIndex:pallet_index,...extra}=b;
      check(pieceIds.has(piece_id)&&!placed.has(piece_id)&&pallets.get(pallet_index)?.includes(piece_id),'placement');
      placed.add(piece_id);
      const coords={};
      for(const k of scalarFields){
        check(Number.isFinite(extra[k]),'coordinate');
        coords[k]=extra[k];delete extra[k];
      }
      const orientation={ordinal,extra};
      for(const [key,table,col] of [['supportIds','piece_supports','support_id'],['touchedPallets','pallet_contacts','pallet_index']]){
        if(extra[key]==null)continue;
        const values=array(extra[key],key);
        check(new Set(values).size===values.length,'duplicate link');
        values.forEach((v,ordinal)=>put(table,{piece_id,ordinal,[col]:v}));
        orientation[key]=true;delete extra[key];
      }
      put('placements',{piece_id,pallet_index,...coords,unit:'cm',orientation});
    });
    for(const members of pallets.values())check(new Set(members).size===members.length&&members.every(i=>placed.has(i)),'pallet items');
    for(const key of ['unplaced','held'])if(Array.isArray(r[key])){
      r[key].forEach((value,ordinal)=>{
        check(pieceIds.has(value.id)&&!placed.has(value.id),'disposition');placed.add(value.id);
        put('piece_states',{piece_id:value.id,disposition:key,detail:{ordinal,value}});
      });r[key]=[];
    }
    check(placed.size===pieceIds.size,'missing piece');
    delete r.pallets;delete r.placements;
  }
  if(pmc)delete pmc.rows;
  const aircraftAccess=aircraftMode(a);
  if(a){
    a.cargo.forEach(({id:cargo_id,...data},ordinal)=>{
      if(data.pmc!=null){
        check(object(data.pmc),'aircraft pmc');
        for(const kind of evidence)if(data.pmc[kind]!=null){
          check(object(data.pmc[kind]),'targets');
          for(const [target_slot,value] of Object.entries(data.pmc[kind])){
            put('aircraft_evidence',{cargo_id,target_slot,kind,detail:{ref:fragment(kind,value)}});
          }
          data.pmc[kind]={};
        }
        for(const key of ['items','source'])if(own(data.pmc,key)){
          data.pmc[key]=fragment(key,data.pmc[key]);
        }
      }
      put('aircraft_cargo',{cargo_id,attributes:{ordinal,data}});
    });
    for(const [slot_id,cargo_id] of Object.entries(a.plan))put('slot_assignments',{config_id,slot_id,cargo_id});
    if(own(a,'locked')){
      check(new Set(array(a.locked,'locks')).size===a.locked.length,'duplicate locks');a.locked.forEach((slot_id,ordinal)=>put('slot_locks',{slot_id,config_id,ordinal}));
      a.locked=[];
    }
    delete a.cargo;delete a.plan;
  }
  function link(channel,ordinal,kind,body){
    // Repeated plans share content even if snapshot timestamps differ.
    if(kind==='history-snapshot'){
      body={...body};
      for(const key of ['result','manifest'])if(own(body,key))body[key]=fragment('history-'+key,body[key]);
    }
    const digest=hash(body);
    put('history_entries',{kind,digest,body});
    const event_at=typeof body?.at==='string'&&Number.isFinite(Date.parse(body.at))?new Date(body.at).toISOString():null;
    put('history_links',{channel,ordinal,kind,digest,event_at});
  }
  if(h)for(const k of ['aircraft','pmc'])if(own(h,k)){
    array(h[k],k).forEach((v,i)=>{verifyKey(v);link(k,i,'history-snapshot',v)});
    h[k]=[];
  }
  if(own(payload,'historyArchive'))throw Error('unbound pending archive');
  doc.archive.forEach(({kind,value,...meta},i)=>{
    if(kind==='history-snapshot')verifyKey(value);
    if(kind==='history-snapshot'&&hash(value)===currentDigest)link('archive',i,'current-copy',{currentDigest});
    else link('archive',i,kind,value);
    doc.archive[i]=meta;
  });
  if(payload.recovery)payload.recovery=payload.recovery.map(body=>{
    const entry_id=hash(body);put('recovery_entries',{entry_id,body});return entry_id;
  });
  if(pending!==null){
    check(pending.projectId===project_id&&Object.keys(pending).every(k=>['projectId','historyArchive'].includes(k)),'pending project');
    array(pending.historyArchive,'pending').forEach((v,i)=>{verifyKey(v);link('pending',i,'history-snapshot',v)});
  }
  const metadata={aircraftAccess,classification,format,fingerprint,root:fragment('shell',root),pending:hash(pending)};
  put('plan_revisions',{config_id,metadata});
  return db;
}

// Only typed database rows are accepted here. No source record is available to the decoder.
export function decode(db,project_id,rev){
  for(const key of tables)for(const row of array(db[key],'table')){
    check(row.project_id===project_id&&(shared.has(key)||row.rev===rev),'scope');
  }
  check(db.plan_revisions.length===1&&db.plan_revisions[0].config_id===config_id,'revision');
  const {metadata}=db.plan_revisions[0];
  function fetch(table,kind,digest){
    const found=db[table].find(v=>v.kind===kind&&(v.digest??v.entry_id)===digest);
    check(found&&hash(found.body)===digest,'missing or changed content');
    return structuredClone(found.body);
  }
  const fragment=(kind,digest)=>fetch('fragments',kind,digest);
  const root=fragment('shell',metadata.root);
  const {doc,envelope}=root;
  const {pmc,aircraft:a,optimizationHistory:h}=doc.payload;
  const ordered=(rows,by=v=>v.ordinal)=>[...rows].sort((a,b)=>by(a)-by(b)).map((v,i)=>{
    check(by(v)===i,'order');return v;
  });
  const group=(key,piece_id)=>ordered(db[key].filter(b=>b.piece_id===piece_id));
  if(pmc){
    pmc.rows=ordered(db.manifest_rows).map(({row_id,quantity,original})=>{
      const row={...structuredClone(original),id:row_id,quantity:original.quantity??quantity};
      const all=db.pieces.filter(p=>p.row_id===row_id);
      check(all.length===quantity,'quantity');
      for(const p of all){
        check(p.seq>0&&p.seq<=quantity&&p.piece_id===row_id+':'+p.seq,'piece id');
        if(own(p.attributes,'override'))row.pieceOrientations[p.seq]=p.attributes.override;
      }
      return row;
    });
  }
  if(root.previousPlan){
    check(h?.currentPmc===null,'previous plan');
    h.currentPmc=fragment('previous-plan',root.previousPlan);
    verifyKey(h.currentPmc,true);
    check(!matchesCargo(h.currentPmc.cargoKey,pmc?.rows),'previous manifest');
  }
  const active=h?.currentPmc,r=active?.result;
  for(const s of db.plan_settings){
    const host={input:pmc,snapshot:active,result:r}[s.scope];
    host.config=structuredClone(s.settings);
    for(const key of anchors)if(host.config[key]!=null){
      host.config[key]=Object.fromEntries(db.anchors.filter(x=>x.kind===s.scope+'/'+key).map(x=>[x.piece_id,x.spec]));
    }
  }
  if(active&&!root.previousPlan){
    if(root.originRows)r.validationOrigin.rows=structuredClone(pmc.rows);
    if(root.hasManifest)active.manifest=structuredClone(pmc.rows);
    const [ref]=db.profile_refs;
    check(ref&&ref.profile_id===ref.original.id&&ref.revision===ref.original.revision&&ref.digest===ref.original.hash,'reference');
    r.geometryProfile=ref.original;
    r.pallets=ordered(db.pallets,p=>p.spec.ordinal).map(p=>({...p.spec.data,index:p.pallet_index}));
    r.placements=ordered(db.placements,p=>p.orientation.ordinal).map(p=>{
      check(p.unit==='cm','units');
      const b={...p.orientation.extra,id:p.piece_id,palletIndex:p.pallet_index};
      for(const k of scalarFields)b[k]=p[k];
      if(p.orientation.supportIds)b.supportIds=group('piece_supports',b.id).map(v=>v.support_id);
      if(p.orientation.touchedPallets)b.touchedPallets=group('pallet_contacts',b.id).map(v=>v.pallet_index);
      return b;
    });
    for(const key of ['unplaced','held'])if(Array.isArray(r[key])){
      r[key]=ordered(db.piece_states.filter(v=>v.disposition===key),v=>v.detail.ordinal).map(v=>v.detail.value);
    }
  }
  if(a){
    a.cargo=ordered(db.aircraft_cargo,v=>v.attributes.ordinal).map(({cargo_id,attributes})=>{
      const c={...structuredClone(attributes.data),id:cargo_id};
      if(c.pmc){
        for(const key of ['items','source'])if(own(c.pmc,key))c.pmc[key]=fragment(key,c.pmc[key]);
        for(const k of evidence)if(c.pmc[k]!=null){
          c.pmc[k]=Object.fromEntries(db.aircraft_evidence.filter(t=>t.kind===k&&t.cargo_id===cargo_id)
            .map(t=>[t.target_slot,fragment(k,t.detail.ref)]));
        }
      }
      return c;
    });
    a.plan=Object.fromEntries(db.slot_assignments.map(t=>[t.slot_id,t.cargo_id]));
    if(own(a,'locked'))a.locked=ordered(db.slot_locks).map(t=>t.slot_id);
  }
  const history=channel=>ordered(db.history_links.filter(t=>channel===t.channel)).map(t=>{
    const value=fetch('history_entries',t.kind,t.digest);
    if(t.kind==='current-copy'){
      check(channel==='archive'&&value.currentDigest===hash(active),'archive ref');
      return {kind:'history-snapshot',value:structuredClone(active)};
    }
    if(t.kind==='history-snapshot'){
      for(const key of ['result','manifest'])if(own(value,key))value[key]=fragment('history-'+key,value[key]);
    }
    return {kind:t.kind,value};
  });
  for(const k of ['pmc','aircraft'])if(h&&own(h,k))h[k]=history(k).map(t=>t.value);
  const archive=history('archive');
  check(archive.length===doc.archive.length,'archive size');
  doc.archive=archive.map((t,i)=>({...doc.archive[i],...t}));
  if(doc.payload.recovery)doc.payload.recovery=doc.payload.recovery.map(k=>fetch('recovery_entries',undefined,k));
  const classification=active?inspectRecord({kind:'pmc',raw:JSON.stringify(active)}).classification:'NO_CURRENT';
  check(metadata.classification===classification,'classification changed');
  check(metadata.aircraftAccess===aircraftMode(a),'aircraft access changed');
  const format=metadata.format;
  check(hash({format,envelope,doc})===metadata.fingerprint,'reconstruction mismatch');
  const document=format==='dictionary'?compactJson(keyOrder(doc,fragment('order',root.order))):doc;
  if(format==='dictionary')check(document.digest===root.dictionaryDigest,'dictionary digest');
  const output=format==='flat'?doc.payload:{...envelope,document};
  check(equal(unpack(output),{format,envelope,doc}),'V51 reopen');
  const pending=metadata.pending===hash(null)?null:{projectId:project_id,historyArchive:history('pending').map(v=>v.value)};
  check(hash(pending)===metadata.pending,'pending mismatch');
  return {stored:output,pending};
}
