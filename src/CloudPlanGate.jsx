import {route,navigation,editorPath,projectPath} from './planner-routes.mjs';
import {flushSync} from 'react-dom';
import {FileText,UploadSimple,Plus} from '@phosphor-icons/react';
import {DEFAULT_CONFIG} from './pmc-engine.mjs';
import {projectRequest,rememberedPath} from './project-start.mjs';
import {submitPlan} from './persistence/multipart.mjs';
import {outbox} from './persistence/incremental.mjs';
import {savePilot,resume} from './persistence/pilot.mjs';
import {compactJson,expandJson} from './persistence/compact-json.mjs';
import {readArchive} from './persistence/archive.mjs';
import {withLocalWriteLock} from './persistence/write-lock.mjs';
import {CACHE_SESSION,CACHE_PROJECT,replaceCloudCache,recoverCloudCache,readJson,assertCacheSession,atQuota} from './persistence/local-cache.mjs';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from './App';
import { ProjectActivity } from './ProjectActivity';
import { AccountContext } from './AccountActions.jsx';
import { NewCargoForm } from './NewCargoForm.jsx';
import { CargoNavbar } from './CargoNavbar';
import { PLAN_HISTORY_KEY } from './plan-history.mjs';

const AIRCRAFT_KEY = 'cargo-demo-a330-v1';
const PREVIOUS_AIRCRAFT_KEY = 'cargo-demo-v1';
const PMC_KEY = 'cargo-pmc-v1';
const RECOVERY_KEY = 'cargo-demo-recovery-v1';
const LAST_LIST_KEY = 'cargo-last-open-list';
const OWNER_KEY = 'cargo-cloud-owner-id';
const openError = error => atQuota(error)
  ? 'Bu cihazda yük listesini açmak için yeterli tarayıcı alanı yok. Kayıtlarınızı silmeden başka bir tarayıcıda açabilirsiniz.'
  : error.message;
const EMPTY_PAYLOAD = { version: 1, aircraft: null, pmc: null, recovery: [] };

function readLocalPayload() {
  const read = key => readJson(localStorage,key);
  const aircraft = read(AIRCRAFT_KEY) || read(PREVIOUS_AIRCRAFT_KEY);
  const pmc = read(PMC_KEY);
  const recovery = read(RECOVERY_KEY);
  const history = expandJson(read(PLAN_HISTORY_KEY));
  return aircraft || pmc || recovery || history
    ? { version: 1, aircraft, pmc, recovery: Array.isArray(recovery) ? recovery : [],
      ...(history !== null ? { optimizationHistory:history } : {}) }
    : null;
}

async function clearLocalPlan() {
  await withLocalWriteLock(()=>replaceCloudCache(localStorage,{}));
}

function readLegacyPlan() {
  try { return localStorage.getItem(OWNER_KEY) ? null : readLocalPayload(); }
  catch { return null; }
}

async function hydrateLocalPlan(payload,projectId) {
  return withLocalWriteLock(async()=>{
    const values={};
    for(const [key,value] of [[AIRCRAFT_KEY,payload.aircraft],[PMC_KEY,payload.pmc],[RECOVERY_KEY,payload.recovery],[PLAN_HISTORY_KEY,payload.optimizationHistory]])
      values[key]=value==null?null:JSON.stringify(key===PLAN_HISTORY_KEY?compactJson(value):value);
    values[CACHE_PROJECT]=projectId;
    values[OWNER_KEY]='sites';
    values[CACHE_SESSION]=crypto.randomUUID();
    await replaceCloudCache(localStorage,values);
    return values[CACHE_SESSION];
  });
}

function validPayload(value) {
  return value && typeof value === 'object' && value.version === 1 &&
    (value.aircraft === null || (value.aircraft && typeof value.aircraft === 'object')) &&
    (value.pmc === null || (value.pmc && typeof value.pmc === 'object')) &&
    (value.recovery === undefined || Array.isArray(value.recovery));
}

