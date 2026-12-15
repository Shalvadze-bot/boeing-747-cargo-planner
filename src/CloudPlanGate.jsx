import {submitPlan} from './persistence/multipart.mjs';
import {savePilot,resume} from './persistence/pilot.mjs';
import {compactJson,expandJson} from './persistence/compact-json.mjs';
import {readArchive} from './persistence/archive.mjs';
import {withLocalWriteLock} from './persistence/write-lock.mjs';
import {CACHE_SESSION,CACHE_PROJECT,replaceCloudCache,recoverCache,readJson,assertCacheSession} from './persistence/local-cache.mjs';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from './App';
import { ProjectActivity } from './ProjectActivity';
import { CargoNavbar } from './CargoNavbar';
import { PLAN_HISTORY_KEY } from './plan-history.mjs';

const AIRCRAFT_KEY = 'cargo-demo-a330-v1';
const PREVIOUS_AIRCRAFT_KEY = 'cargo-demo-v1';
const PMC_KEY = 'cargo-pmc-v1';
const RECOVERY_KEY = 'cargo-demo-recovery-v1';
const LAST_LIST_KEY = 'cargo-last-open-list';
const OWNER_KEY = 'cargo-cloud-owner-id';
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

function projectTimestamp(value) {
  return new Date(value).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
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

const pagesMode = import.meta.env?.BASE_URL === '/boeing-747-cargo-planner/';
async function projectRequest(path = '', { method = 'GET', body, signal } = {}) {
  if (pagesMode) return (await import('./pages-projects.mjs')).pagesRequest(path,{method,body,signal});
  const response = await fetch('/api/projects' + path, {
    method, signal, cache: 'no-store',
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const isJson = response.headers.get('Content-Type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok || !isJson) {
    const error = new Error(data?.error || 'Yük listelerine bağlanılamadı.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export function CloudPlanGate() {
  const [legacyPlan, setLegacyPlan] = useState(readLegacyPlan);
  const projectRef = useRef(null);
  const changeTimer = useRef(null);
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

  const showProjectList = useCallback(async (signal, home = false) => {
    setError(''); setView('loading');
    try {
      await withLocalWriteLock(()=>recoverCache(localStorage));
      if (home && pagesMode && location.hash.startsWith('#load=')) {
        const {openSharedList} = await import('./shared-list.mjs');
        const selected = await openSharedList(signal, readLegacyPlan(), projectRequest);
        if (signal?.aborted) return;
        await activateProject(selected);
        history.replaceState(null, '', location.pathname);
        return;
      }
      const direct = home && new URLSearchParams(window.location.search).get('pilot')==='02h';
      const { projects: items } = await projectRequest(direct?'?pilot=02h':'', { signal });
      if (signal?.aborted) return;
      setProjects(items);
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
          setView('draft');
        }
      } else {
        setView('projects');
      }
    } catch (listError) {
      if (signal?.aborted) return;
      setError(listError.message);
      setView(listError.status === 401 ? 'sign-in' : 'load-error');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void showProjectList(controller.signal, true);
    return () => controller.abort();
  }, [showProjectList]);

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
    if(new URLSearchParams(window.location.search).get('pilot')!=='02h')localStorage.setItem(LAST_LIST_KEY, data.id);
    projectRef.current = { id: data.id, updatedAt: data.updated_at, canEdit: data.can_edit === true, session, pilot:data.pilot, basePayload:data.payload };
    setRenameDraft(null);
    setActiveProject(data);
    setSyncState('saved');
    setView('ready');
  }

  async function openProject(project) {
    setBusy(true); setError(''); setView('loading-project');
    try {
      await activateProject(await projectRequest('/' + project.id));
    } catch (loadError) {
      setError(loadError.message);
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
      let serialized;
      do {
        const payload = await withLocalWriteLock(()=>{
          assertCacheSession(localStorage,project.session);
          return {...project.basePayload,...(readLocalPayload() || EMPTY_PAYLOAD)};
        });
        serialized = JSON.stringify(payload);
        if(project.pilot){
          const guard=()=>assertCacheSession(localStorage,project.session);
          const pending=await withLocalWriteLock(()=>{
            guard();
            return readArchive(localStorage).filter(r=>r.kind==='history-snapshot'&&r.projectId===project.id).map(r=>JSON.parse(r.raw));
          });
          await savePilot(project,payload,pending,window.sessionStorage,projectRequest,guard);
          continue;
        }
        const body=await withLocalWriteLock(()=>{assertCacheSession(localStorage,project.session);return saveBody(payload,project.updatedAt,project.id);});
        if(new TextEncoder().encode(JSON.stringify(body)).length>2_000_000)throw new Error('Kayıt istek sınırını aşıyor. Yerel plan korundu.');
        const data = await projectRequest('/' + project.id, {
          method: 'PATCH', body,
        });
        project.updatedAt = data.updated_at;
        assertCacheSession(localStorage,project.session);
      } while (JSON.stringify({...project.basePayload,...(readLocalPayload() || EMPTY_PAYLOAD)}) !== serialized);
      setSyncState('saved');
      return true;
    }

    saveInFlight.current = saveLatest().catch(saveError => {
      setSyncState(([404, 409].includes(saveError.status)||saveError.code==='STALE') ? 'conflict' : 'error');
      return false;
    }).finally(() => { saveInFlight.current = null; });
    return saveInFlight.current;
  }, []);

  useEffect(() => {
    if (view !== 'ready' || !activeProject?.can_edit) return;
    const schedule = () => {
      clearTimeout(changeTimer.current);
      changeTimer.current = setTimeout(() => {
        if (projectRef.current && !leaving.current) void savePlan();
      }, 700);
    };
    window.addEventListener('cargo:local-plan-change', schedule);
    return () => {
      window.removeEventListener('cargo:local-plan-change', schedule);
      clearTimeout(changeTimer.current);
    };
  }, [view, activeProject?.can_edit, savePlan]);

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

  async function createProject(name, payload = EMPTY_PAYLOAD) {
    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 80 || busy) return;
    setBusy(true); setError('');
    try {
      const project = pagesMode ? await projectRequest('',{method:'POST',body:{name:cleanName,payload}})
        : await submitPlan(projectRequest,'','POST',{ name: cleanName, ...saveBody(payload,undefined,null) });
      await activateProject(project);
      setShowCreate(false); setDraftName('');
      if (payload !== EMPTY_PAYLOAD) setLegacyPlan(null);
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

  async function goToProjects() {
    if (leaving.current) return;
    leaving.current = true;
    clearTimeout(changeTimer.current);
    try {
      if (!(await savePlan())) return;
      projectRef.current = null;
      setActiveProject(null);
      await clearLocalPlan();
      await showProjectList();
    } finally {
      leaving.current = false;
    }
  }

  async function reloadCloudProject() {
    if (!activeProject || saveInFlight.current) return;
    await openProject(activeProject);
  }

  async function leaveDraft() {
    setLegacyPlan(readLocalPayload());
    setShowCreate(false);
    await showProjectList();
  }

  if (view === 'draft') {
    return <>
      <App key="draft" cloudProjectName="Taslak" syncState="draft" onGoProjects={leaveDraft}
        onSaveProject={() => { setError(''); setDraftName(''); setShowCreate(true); }}/>
      {showCreate && <div className="overlay"><form className="dialog" role="dialog" aria-modal="true"
        aria-label="Yük listesini kaydet" onSubmit={event => {
          event.preventDefault();
          void createProject(draftName, readLocalPayload() ?? EMPTY_PAYLOAD);
        }}>
        <h2>Yük listesini kaydet</h2>
        <label>Liste adı<input autoFocus required maxLength={80} value={draftName}
          onChange={event => setDraftName(event.target.value)}/></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || !draftName.trim()}>Kaydet</button>
        <button type="button" disabled={busy} onClick={() => setShowCreate(false)}>Vazgeç</button>
      </form></div>}
    </>;
  }

  if (view === 'ready' && activeProject) {
    const membersPath = '/' + activeProject.id + '?members';
    const panel = !pagesMode && activeProject.can_edit && <ProjectActivity
      requestMembers={(action, email) => projectRequest(membersPath, action ? { method: 'POST', body: { action, email } } : {})}/>;
    return <App cloudProjectId={pagesMode ? undefined : activeProject.id} cloudProjectName={activeProject.name} syncState={syncState} viewOnly={!activeProject.can_edit} activityPanel={panel}
      onReloadCloud={reloadCloudProject} onGoProjects={goToProjects} onSaveProject={savePlan}/>;
  }

  if (view === 'loading' || view === 'loading-project') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>{view === 'loading' ? 'Yük listeleri yükleniyor' : 'Yük listesi açılıyor'}</h1>
    </section><SimulationNotice/></main>;
  }

  if (view === 'sign-in') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>Yük listelerinize erişmek için giriş yapın</h1>
      <a className="primary" href="/signin-with-chatgpt?return_to=%2F" target="_top">ChatGPT ile devam et</a>
    </section><SimulationNotice/></main>;
  }

  if (view === 'load-error') {
    return <main className="cloud-gate"><section className="cloud-card">
      <h1>Yük listeleri alınamadı</h1><p className="cloud-error">{error}</p>
      <button className="primary" onClick={() => showProjectList(undefined, true)}>Yeniden dene</button>
    </section><SimulationNotice/></main>;
  }

  return <main className="projects-page"><CargoNavbar listPage busy={busy} onHome={() => { setShowCreate(false); setRenameDraft(null); void showProjectList(undefined, true); }}/>
    <h1 className="cargo-visually-hidden">Yük listesi</h1>
    {error && <p className="cloud-error" role="alert">{error}</p>}
    <section className="projects-toolbar"><div><h2>{pagesMode ? 'Bu tarayıcıdaki yük listeleri' : 'Kayıtlı yük listeleri'}</h2><p>Bir liste seçerek yükleri ve kaydedilmiş yerleşimi açın.</p></div><button className="primary create-project-button" disabled={busy} onClick={() => { setRenameDraft(null); setShowCreate(value => !value); setError(''); }}>＋ Yeni yük listesi</button></section>
    {showCreate && <form className="create-project-form" onSubmit={event => { event.preventDefault(); void createProject(draftName); }}><label>Liste adı<input autoFocus maxLength="80" required value={draftName} onChange={event => setDraftName(event.target.value)} placeholder="Örn. Kasım siparişi"/></label><button className="primary" disabled={busy}>{busy ? 'Oluşturuluyor…' : 'Oluştur ve aç'}</button><button type="button" className="text-btn" onClick={() => setShowCreate(false)}>Vazgeç</button></form>}
    {legacyPlan && <div className="legacy-import"><div><b>Bu cihazda kaydedilmiş eski bir plan var</b><small>İsterseniz bunu özel bir yük listesi olarak hesabınıza aktarabilirsiniz.</small></div><button className="cloud-secondary" disabled={busy} onClick={() => createProject('Bu cihazdaki plan', legacyPlan)}>Bu cihazdaki planı kaydet</button></div>}
    {projects.length ? <div className="project-list">{projects.map(project => {
      const editing = renameDraft?.id === project.id;
      return <article className={editing ? 'project-card project-card-editing' : 'project-card'} key={project.id}>
        {!editing && <button className="project-open" type="button" aria-label={`${project.name} yük listesini aç`}
          disabled={busy} onClick={() => openProject(project)}/>}
        <div className="project-card-icon" aria-hidden="true">✈</div>
        <div className="project-card-info">
          <h3>{editing || !project.can_edit ? project.name : <button className="project-title" type="button" title="Liste adını düzenle"
            aria-label={`${project.name} adını değiştir`} disabled={busy} onClick={() => editProjectName(project)}>{project.name}</button>}</h3>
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
        </form> : project.can_edit && <button className="project-delete" aria-label={`${project.name} yük listesini sil`} disabled={busy} onClick={() => deleteProject(project)}>Sil</button>}
      </article>;
    })}</div> : <section className="projects-empty"><div>📦</div><h2>Henüz kayıtlı yük listesi yok</h2><p>Bir paletleme çalışması başlatıp kaydedin. Sonraki girişlerinizde bu listede bulacaksınız.</p><button className="primary" onClick={() => { setShowCreate(true); setDraftName('Yeni yük listesi'); }}>İlk yük listesini oluştur</button></section>}
    <footer className="projects-footer">SİMÜLASYON — Uçuş operasyonları için onaylı değildir. Gerçek yükleme için onaylı uçak ve operatör limitleri gerekir.</footer>
  </main>;
}
