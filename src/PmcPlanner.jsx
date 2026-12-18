import StackSettings from './features/pmc/StackSettings.jsx';
import {palletBounds,coordinateText} from './features/pmc/pallet-readings.mjs';
import {pieceLinks,dimensionConflict} from './features/pmc/piece-links.mjs';
import {matchesCargo} from './persistence/cargo-identity.mjs';
import {evaluateCandidate} from './p03/candidate-gateway.mjs';
import P03Panel from './P03Panel';
import {stampPlannerResult} from './p03/planner-validation.mjs';
import PmcGeometryResearch from './PmcGeometryResearch';
import { ShipmentFields } from './features/pmc/ShipmentFields.jsx';
import { PalletDistribution, SidebarTabs, UnplacedCargo } from './features/pmc/PlanChoices.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Cube, Plus, Trash, MagicWand, DownloadSimple, Warning, Info, ArrowCounterClockwise, CheckCircle, X } from '@phosphor-icons/react';
import { DEFAULT_CONFIG, PMC } from './pmc-engine.mjs';
import { PmcPlanView, PmcWarnings } from './PmcPlanView';
import {runLongCargo} from './pmc-long-cargo.mjs';
import {moveLong} from './packing/next/long.mjs';
import {P14_VERSION} from './packing/next/long-frame.mjs';
import LongCargoDetails from './LongCargoDetails';
import PmcLongBalanceSettings from './PmcLongBalanceSettings';
import './pmc-planner.css';
import './pmc-plan-tools.css';
import { normalizePmcRows, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { measuredEngine, packingSignature } from './plan-verification.mjs';
import { expandPmcSnapshot } from './plan-history.mjs';
import { CargoManifestTable } from './features/pmc/CargoManifestTable.jsx';
import { freshRows, useCargoManifest } from './features/pmc/use-cargo-manifest.mjs';
import { signature, usePackingWorker } from './features/pmc/use-packing-worker.mjs';
import { usePmcHistory } from './features/pmc/use-pmc-history.mjs';
import { usePmcAssessment } from './features/pmc/use-pmc-assessment.mjs';
import { useAircraftTransfer, usePmcExport } from './features/pmc/plan-actions.mjs';
import { format, LayoutPriority, PrioritySwitch, PmcPlanSummary, PmcProfile, PmcToolbar } from './features/pmc/PmcPresentation.jsx';

export default function PmcPlanner({onImportAircraft, viewOnly = false, cloudBacked = false, activityPanel, aircraftContext = [0,0,null,null,null]}) {
  const { error, setError, storageBlocked, withManifest, initial, rows, setRows, config, setConfig, saved, updateRow, updateConfig, addRow } = useCargoManifest({ viewOnly, cloudBacked });
  viewOnly = viewOnly || storageBlocked;
  const [result, showResult] = useState(null);
  const sidebar=useRef(null);
  const tabId=React.useId();
  const [sidebarTab,setSidebarTab]=useState(0);
  React.useLayoutEffect(()=>{
    const panel=sidebar.current;
    if(!panel||typeof ResizeObserver==='undefined')return;
    const fit=()=>{
      const top=panel.getBoundingClientRect().top;
      if(!panel.getClientRects().length)return;
      const room=Math.floor(window.innerHeight-Math.max(12,top)-12);
      panel.style.setProperty('--pmc-room',Math.max(Math.min(240,window.innerHeight-24),room)+'px');
    };
    const observer=new ResizeObserver(fit);
    observer.observe(panel.parentElement);
    const host=panel.closest('.app');
    if(host)for(const child of host.children)if(!child.contains(panel))observer.observe(child);
    fit();
    window.addEventListener('resize',fit);
    window.addEventListener('scroll',fit,{passive:true});
    return ()=>{observer.disconnect();window.removeEventListener('resize',fit);window.removeEventListener('scroll',fit)};
  },[]);
  const [analysis,setAnalysis]=useState(null);
  const [planNotice,setPlanNotice]=useState('');
  function setResult(plan,details=null,notice='') {
    setPlanNotice(notice);
    setAnalysis(details);
    showResult(plan);
  }
  const specialMode = config.longCargo || config.allowOverhang;
  const [resultSignature, setResultSignature] = useState('');
  const [planView, setPlanView] = useState('3D');
  const [busy, setBusy] = useState(false);
  const [selectedPallet, setSelectedPallet] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [showContour, setShowContour] = useState(true);
  const [labels, setLabels] = useState(true);
  const [partMeasures, setPartMeasures] = useState(false);
  const [showDimensions, setShowDimensions] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [cleared, setCleared] = useState(null);
  const currentSignature = signature(rows, config);
  const conflict=React.useMemo(()=>dimensionConflict(rows,result),[rows,result]);
  const stale = !!result && (resultSignature !== currentSignature || !!conflict);
  const scenePanel=useRef(null);
  const manifestPanel=useRef(null);
  const links=React.useMemo(()=>pieceLinks(rows,result,stale),[rows,result,stale]);
  const sourceRow=links.byPiece.get(selectedItemId)?.row;
  function locatePiece(id){
    const piece=links.byPiece.get(id)?.piece;
    if(!piece||busy||restoring)return;
    setPlanView('3D');
    setSelectedPallet(piece.palletIndex);
    setSelectedItemId(id);
    scenePanel.current?.scrollIntoView?.({block:'start'});
  }
  const chooseItem = id => {
    setSelectedItemId(id);
    const piece = result?.placements.find(item=>item.id===id);
    if (piece && selectedPallet !== null && selectedPallet !== piece.palletIndex && !piece.touchedPallets?.includes(selectedPallet)) {
      setSelectedPallet(piece.palletIndex);
    }
  };
  const choosePallet = index => {
    setSelectedPallet(index);
    setSelectedItemId(selectedItemId && result?.placements.some(item =>
      item.id===selectedItemId && (item.palletIndex===index || item.touchedPallets?.includes(index))) ? selectedItemId : null);
  };
  const currentInputs = useRef(null);
  currentInputs.current = { signature:currentSignature, aircraft:JSON.stringify(aircraftContext), result, rows, config };
  const { currentPmc, lastPmc, previousOutdated, previousModeChanged, historyNotice, restoring,
    restorePmcPlan, recordPmcResult, cancelHistoryCheck } = usePmcHistory({
    rows, config, viewOnly, busy, withManifest, currentInputs, resultSignature,
    selectedPallet, selectedItemId, setSelectedPallet, setSelectedItemId, setConfig, setResult, setResultSignature,
  });
  const { p03Assessment, inspectedView, targetPosition, setTargetPosition, palletRotation, setPalletRotation } =
    usePmcAssessment({ result, rows, stale, busy, restoring, selectedPallet });
  const sceneResult=React.useMemo(()=>{
    if(!inspectedView||stale)return inspectedView;
    const placements=inspectedView.placements.map(p=>{
      const row=links.byPiece.get(p.id)?.row;
      // Preserve red geometry warnings, including in the inspection view.
      if(!row||p.color==='#e15454'||(p.name===row.name&&p.color===row.color))return p;
      return {...p,name:row.name,color:row.color||p.color};
    });
    return {...inspectedView,placements};
  },[inspectedView,links,stale]);
  const { transfer, setTransfer, transferError, openTransfer, submitTransfer } =
    useAircraftTransfer({ result, rows, config, stale, busy, onImportAircraft, setError });
  const { exportBlocked, downloadExcel } = usePmcExport({ result, rows, config, stale, busy, restoring, p03Assessment, setError });
  const placements = result?.placements || [];
  const palletCount = result?.pallets?.length || 0;
  const visibleItems = placements.filter(item => selectedPallet === null || item.touchedPallets?.includes(selectedPallet) || item.palletIndex === selectedPallet);
  const totalRequested = rows.reduce((sum, row) => sum + (Number.isFinite(Number(row.quantity)) ? Number(row.quantity) : 0), 0);
  const configForResult = result?.config || config;
  const selectedAlignment = Object.keys(config.manualXAnchors ?? {}).length
    ? 'manual'
    : Object.keys(config.highEdgeAnchors ?? {}).length
      ? 'high'
      : config.longCargoAlignment || 'auto';
  const isPreviousAlignment = ['front', 'rear'].includes(selectedAlignment);
  const { calculate, dispose: disposePacking, stop } = usePackingWorker({
    rows, config, currentInputs, setBusy, setError, setResult, setResultSignature,
    recordPmcResult, setConfig, setSelectedPallet, setSelectedItemId,
  });

  useEffect(() => {
    const saved = initial.config.aiApplied;
    const strategy = STRATEGY_NAMES.includes(saved?.strategy) &&
      saved.fingerprint === packingSignature(initial.rows,initial.config) ? saved.strategy : undefined;
    const candidate = currentPmc;
    const check = new AbortController();
    // A saved empty list is intentional. Keep cleanup active for later runs.
    const savedResult = initial.rows.length ? expandPmcSnapshot(candidate) : null;
    if (savedResult && matchesCargo(candidate.cargoKey,initial.rows) &&
        packingSignature(initial.rows,candidate.config) === packingSignature(initial.rows,initial.config)) {
      setBusy(true);
      measuredEngine({rows:initial.rows,config:initial.config,baseline:savedResult},check.signal).then(checked=>{
        if (check.signal.aborted) return;
        if (checked.validation.valid) {
          setResult(checked.result,null,'Kayıtlı plan');setResultSignature(signature(initial.rows,initial.config));setBusy(false);
        } else {
          setResult(savedResult);setResultSignature(signature(initial.rows,initial.config));setBusy(false);
          setError('Kayıtlı plan doğrulanamadı; yalnızca inceleme için gösteriliyor. Yeniden hesaplamak için Paletlere yerleştir düğmesini kullanın.');
        }
      }).catch(()=>{ if(!check.signal.aborted){setResult(savedResult);setResultSignature(signature(initial.rows,initial.config));setBusy(false);setError('Kayıtlı plan kontrol edilemedi. Kayıt korundu; yeniden hesaplama gerekiyor.');} });
    } else if (initial.rows.length) calculate(initial.rows, initial.config, strategy);
    return () => { check.abort(); cancelHistoryCheck();disposePacking(); };
  }, []);
  useEffect(() => {
    if (!resetOpen && !transfer) return;
    const box = document.querySelector('.pmc-reset-dialog, .pmc-transfer-dialog');
    const previous = document.activeElement;
    box?.querySelector('button')?.focus();
    const listener = event => {
      if (event.key === 'Escape') {setResetOpen(false);setTransfer(null);}
      if (event.key === 'Tab') {
        const buttons = [...box.querySelectorAll('button,input')];
        if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', listener);
    return () => { document.removeEventListener('keydown', listener); previous?.focus(); };
  }, [resetOpen,transfer]);

  function moveCargo(item, x) {
    if(stale || busy || !result?.config?.longCargo)return;
    if(result.engineVersion===P14_VERSION) {
      const moved=moveLong(result,rows,config,item.id,x);
      if(moved.error){setError(moved.error);return;}
      setConfig(moved.config);setResult(moved.result);setResultSignature(signature(rows,moved.config));
      return;
    }
    const next={...config,manualXAnchors:{...config.manualXAnchors,[item.id]:{x,y:item.localY,w:item.w,l:item.l,h:item.h,rotated:item.rotated}}};
    const normalized=normalizePmcRows(rows);
    const updated=stampPlannerResult(runLongCargo(normalized,next),rows,next);
    const evaluation=evaluateCandidate({originalRows:rows,result:updated,currentConfiguration:next,action:'research'});
    if(!evaluation.permitted){setError('Değişiklik doğrulanamadı. Mevcut plan korundu.');return;}
    setConfig(next);setResult(updated);setResultSignature(signature(rows,next));
  }
  function standardPlacement() {
    if (actionBlocked) return;
    // Preserve historical overhang layouts until the user requests a new layout.
    const next=config.allowOverhang && !config.longCargo
      ? {...config,allowOverhang:false,maxOverhangCm:null,minOverhangHeightCm:null} : config;
    if(next!==config)setConfig(next);
    calculate(rows,next,undefined,true);
  }

  const actionBlocked = busy || restoring || viewOnly || !rows.length;
  const canUndoClear = cleared && rows === cleared.emptyRows && config === cleared.emptyConfig;
  useEffect(() => {
    if (cleared && !canUndoClear) setCleared(null);
  }, [cleared, canUndoClear]);

  function clearCargo() {
    if (actionBlocked) return;
    // Keep pallet and flight settings, but never reuse an old piece's anchors.
    const { manualXAnchors, highEdgeAnchors, aiApplied, ...emptyConfig } = config;
    const emptyRows = [];
    setCleared({ rows, config, result, analysis, planNotice, resultSignature,
      selectedPallet, selectedItemId, error, emptyRows, emptyConfig });
    setRows(emptyRows);
    setConfig(emptyConfig);
    showResult(null);
    setAnalysis(null);
    setResultSignature('');
    setSelectedPallet(0);
    setSelectedItemId(null);
    setError('');
  }

  function undoClear() {
    if (!canUndoClear || viewOnly || busy || restoring) return;
    // A fresh array lets the normal cloud-backed edit path persist undo even
    // when the cleared rows were the initial manifest.
    setRows([...cleared.rows]);
    setConfig(cleared.config);
    showResult(cleared.result);
    setAnalysis(cleared.analysis);
    setPlanNotice(cleared.planNotice);
    setResultSignature(cleared.resultSignature);
    setSelectedPallet(cleared.selectedPallet);
    setSelectedItemId(cleared.selectedItemId);
    setError(cleared.error);
    setCleared(null);
  }
  const focusAddedRow=useRef(false);
  React.useLayoutEffect(()=>{
    if(!focusAddedRow.current)return;
    focusAddedRow.current=false;
    const input=manifestPanel.current?.querySelector('tr[data-row-id]:last-child input[type="number"]');
    input?.focus({preventScroll:true});
    input?.scrollIntoView?.({block:'center',inline:'nearest'});
  },[rows]);
  const placeButton = (<>
    <button type="button" className="outline amber" disabled={viewOnly||busy||restoring||rows.length>=100}
      onClick={()=>{focusAddedRow.current=true;addRow();}}>
      <Plus size={17} aria-hidden="true"/> Yük ekle
    </button>
    <button type="button" className="primary" disabled={actionBlocked} onClick={standardPlacement}>
      <MagicWand size={21} aria-hidden="true"/>
      {busy ? 'Yerleşim hesaplanıyor…' : 'Paletlere yerleştir'}
    </button>
  </>);

  const priorityProps={config,disabled:busy||restoring||viewOnly,onChoose:mode=>setConfig(previous=>{
    const next={...previous};
    if(mode==='compact')next.layoutPriority=mode;
    else delete next.layoutPriority;
    return next;
  })};
  const inScene=!!result && planView==='3D';
  const validator=<P03Panel overlay={inScene} assessment={p03Assessment} busy={busy || restoring} stale={stale} selectedPallet={selectedPallet}
          onItem={chooseItem} targetPosition={targetPosition} onTargetPosition={setTargetPosition}
          rotation={palletRotation} onRotation={setPalletRotation}/>;
  const renderToolbar = controls => <PmcToolbar {...controls}
    {...{ planView, setPlanView, selectedPallet, setSelectedPallet, setSelectedItemId,
      configForResult, result, showContour, setShowContour, labels, setLabels, showDimensions, setShowDimensions, partMeasures, setPartMeasures }}
  />;

  return <section className="pmc-planner" aria-label="PMC üç boyutlu paletleme">
    <div className="pmc-layout">
      <div className="pmc-main">
        <section ref={scenePanel} className="pmc-output panel" aria-busy={busy}>
          {stale && <div className="pmc-stale" role="status"><Warning size={17}/> Eski yerleşim · {conflict?conflict+' ölçüleri yük listesiyle uyuşmuyor.':'Girdiler değişti.'} Parçaları eşleştirmek için yeniden yerleştirin.</div>}
          {!result && error && <div className="pmc-errors" role="alert"><Warning size={21}/><div><p>{error}</p></div></div>}
          {result || planView==='3D' ? <PmcPlanView view={planView} result={sceneResult}
            pieceMap={links.byPiece} sourceRow={sourceRow} stalePlan={stale}
            onLocateRow={()=>manifestPanel.current?.querySelector('.pmc-linked-row .pmc-piece-link')?.scrollIntoView?.({block:'center',inline:'nearest'})}
            previewMirrored={!!config.mirrored}
            previewMessage={!result ? (busy ? 'Paletler hazırlanıyor…' : error ? 'Yerleşim gösterilemiyor.' : rows.length ? 'Yerleşim için Paletlere yerleştir düğmesini kullanın.' : 'Önce yük ekleyin.') : undefined}
            pallet={selectedPallet} itemId={selectedItemId} onItem={chooseItem} onPallet={choosePallet}
            renderToolbar={renderToolbar} geometryPanel={inScene ? validator : null}
            exportAction={result && <button className="pmc-plan-download" aria-label="Planı indir" type="button" onClick={downloadExcel} disabled={exportBlocked}
              title="Tüm paletleme planını Excel olarak indir"><DownloadSimple size={19} aria-hidden="true"/></button>}
            placementAction={viewOnly ? undefined : placeButton} onMoveCargo={!viewOnly && result?.config?.longCargo && !stale && !busy ? moveCargo : undefined}
            showContour={showContour} labels={labels} partMeasures={partMeasures} showDimensions={showDimensions} heightCut={Infinity}/> : <>{renderToolbar({placementAction:viewOnly ? undefined : placeButton})}<div className="pmc-loading"><Cube size={48}/><p>{busy ? 'Paletler hazırlanıyor…' : 'Yüklerinizi girip yerleşimi hesaplayın.'}</p></div></>}
            {!viewOnly && rows.length > 0 && lastPmc && <div className="plan-history pmc-plan-history">
              <button className="outline amber" disabled={!!previousOutdated || !!previousModeChanged || busy || restoring}
                onClick={restorePmcPlan}>{restoring?'Doğrulanıyor…':'Önceki Plana Dön'}</button>
              {previousOutdated && <small>Önceki plan eski. Yük listesi değişti.</small>}
              {!previousOutdated && previousModeChanged && <small>Önceki plan farklı bir PMC modunda.</small>}
            </div>}
          {rows.length > 0 && historyNotice && <p className="placement-warning" role="status">{historyNotice}</p>}
          {result && <div className="pmc-geometry-note pmc-compact-note"><Info size={14}/><p>Simülasyon · Uçuşa uygunluk veya operasyon onayı değildir.</p>
            {!busy&&!stale&&!restoring&&planNotice&&<span role="status" className="pmc-plan-notice">{planNotice}</span>}</div>}

        </section>
        <section className="pmc-input-panel panel" ref={manifestPanel}>
          <fieldset className="pmc-view-fieldset" disabled={viewOnly}>
          <div className="panel-heading"><div><h2>02 <span>Yük listesi</span> <span className="pmc-shipment-title">Sevkiyat bilgileri</span></h2>
              <p>Ölçüler cm · En fazla 200 parça · AWB ve varış isteğe bağlı</p></div>
            <div className="pmc-cargo-actions">
              <button type="button" disabled={actionBlocked} onClick={clearCargo}
                title="Açık listedeki tüm yükleri temizle. Uçak yerleşimi korunur."><Trash size={16} aria-hidden="true"/> Tümünü temizle</button>
              <button type="button" className="outline amber" title="Yeni satırlarda tüm yönler ve istif açık" onClick={addRow} disabled={rows.length >= 100}><Plus size={17}/> Yük ekle</button>
            </div>
          </div>
          </fieldset>
          {rows.length>0&&<div className="pmc-link-guide" role="status">{stale?'Eski plan · Yük listesi veya ayarlar değişti. Eşleştirme için yeniden yerleştirin.':result?'3D planda görmek için parça kodunu seçin.':'Yerleşimden sonra parça koduyla palete gidebilirsiniz.'}</div>}
          <CargoManifestTable {...{ rows, setRows, updateRow, links, viewOnly }} activeId={sourceRow?selectedItemId:null}
            onLocate={locatePiece} blocked={busy||restoring}/>
          <fieldset className="pmc-view-fieldset" disabled={viewOnly}>
          {!rows.length && <div className="pmc-empty-input" role="status">
            {canUndoClear ? <>Yükler temizlendi. <button type="button" className="text-btn" onClick={undoClear}
              disabled={viewOnly || busy || restoring}><ArrowCounterClockwise size={16} aria-hidden="true"/> Geri al</button></> : 'Başlamak için bir yük ekleyin.'}
          </div>}
          <ShipmentFields {...{rows,config,updateConfig,specialMode}} signature={currentSignature} overview={stale||busy?null:analysis}/>
          <div className="pmc-input-footer"><span><b>{rows.length}</b> yük grubu · <b>{format(totalRequested, 0)}</b> parça<small>{saved ? (cloudBacked?'Değişiklikleri saklamak için Kaydet’e basın.':'Girdiler bu tarayıcıda kaydedilir.') : 'Tarayıcı kaydı kullanılamıyor.'}</small></span><div>{busy && <button onClick={stop}>İptal</button>}{placeButton}</div></div>
          </fieldset>
        </section>
      </div>
      <aside ref={sidebar} className="pmc-settings panel">
        <SidebarTabs active={sidebarTab} onChange={setSidebarTab} prefix={tabId}/>
        <div className="pmc-settings-body pmc-plan-tab" role="tabpanel" id={tabId+'-plan'}
          aria-labelledby={tabId+'-tab-plan'} hidden={sidebarTab!==0}>
          {!inScene && validator}
          <PmcPlanSummary {...{result,placements,palletCount,totalRequested,configForResult}}/>
          {!config.longCargo&&<div className="pmc-priority pmc-quick-mode">
            <h3 id={tabId+'-priority'}>Palet yerleşimi</h3>
            <PrioritySwitch {...priorityProps} labelledBy={tabId+'-priority'}/>
          </div>}
          {stale&&<p className="pmc-sidebar-message" role="status">Güncel sonuç için “Paletlere yerleştir”e basın.</p>}
          {!stale && !!palletCount && <PalletDistribution result={result} rows={rows}
            selected={selectedPallet} onSelect={choosePallet} visible={sidebarTab===0}/>}
          {!stale && !!result?.unplaced?.length && <UnplacedCargo items={result.unplaced} rows={rows}/>}
        </div>
        <div className="pmc-settings-body pmc-config-tab" role="tabpanel" id={tabId+'-settings'}
          aria-labelledby={tabId+'-tab-settings'} hidden={sidebarTab!==1}>
        <div className="panel-heading"><h2><Cube size={21}/> Palet profili</h2><span className="pmc-tag">PMC</span></div>
        <PmcProfile mirrored={config.mirrored}/>
        <fieldset className="pmc-profile-fields pmc-view-fieldset" disabled={viewOnly}>
          {!config.longCargo&&<LayoutPriority {...priorityProps} {...{result,rows,selectedPallet,stale}}/>}
          <div className="pmc-overhang">
            <label className="pmc-checkbox">
              <input type="checkbox" checked={!!config.longCargo} onChange={e => setConfig(previous => ({...previous, longCargo:e.target.checked, allowOverhang:false}))}/>
              Tek PMC üzerinde uzun yük · TEST
            </label>
            {config.longCargo && <label>Yerleşim seçimi
              <select aria-label="Yerleşim seçimi" value={selectedAlignment} onChange={e => {
                const alignment = e.target.value;
                let next;
                if (alignment === 'high') {
                  if (!result || stale || busy || !result.config?.longCargo || !result.placements?.length) return;
                  const highEdgeAnchors = Object.fromEntries(result.placements.map(box => [
                    box.id, {y:box.localY, w:box.w, l:box.l, h:box.h, rotated:box.rotated}
                  ]));
                  next = {...config, highEdgeAnchors, manualXAnchors:null};
                } else {
                  next = {...config, longCargoAlignment:alignment, highEdgeAnchors:null, manualXAnchors:null};
                }
                setConfig(next);
                calculate(rows, next);
              }}>
                {isPreviousAlignment && <option value={selectedAlignment} disabled hidden>Önceki yerleşim</option>}
                <option value="manual" disabled>Elle yatay konum</option>
                <option value="auto">En az şematik pozisyon</option>
                <option value="center">Ortalı · iki yana taşma</option>
                <option value="left">Sol kısa kenar · Y=0</option>
                <option value="right">Sağ kısa kenar · Y=317,5</option>
                <option value="high" disabled={!result || stale || busy || !result.config?.longCargo || !result.placements?.length}>Yüksek kenara hizala</option>
              </select>
            </label>}
          </div>
          {!specialMode&&<StackSettings {...{config,setConfig,rows,result,stale,busy,selectedPallet,selectedItemId}}/>}
          {specialMode&&config.mechanicalLimits&&<p className="placement-warning">Standart PMC istif sınırları bu modda uygulanmaz.</p>}
        </fieldset>
        {activityPanel}
        </div>
      </aside>
      <div className="pmc-main">
        {!viewOnly && config.longCargo && <PmcLongBalanceSettings profile={config.pmcBalance}
          onChange={(key,value)=>setConfig(previous=>({...previous,pmcBalance:{...previous.pmcBalance,[key]:value}}))}/>}
        {result && (error || result?.errors?.length > 0) && <div className="pmc-errors" role="alert"><Warning size={21}/><div>{error && <p>{error}</p>}{result?.errors?.map((item, i) => <p key={i}>{typeof item === 'string' ? item : item.message || JSON.stringify(item)}</p>)}</div></div>}
        {result && <PmcWarnings result={result} pallet={selectedPallet} itemId={selectedItemId}/>}
        {result && onImportAircraft && !configForResult.longCargo && <div className="pmc-aircraft-transfer pmc-transfer-action"><button className="outline amber" disabled={stale || busy || !!result.errors?.length || !placements.length} onClick={openTransfer} title="Renkli yükleri uçak 3D görünümüne kopyalar; mevcut yükler korunur.">Uçak paletlerine ekle</button></div>}
        {result?.config?.longCargo && <LongCargoDetails pallets={result.pallets.filter(pallet => selectedPallet === null || pallet.index === selectedPallet)}/>}
        {result && <details className="panel pmc-details"><summary>Yerleşim listesi ve kontrol notları ({visibleItems.length} parça)</summary>
          {!stale&&!busy&&analysis&&<div className="packing-insight">
            {analysis.valid>0&&<span>{analysis.valid} geçerli yerleşim incelendi.</span>}
            {analysis.layers>0&&<span>{analysis.layers} kat · {analysis.raised} üst parça</span>}
            {analysis.eps>0&&<span>EPS önerisi · {format(analysis.eps,3)} m³ · Plana eklenmedi.</span>}
          </div>}
          <div className="pmc-table-scroll"><table><thead><tr><th>Parça</th><th>Palet</th><th>Ölçü (U × G × Y), cm</th><th>Başlangıç → Bitiş (cm)</th><th>Durum</th></tr></thead><tbody>{visibleItems.map(item => <tr key={item.id} className={selectedItemId === item.id ? 'pmc-selected-row' : ''}><td><button className="text-btn" onClick={() => setSelectedItemId(item.id)}><i className="pmc-small-dot" style={{background:item.color}}/>{item.name} · {item.id}</button></td><td>{item.touchedPallets?.map(index => `PMC ${index + 1}`).join(' + ') || `PMC ${item.palletIndex + 1}`}</td><td>{[item.l,item.w,item.h].map(n => format(n,2)).join(' × ')}</td><td>{coordinateText(palletBounds(item,PMC.length).start)}<br/>{coordinateText(palletBounds(item,PMC.length).end)}</td><td>{item.status==='TECHNICAL_VALIDATION_PENDING' ? 'Teknik doğrulama bekliyor' : item.overhangCm > 0 ? `${format(item.overhangCm)} cm taşma · İncele` : 'Kontur içinde'}</td></tr>)}</tbody></table></div><p className="pmc-coordinates">Sezgisel geometrik arama; en iyi çözüm garantisi yoktur. Hacim dış paket ölçülerinden hesaplanır; doluluk net taban üzerindeki A330F kesit zarfına oranlanır ve kenar boşluklarındaki taşma hacmini içermez.</p><p className="pmc-coordinates">x: fiziksel plakanın sol kenarından; y: ana paletin ön kenarından; z: plaka üstünden. Konumlar köşe koordinatlarıdır.</p><ul className="pmc-warning-list">{(result.warnings || []).map((item, i) => <li key={i}>{typeof item === 'string' ? item : item.message || JSON.stringify(item)}</li>)}</ul></details>}
        <PmcGeometryResearch />
        <div className="pmc-bottom"><span><CheckCircle size={16}/> Mevcut uçak yerleşim planınız ayrı olarak korunur.</span><button className="text-btn" disabled={viewOnly} onClick={() => setResetOpen(true)}><ArrowCounterClockwise size={16}/> Örnek yükleri getir</button></div>
      </div>
    </div>
    {transfer && <div className="overlay" onClick={()=>setTransfer(null)}><section className="dialog pmc-transfer-dialog" role="dialog" aria-modal="true" aria-label="PMC paletlerini uçağa ekle" onClick={e=>e.stopPropagation()}><button className="close" aria-label="Kapat" onClick={()=>setTransfer(null)}><X size={20}/></button><h2>PMC paletlerini uçağa ekle</h2><p>Her paletin palet dahil brüt ağırlığını girin. Mevcut yerleşimler ve kilitler korunur. Uygun boş örnek pozisyonlara yerleştirilir; sığmayanlar bekleyen listesine eklenir.</p><form onSubmit={submitTransfer}>{transfer.map(p=><label key={p.index}>PMC {p.index+1} · Brüt ağırlık (kg)<small>{p.unknownWeight?'Bazı parça ağırlıkları bilinmiyor. ':''}Bilinen yük: {format(p.knownWeight)} kg; palet darası dahil değil.</small><input name={'weight-'+p.index} aria-label={`PMC ${p.index+1} brüt ağırlık`} type="number" min={Math.max(.01,p.knownWeight)} step="any" required/></label>)}{transferError&&<p role="alert">{transferError}</p>}<p>Şematik simülasyon; uçak uygunluğu, bağlama ve gerçek ağırlık merkezi onayı değildir.</p><button className="primary" type="submit">Ekle ve uçakta göster</button><button type="button" className="text-btn" onClick={()=>setTransfer(null)}>Vazgeç</button></form></section></div>}
    {resetOpen && <div className="overlay" onClick={() => setResetOpen(false)}><section className="dialog pmc-reset-dialog" role="dialog" aria-modal="true" aria-label="Örnek yükleri getir" onClick={e => e.stopPropagation()}><button className="close" aria-label="Kapat" onClick={() => setResetOpen(false)}><X size={20}/></button><h2>Örnek yükleri yeniden getir?</h2><p>PMC yük listeniz ve kontur ayarlarınız örnek değerlere döner. Uçak yerleşim planınız değişmez.</p><button className="primary" onClick={() => { const nextRows = freshRows(); const nextConfig = { ...DEFAULT_CONFIG }; setRows(nextRows); setConfig(nextConfig); setResetOpen(false); calculate(nextRows, nextConfig); }}>Örnek yükleri getir</button><button className="text-btn" onClick={() => setResetOpen(false)}>Vazgeç</button></section></div>}
  </section>;
}