const timestampFormat=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short'});
function projectTimestamp(value) {
  const date=new Date(value);
  return Number.isFinite(date.getTime())?timestampFormat.format(date):'—';
}

function SimulationNotice() {
  return <footer className="cloud-simulation-note">SİMÜLASYON — Uçuş operasyonları için onaylı değildir. Gerçek yükleme için onaylı uçak ve operatör limitleri gerekir.</footer>;
}

function saveBody(payload,expected,projectId) {
  const historyArchive=readArchive(localStorage).filter(r=>r.kind==='history-snapshot'&&r.projectId===projectId).map(r=>JSON.parse(r.raw));
  const body={payload,...(expected!==undefined?{expected}:{}),...(historyArchive.length?{historyArchive}:{})};
  const packed=compactJson(body);
  return packed?.format==='cargo-json-dictionary'?{packed}:body;
}

// The editor uses the existing local working copy. Only explicit saves publish it.
const workingKeys=[AIRCRAFT_KEY,PREVIOUS_AIRCRAFT_KEY,PMC_KEY,RECOVERY_KEY,PLAN_HISTORY_KEY];
const workingCopy=()=>workingKeys.map(key=>localStorage.getItem(key));

function LeaveDialog({confirm,cancel,busy,message}) {
  const ref=useRef(null);
  useEffect(()=>{
    const node=ref.current;
    if(node.showModal)node.showModal();else node.setAttribute('open','');
    return ()=>node.close?.();
  },[]);
  return <dialog className="dialog save-choice" ref={ref} aria-labelledby="save-title"
    onCancel={e=>{e.preventDefault();if(!busy)cancel()}}>
    <h2 id="save-title"><FileText size={29} aria-hidden="true"/>Değişiklikler kaydedilsin mi?</h2>
    <p>Kaydetmeden çıkarsanız son değişiklikleriniz silinecek.</p>
    {message&&<p role="alert">{message}</p>}
    <div className="save-actions">
      <button disabled={busy} className="save-cancel" onClick={cancel}>Vazgeç</button>
      <button disabled={busy} className="save-skip" onClick={()=>confirm(false)}>Kaydetmeden devam et</button>
      <button disabled={busy} className="primary" onClick={()=>confirm(true)}>Kaydet</button>
    </div>
  </dialog>;
}

