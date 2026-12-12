import {calculationWorker} from '../../profiles/calculation-worker.mjs';
import { useRef } from 'react';
import { evaluateCandidate } from '../../p03/candidate-gateway.mjs';
import { unmarkedConfig } from '../../use-ai-packing.mjs';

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
    stop(); setBusy(true); setError('');
    const snap = signature(nextRows, nextConfig);
    let instance;
    try { instance = calculationWorker('pmc',()=>new Worker(new URL('../../pmc-worker.mjs', import.meta.url), { type: 'module' })); }
    catch { setBusy(false); setError('Hesaplama işçisi açılamadı. Tarayıcıyı yenileyip tekrar deneyin.'); return; }
    worker.current = instance;
    instance.onmessage = async ({ data }) => {
      if (worker.current !== instance) return;
      stop();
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
          if (nextConfig.aiApplied) setConfig(clean);
          setResultSignature(signature(nextRows,clean));
        }
        catch (error) { setError(error.message); return; }
      }
      setResult(data.result); if (!savePrevious) setResultSignature(snap); setSelectedPallet(0); setSelectedItemId(null);
    };
    instance.onerror = () => { if (worker.current === instance) { stop(); setError('Hesaplama yüklenemedi. Sayfayı yenileyip yeniden deneyin.'); } };
    timeout.current = setTimeout(() => { if (worker.current === instance) { stop(); setError('Hesaplama süresi doldu. Daha az parça ile yeniden deneyin.'); } }, 30000);
    instance.postMessage({ rows: nextRows, config: nextConfig, strategy });
  }
  return { calculate, dispose, stop };
}
