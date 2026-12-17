import {calculationWorker} from '../../profiles/calculation-worker.mjs';
import { layoutKey } from '../../pmc-plan-options.mjs';
import { useRef } from 'react';
import { evaluateCandidate } from '../../p03/candidate-gateway.mjs';
import { unmarkedConfig } from '../../plan-verification.mjs';

export const signature = (rows, config) => JSON.stringify({ rows, config });

export function usePackingWorker({
  rows, config, currentInputs, setBusy, setError, setResult, setResultSignature,
  recordPmcResult, setConfig, setSelectedPallet, setSelectedItemId,
}) {
  const worker = useRef(null);
  const timeout = useRef(null);

  function dispose() {
    worker.current?.terminate();
    worker.current = null;
    clearTimeout(timeout.current);
  }
  function stop() {
    dispose();
    setBusy(false);
  }
  function calculate(nextRows = rows, nextConfig = config, strategy, savePrevious = false) {
    // Preserve historical strategy replays. Fresh standard plans always
    // request the recommended layout, including after opening a legacy plan.
    const engine = strategy ? undefined : 'p04';
    const goal = strategy || nextConfig.longCargo || nextConfig.allowOverhang ||
      nextConfig.manualXAnchors || nextConfig.highEdgeAnchors ? undefined : 'recommended';
    const target=goal&&nextRows.some(r=>r.awb||r.destination||r.awbPieces!=null)
      ? nextConfig.layoutPriority==='compact'?'compact':nextRows.every(r=>Number(r.weight)>0)?'balance':'recommended'
      : goal;
    stop(); setBusy(true); setError('');
    const snap = signature(nextRows, nextConfig);
    let instance;
    try { instance = calculationWorker('pmc',()=>new Worker(new URL('../../pmc-worker.mjs', import.meta.url), { type: 'module' })); }
    catch { setBusy(false); setError('Hesaplama işçisi açılamadı. Tarayıcıyı yenileyip tekrar deneyin.'); return; }
    worker.current = instance;
    instance.onmessage = async ({ data }) => {
      if (worker.current !== instance) return;
      stop();
      if(currentInputs.current.signature!==snap)return;
      if (data.error) {
        if (strategy) { calculate(nextRows, nextConfig); return; }
        setError(data.error); return;
      }
      const evaluation=evaluateCandidate({originalRows:nextRows,result:data.result,currentConfiguration:nextConfig,action:nextConfig.longCargo?'research':'accept-standard'});
      if(currentInputs.current.signature!==snap)return;
      if(!evaluation.permitted){
        setError('Geometri doğrulaması planı kabul etmedi: '+evaluation.blockingReasons.join(', '));
        if(!currentInputs.current.result){setResult(data.result);setResultSignature(snap);}
        return;
      }
      if (target && (data.overview?.goal !== target || !data.overview.goals?.[target])) {
        setError('Sistem önerisi doğrulanamadı. Mevcut plan korundu.');
        return;
      }
      if (savePrevious) {
        const latest = currentInputs.current;
        if (latest.signature !== snap) return;
        if (data.result.errors?.length) {
          setError(data.result.errors.join(' '));
          return;
        }
        try {
          const clean = unmarkedConfig(nextConfig);
          await recordPmcResult(data.result,nextRows,clean);
          if (currentInputs.current.signature !== snap) return;
          if (nextConfig.aiApplied) setConfig(clean);
          setResultSignature(signature(nextRows,clean));
        }
        catch (error) { if (currentInputs.current.signature === snap) setError(error.message); return; }
      }
      const previous=currentInputs.current.result;
      const same=previous?.placements && layoutKey(previous)===layoutKey(data.result);
      const notice=savePrevious&&previous ? (same?'Yeniden hesaplandı · Yerleşim aynı':'Yerleşim güncellendi') : 'Yeni hesaplama';
      setResult(data.result,data.overview,notice);
      if (!savePrevious) setResultSignature(snap);
      setSelectedPallet(current=>savePrevious && !nextConfig.longCargo &&
        (current===null || data.result.pallets.some(p=>p.index===current)) ? current : 0);
      setSelectedItemId(null);
    };
    instance.onerror = () => { if (worker.current === instance) { stop(); setError('Yerleşim motoru yüklenemedi. Sayfayı yenileyip yeniden deneyin. (PMC-01)'); } };
    timeout.current = setTimeout(() => { if (worker.current === instance) { stop(); setError('Hesaplama süresi doldu. Daha az parça ile yeniden deneyin.'); } }, 30000);
    try { instance.postMessage({ rows: nextRows, config: nextConfig, strategy, engine, goal:target }); }
    catch { stop(); setError('Yük verileri hesaplamaya aktarılamadı. (PMC-04)'); }
  }
  return { calculate, dispose, stop };
}