export function CloudPlanGate({independent=false,startup=null}={}) {
  const [nav]=useState(navigation);
  const [routeMode,setRouteMode]=useState('pmc');
  const firstRead=useRef(startup);
  const [legacyPlan, setLegacyPlan] = useState(readLegacyPlan);
  const projectRef = useRef(null);
  const account=React.useContext(AccountContext);
  const baseline=useRef(null);
  const localErrors=useRef(new Set());
  const bypassWarning=useRef(false);
  const [choice,setChoice]=useState(null);
  const [choiceError,setChoiceError]=useState('');
  const [departing,setDeparting]=useState(false);
  const draftDestination=useRef(null);
  const manualSession=useRef(null);
  const picker=useRef(null);
  const changed=useCallback(()=>!!baseline.current&&(localErrors.current.size>0||workingKeys.some((key,i)=>localStorage.getItem(key)!==baseline.current[i])),[]);
  const saveInFlight = useRef(null);
  const leaving = useRef(false);
  const [view, setView] = useState('loading');
  const [projects, setProjects] = useState([]);
  const [activeProject, setActiveProject] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [renameDraft, setRenameDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncState, setSyncState] = useState('saved');

  const showProjectList = useCallback(async (signal, home = false, clear = false) => {
    setError(''); setView('loading');
    let listsAvailable=false;
    try {
      const warm=firstRead.current;
      firstRead.current=null;
      // Fetch the index after the user has chosen how to leave the editor.
      // Do not render it until local storage has been safely cleared.
      const pending=clear?projectRequest('',{signal}):null;
      pending?.catch(()=>{});
      if(clear)await clearLocalPlan();
      await withLocalWriteLock(()=>recoverCloudCache(localStorage));
      if(signal?.aborted)return;
      const direct = home && new URLSearchParams(window.location.search).get('pilot')==='02h';
      const path=direct?'?pilot=02h':'';
      const initial=home&&warm&&!direct?await warm.take():null;
      if(signal?.aborted)return;
      if(initial?.error&&initial.error.status===401)throw initial.error;
      if(initial?.path && initial.path===rememberedPath(localStorage) &&
          initial.data?.id===initial.path.slice(1) && !readLegacyPlan()){
        try{
          await activateProject(initial.data);
          return;
        }catch(error){
          if(!atQuota(error))throw error;
          const result=await projectRequest('',{signal});
          if(signal?.aborted)return;
          setProjects(result.projects);
          listsAvailable=true;
          throw error;
        }
      }
      if(initial?.path===''&&initial.error)throw initial.error;
      const { projects: items } = initial?.path===''?initial.data:await (pending??projectRequest(path,{signal}));
      if (signal?.aborted) return;
      setProjects(items);
      listsAvailable=true;
      if (home) {
        if(direct&&!items.length)throw new Error('Deneme listesi bulunamadı.');
        const draft = readLegacyPlan();
        const lastId = localStorage.getItem(LAST_LIST_KEY);
        const selected = items.find(item => item.id === lastId) ?? items[0];
        if (selected && !draft) {
          const data = await projectRequest('/' + selected.id, { signal });
          if (!signal?.aborted) await activateProject(data);
        } else {
          if (!draft) await clearLocalPlan();
          baseline.current=workingCopy();
          setView('draft');
        }
      } else {
        setView('projects');
      }
    } catch (listError) {
      if (signal?.aborted) return;
      setError(openError(listError));
      if(listsAvailable&&atQuota(listError))nav.write('/yuk-listeleri',true);
      setView(listError.status === 401 ? 'sign-in' : listsAvailable && atQuota(listError) ? 'projects' : 'load-error');
    }
  }, []);

  function modal(parent){
    if(account?.member?.role!=='admin'||!account.showAdmin)return false;
    account.showAdmin(()=>{
      account.hideAdmin();
      if(window.history.state?.modal)window.history.back();
      else nav.write(parent,true,projectRef.current?.id);
    });
    return true;
  }

  function changeMode(mode,home=false){
    const id=projectRef.current?.id;
    const path=home&&!manualSession.current?'/':editorPath(mode,id,!!manualSession.current);
    nav.write(path,false,id);
    setRouteMode(mode);
  }

  async function loadRoute(to,signal,clear=false){
    setShowCreate(false);setRenameDraft(null);setRouteMode(to.mode??'pmc');
    if(to.kind==='list')return showProjectList(signal,false,clear);
    if(clear&&to.kind==='home'){setView('loading');await clearLocalPlan();}
    if(signal?.aborted)return;
    if(to.kind==='draft'){if(clear)setView('loading');return blankList(true);}
    if(to.kind==='project')return openProject(to,true,signal);
    await showProjectList(signal,true);
    if(signal?.aborted)return;
    if(to.kind==='admin'&&!modal('/'))nav.write('/',true,projectRef.current?.id);
  }

  useEffect(()=>{
    const controller=new AbortController();
    const to=route();
    nav.write(to.path,true);
    void loadRoute(to,controller.signal);
    return ()=>controller.abort();
  },[nav]);

  React.useLayoutEffect(()=>{
    if(view==='ready'&&activeProject&&route(nav.path).kind==='home')
      nav.write(nav.path,true,activeProject.id);
  },[view,activeProject?.id,nav]);

  React.useLayoutEffect(()=>nav.listen(move=>{
    const {to,accept,undo}=move;
    if(busy||leaving.current||choice||draftDestination.current||view==='loading'||view==='loading-project'){
      undo();return;
    }
    if(to.kind==='admin'&&modal(nav.path)){accept();return}
    account?.hideAdmin?.();
    const editor=view==='ready'||view==='draft';
    const same=editor&&(
      (to.kind==='project'&&to.id===activeProject?.id)||
      (to.kind==='draft'&&manualSession.current)||
      (to.kind==='home'&&!manualSession.current&&!to.id)
    );
    if(same){accept();setRouteMode(to.mode??'pmc');return}
    if(editor){void requestExit(move);return}
    accept();
    void loadRoute(to);
  }));

  useEffect(() => {
    if (view !== 'projects' || busy) return;
    let request;
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible' || request) return;
      const controller = new AbortController();
      request = controller;
      try {
        const data = await projectRequest('', { signal: controller.signal });
        if (!controller.signal.aborted) setProjects(data.projects);
      } catch {
        // Preserve the visible projects on a transient refresh failure.
      } finally { request = null; }
    }, 15000);
    return () => { clearInterval(timer); request?.abort(); };
  }, [view, busy]);

  async function activateProject(data) {
    if(data.pilot) data=await resume(data,window.sessionStorage,projectRequest);
    if (!validPayload(data.payload)) throw new Error('Yük listesinin veri biçimi tanınmıyor.');
    const session=await hydrateLocalPlan(data.payload,data.id);
    if(new URLSearchParams(window.location.search).get('pilot')!=='02h'&&localStorage.getItem(LAST_LIST_KEY)!==data.id){
      // This is only a navigation preference. A full store after a verified
      // commit must not prevent the user from reaching the open list.
      try{localStorage.setItem(LAST_LIST_KEY,data.id);}catch(error){if(!atQuota(error))throw error;}
    }
    projectRef.current = { id: data.id, updatedAt: data.updated_at, canEdit: data.can_edit === true, session, pilot:data.pilot, basePayload:data.payload };
    setRenameDraft(null);
    localErrors.current.clear();
    baseline.current=workingCopy();
    setShowCreate(false);
    setActiveProject(data);
    setSyncState('saved');
    setView('ready');
  }

  async function openProject(project,fromRoute=false,signal) {
    setBusy(true); setError(''); setView('loading-project');
    try {
      const data=await projectRequest('/'+project.id,{signal});
      if(signal?.aborted)return;
      if(data.id!==project.id)throw Error('Liste kimliği eşleşmedi.');
      await activateProject(data);
      if(!fromRoute){setRouteMode('pmc');nav.write(projectPath(data.id),false,data.id);}
    } catch (loadError) {
      if(signal?.aborted)return;
      if(fromRoute){
        nav.write('/yuk-listeleri',true);
        await showProjectList(signal);
        if(signal?.aborted)return;
        setError(openError(loadError));return;
      }
      setError(openError(loadError));
      setView('projects');
    } finally {
      setBusy(false);
    }
  }

  const savePlan = useCallback(async () => {
    const project = projectRef.current;
    if (!project) return false;
    if (!project.canEdit) return true;
    if (saveInFlight.current) return saveInFlight.current;

    async function saveLatest() {
      setSyncState('saving');
      let snapshot;
      const payload = await withLocalWriteLock(()=>{
        if(localErrors.current.size)throw Error("Yerel değişiklikler hazır değil.");
        assertCacheSession(localStorage,project.session);
        snapshot=workingCopy();
        return {...project.basePayload,...(readLocalPayload() || EMPTY_PAYLOAD)};
      });

      if(project.pilot){
        const guard=()=>assertCacheSession(localStorage,project.session);
        const pending=await withLocalWriteLock(()=>{
          guard();
          return readArchive(localStorage).filter(r=>r.kind==='history-snapshot'&&r.projectId===project.id).map(r=>JSON.parse(r.raw));
        });
        await savePilot(project,payload,pending,window.sessionStorage,projectRequest,guard);
      } else {
        const body=await withLocalWriteLock(()=>{assertCacheSession(localStorage,project.session);return saveBody(payload,project.updatedAt,project.id);});
        if(new TextEncoder().encode(JSON.stringify(body)).length>2_000_000)throw new Error('Kayıt istek sınırını aşıyor. Yerel plan korundu.');
        const data = await projectRequest('/' + project.id, {
          method: 'PATCH', body,
        });
        project.updatedAt = data.updated_at;
        assertCacheSession(localStorage,project.session);
      }
      baseline.current=snapshot;
      setSyncState(changed()?'dirty':'saved');
      return true;
    }

    saveInFlight.current = saveLatest().catch(saveError => {
      setSyncState(([404, 409].includes(saveError.status)||saveError.code==='STALE') ? 'conflict' : 'error');
      return false;
    }).finally(() => { saveInFlight.current = null; });
    return saveInFlight.current;
  }, [changed]);

  useEffect(()=>{
    if(view!=='draft'&&(view!=='ready'||!activeProject?.can_edit))return;
    const update=event=>{
      if(event.detail?.key){
        if(event.detail.failed)localErrors.current.add(event.detail.key);
        else localErrors.current.delete(event.detail.key);
      }
      setSyncState(old=>old==='conflict'||old==='saving'?old:changed()?'dirty':'saved');
    };
    const warn=e=>{
      if(bypassWarning.current||!changed())return;
      e.preventDefault();
      e.returnValue=true;
    };
    window.addEventListener('cargo:local-plan-change',update);
    window.addEventListener('beforeunload',warn);
    return ()=>{
      window.removeEventListener('cargo:local-plan-change',update);
      window.removeEventListener('beforeunload',warn);
    };
  },[view,activeProject?.can_edit,changed]);

  useEffect(() => {
    if (view !== 'ready' || !activeProject?.id) return;
    let request;
    let stopped = false;
    const refresh = async () => {
      const project = projectRef.current;
      if (stopped || request || !project || document.visibilityState !== 'visible') return;
      const expected = project.updatedAt;
      const controller = new AbortController();
      request = controller;
      try {
        const data = await projectRequest('/' + project.id + '?presence', { method: 'POST', signal: controller.signal });
        if (stopped || projectRef.current !== project) return;
        if (!saveInFlight.current && project.updatedAt === expected && data.updated_at !== expected) {
          setSyncState('conflict');
        }
      } catch (pollError) {
        if (stopped || projectRef.current !== project) return;
        if (pollError.status === 404 && !project.canEdit) {
          projectRef.current = null;
          setActiveProject(null);
          await clearLocalPlan();
          nav.write('/yuk-listeleri',true);
          void showProjectList();
        } else if (pollError.status === 404) setSyncState('conflict');
      } finally {
        request = null;
      }
    };
    void refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      request?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [view, activeProject?.id, showProjectList]);

  async function blankList(fromRoute=false){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const blank={...EMPTY_PAYLOAD,aircraft:{cargo:[],plan:{},locked:[]},
        pmc:{version:1,rows:[],config:{...DEFAULT_CONFIG}}};
      manualSession.current=await hydrateLocalPlan(blank,null);
      if(fromRoute!==true){nav.write('/yeni-yuk');setRouteMode('pmc');}
      localErrors.current.clear();
      baseline.current=workingCopy();
      draftDestination.current=null;
      setRenameDraft(null);setShowCreate(false);setDraftName('');setView('draft');
    }catch(e){if(fromRoute===true){nav.write('/yuk-listeleri',true);await showProjectList();}setError(openError(e));}
    finally{setBusy(false);}
  }

  useEffect(()=>{
    if(view==='draft'&&manualSession.current&&routeMode==='pmc')
      document.querySelector('.pmc-input-panel')?.scrollIntoView?.({block:'start'});
  },[view]);

  function importFile(){
    if(!showCreate)flushSync(()=>{
      setRenameDraft(null);setError('');setDraftName('');setShowCreate(true);
    });
    if(!picker.current?.disabled)picker.current?.click();
  }

  async function createProject(name, payload = EMPTY_PAYLOAD) {
    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 80 || busy) return;
    setBusy(true); setError('');
    try {
      const project = await submitPlan(projectRequest,'','POST',{ name: cleanName, ...saveBody(payload,undefined,null) });
      await activateProject(project);
      setShowCreate(false); setDraftName('');
      if (payload !== EMPTY_PAYLOAD&&!manualSession.current) setLegacyPlan(null);
      manualSession.current=null;
      const destination=draftDestination.current;
      draftDestination.current=null;
      if(destination)await finishExit(destination,true);
      else nav.write(routeMode==='aircraft'?editorPath('aircraft',project.id,false):projectPath(project.id),view==='draft',project.id);
    } catch (createError) {
      setError(createError.message);
    } finally {
      setBusy(false);
    }
  }

  async function renameProject(project) {
    if (!renameDraft || renameDraft.id !== project.id || busy) return;
    const name = renameDraft.name.trim();
    if (!name || name === project.name || name.length > 80) return;
    setBusy(true); setError('');
    try {
      const renamed = await projectRequest('/' + project.id, { method: 'PATCH', body: { name } });
      setProjects(previous => [renamed, ...previous.filter(item => item.id !== project.id)]);
      setRenameDraft(null);
    } catch (renameError) {
      setError(renameError.message);
    } finally {
      setBusy(false);
    }
  }

  function editProjectName(project) {
    setShowCreate(false);
    setError('');
    setRenameDraft({ id: project.id, name: project.name });
  }

  async function deleteProject(project) {
    if (busy || !window.confirm(`“${project.name}” yük listesi kalıcı olarak silinsin mi?`)) return;
    setBusy(true); setError('');
    try {
      await projectRequest('/' + project.id, { method: 'DELETE' });
      setProjects(previous => previous.filter(item => item.id !== project.id));
    } catch (deleteError) {
      setError(deleteError.message);
    } finally {
      setBusy(false);
    }
  }

  async function finishExit(action,approved){
    if(action==='logout'){
      bypassWarning.current=true;
      try{if(!await account.leave(approved))bypassWarning.current=false;}
      catch(e){bypassWarning.current=false;throw e;}
      return;
    }
    if(action==='reload'){await openProject(activeProject,true);return;}
    baseline.current=null;
    projectRef.current=null;
    setActiveProject(null);
    if(typeof action==='object'){
      action.accept();
      await loadRoute(action.to,undefined,true);
      return;
    }
    nav.write('/yuk-listeleri');
    await showProjectList(undefined,false,true);
  }

  async function requestExit(action,save){
    if(leaving.current)return;
    leaving.current=true;
    setDeparting(true);
    setChoiceError('');
    try{
      if(saveInFlight.current)await saveInFlight.current;
      const editable=view==='draft'||activeProject?.can_edit;
      // Drain queued editor writes before checking a fast edit followed by exit.
      if(editable)await withLocalWriteLock(()=>{});
      if(editable&&changed()){
        if(save===undefined){setChoice(action);return;}
        if(save){
          if(localErrors.current.size){setChoiceError('Yerel değişiklikler okunamadı. Liste açık kaldı.');return;}
          if(view==='draft'){
            draftDestination.current=action;
            setChoice(null);setDraftName('');setError('');setShowCreate(true);return;
          }
          if(!await savePlan()||changed()){
            setChoiceError('Kayıt tamamlanamadı. Düzenlemeleriniz açık kaldı. Bağlantıyı ve plan sürümünü kontrol edin.');
            return;
          }
        }else if(view==='draft'&&!manualSession.current){
          const values=Object.fromEntries(workingKeys.map((k,i)=>[k,baseline.current[i]]));
          await withLocalWriteLock(()=>replaceCloudCache(localStorage,values));
          setLegacyPlan(readLocalPayload());
        }else if(projectRef.current?.pilot){
          const queue=outbox(window.sessionStorage,projectRef.current.id,'pilot-v1');
          const pending=queue.pending();
          if(pending)queue.preserve(pending);
        }
      }
      if(view==='draft'&&manualSession.current){
        await withLocalWriteLock(async()=>{
          assertCacheSession(localStorage,manualSession.current);
          await replaceCloudCache(localStorage,{});
        });
        manualSession.current=null;
        baseline.current=null;
        setChoice(null);
        if(action==='list'){nav.write('/yuk-listeleri');await showProjectList();return;}
      }
      setChoice(null);
      if(view==='draft'&&action==='list'){
        setLegacyPlan(readLocalPayload());setShowCreate(false);nav.write('/yuk-listeleri');
        await showProjectList();return;
      }
      await finishExit(action,save!==undefined);
    }catch{
      setChoice(action);
      setChoiceError('İşlem tamamlanamadı. Düzenlemeleriniz açık kaldı.');
    }finally{leaving.current=false;setDeparting(false);}
  }
  const goToProjects=()=>requestExit('list');
  const reloadCloudProject=()=>requestExit('reload');
  const editorAccount=account?{...account,openAdmin:()=>{
    if(modal(nav.path)){
      nav.write('/admin');
      window.history.replaceState({...window.history.state,modal:true},'');
    }
  },leave:()=>requestExit('logout')}:null;
  const prompt=choice&&<LeaveDialog message={choiceError} busy={departing}
    confirm={save=>requestExit(choice,save)} cancel={()=>{choice.undo?.();setChoice(null)}}/>;

  if (view === 'draft') {
    return <AccountContext.Provider value={editorAccount}>{prompt}
      <App routeMode={routeMode} onMode={changeMode} key="draft" cloudProjectName="Taslak" syncState="draft" onGoProjects={goToProjects}
        onSaveProject={() => { setError(''); setDraftName(''); setShowCreate(true); }}/>
      {showCreate && <div className="overlay"><form className="dialog" role="dialog" aria-modal="true"
        aria-label="Yük listesini kaydet" onSubmit={event => {
          event.preventDefault();
          if(localErrors.current.size){setError('Yerel değişiklikler okunamadı. Liste açık kaldı.');return;}
          if(manualSession.current){
            try{assertCacheSession(localStorage,manualSession.current);}
            catch(e){setError(e.message);return;}
          }
          void createProject(draftName.trim() || 'Yeni yük listesi · '+new Date().toLocaleString('tr-TR'), readLocalPayload() ?? EMPTY_PAYLOAD);
        }}>
        <h2>Yük listesini kaydet</h2>
        <label>Liste adı (isteğe bağlı)<input autoFocus maxLength={80} value={draftName}
          onChange={event => setDraftName(event.target.value)}/></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>Kaydet</button>
        <button type="button" disabled={busy} onClick={() => {draftDestination.current?.undo?.();draftDestination.current=null;setShowCreate(false)}}>Vazgeç</button>
      </form></div>}
    </AccountContext.Provider>;
  }

  if (view === 'ready' && activeProject) {
    const membersPath = '/' + activeProject.id + '?members';
    const panel = activeProject.can_edit && <ProjectActivity
      requestMembers={(action, email) => projectRequest(membersPath, action ? { method: 'POST', body: { action, email } } : {})}/>;
    return <AccountContext.Provider value={editorAccount}>{prompt}<App routeMode={routeMode} onMode={changeMode} cloudProjectId={activeProject.id} cloudProjectName={activeProject.name} syncState={syncState} viewOnly={!activeProject.can_edit} activityPanel={panel}
      onReloadCloud={reloadCloudProject} onGoProjects={goToProjects} onSaveProject={savePlan}/></AccountContext.Provider>;
  }

  if (view === 'loading' || view === 'loading-project') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>{view === 'loading' ? 'Yük listeleri yükleniyor' : 'Yük listesi açılıyor'}</h1>
    </section><SimulationNotice/></main>;
  }

  if (view === 'sign-in') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>Yük listelerinize erişmek için giriş yapın</h1>
      {independent?<button className="primary" onClick={()=>window.location.reload()}>Tekrar giriş yap</button>:<a className="primary" href="/signin-with-chatgpt?return_to=%2F" target="_top">ChatGPT ile devam et</a>}
    </section><SimulationNotice/></main>;
  }

  if (view === 'load-error') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>Yük listeleri alınamadı</h1><p className="cloud-error">{error}</p>
      <button className="primary" onClick={() => loadRoute(route(nav.path))}>Yeniden dene</button>
    </section><SimulationNotice/></main>;
  }

  return <main className="projects-page"><CargoNavbar listPage busy={busy} onHome={() => { setShowCreate(false); setRenameDraft(null);nav.write('/');setRouteMode('pmc'); void showProjectList(undefined, true); }}/>
    <h1 className="cargo-visually-hidden">Yük listesi</h1>
    {error && <p className="cloud-error" role="alert">{error}</p>}
    <section className="projects-toolbar"><h2>Kayıtlı yük listeleri</h2>
      <div className="list-actions">
        <button type="button" className="primary create-project-button" disabled={busy} onClick={blankList}><Plus size={17} aria-hidden="true"/>Yeni yük listesi</button>
        <span className="list-divider" aria-hidden="true"/>
        <button type="button" className="list-import" disabled={busy} onClick={importFile}><UploadSimple weight="bold" size={19} aria-hidden="true"/>Dosyadan içe aktar</button>
      </div>
    </section>
    {showCreate && <NewCargoForm picker={picker} name={draftName} setName={setDraftName} busy={busy} onCreate={createProject} onCancel={()=>setShowCreate(false)}/>}
    {legacyPlan && <div className="legacy-import"><div><b>Bu cihazda kaydedilmiş eski bir plan var</b><small>İsterseniz bunu özel bir yük listesi olarak hesabınıza aktarabilirsiniz.</small></div><button className="cloud-secondary" disabled={busy} onClick={() => createProject('Bu cihazdaki plan', legacyPlan)}>Bu cihazdaki planı kaydet</button></div>}
    {projects.length ? <div className="project-list">{projects.map(project => {
      const editing = renameDraft?.id === project.id;
      return <article className={editing ? 'project-card project-card-editing' : 'project-card'} key={project.id}>
        {!editing && <button className="project-open" type="button" aria-label={`${project.name} yük listesini aç`}
          disabled={busy} onClick={() => openProject(project)}/>}
        <div className="project-card-icon" aria-hidden="true">✈</div>
        <div className="project-card-info">
          <h3 title={project.name}>{project.name}</h3>
          <p>Son güncelleme: {projectTimestamp(project.updated_at)}</p>
        </div>
        {editing ? <form className="create-project-form project-rename-form" onSubmit={event => {
          event.preventDefault();
          void renameProject(project);
        }}>
          <label>Yeni liste adı<input autoFocus maxLength={80} required disabled={busy} value={renameDraft.name}
            onChange={event => setRenameDraft({ id: project.id, name: event.target.value })}/></label>
          <button className="primary" type="submit" disabled={busy || !renameDraft.name.trim() || renameDraft.name.trim() === project.name}>
            {busy ? 'Kaydediliyor…' : 'Adı kaydet'}
          </button>
          <button className="text-btn" type="button" disabled={busy} onClick={() => { setRenameDraft(null); setError(''); }}>Vazgeç</button>
        </form> : project.can_edit && <div className="project-actions">
          <button type="button" className="project-action" aria-label={`Yeniden adlandır · ${project.name}`}
            disabled={busy} onClick={()=>editProjectName(project)}>Yeniden adlandır</button>
          <button type="button" className="project-delete" aria-label={`${project.name} yük listesini sil`} disabled={busy} onClick={() => deleteProject(project)}>Sil</button>
        </div>}
      </article>;
    })}</div> : <section className="projects-empty"><div>📦</div><h2>Henüz kayıtlı yük listesi yok</h2><p>Bir paletleme çalışması başlatıp kaydedin. Sonraki girişlerinizde bu listede bulacaksınız.</p><button className="primary" disabled={busy} onClick={blankList}>İlk yük listesini oluştur</button></section>}
    <footer className="projects-footer">SİMÜLASYON — Uçuş operasyonları için onaylı değildir. Gerçek yükleme için onaylı uçak ve operatör limitleri gerekir.</footer>
  </main>;
}
