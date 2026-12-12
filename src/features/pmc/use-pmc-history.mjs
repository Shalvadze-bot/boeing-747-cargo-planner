import {matchesCargo} from '../../persistence/cargo-identity.mjs';
import { useRef, useState } from 'react';
import { withLocalWriteLock } from '../../persistence/write-lock.mjs';
import { storageError } from '../../persistence/archive.mjs';
import { PLAN_HISTORY_KEY, currentHistoryToken, cargoKey, expandPmcSnapshot, makePmcSnapshot, pmcRestoreConfig, readHistory, writeHistory } from '../../plan-history.mjs';
import { layoutKey } from '../../pmc-plan-options.mjs';
import { measuredEngine } from '../../use-ai-packing.mjs';
import { signature } from './use-packing-worker.mjs';

export function usePmcHistory({
  rows, config, viewOnly, busy, withManifest, aiProgress, currentInputs, resultSignature, selectedPallet, selectedItemId,
  setSelectedPallet, setSelectedItemId, setConfig, setResult, setResultSignature,
}) {
  const [history, setHistory] = useState(readHistory);
  const [restoring, setRestoring] = useState(false);
  const [historyNotice, setHistoryNotice] = useState('');
  const lastPmc = history.pmc[0];
  const previousOutdated = lastPmc && !matchesCargo(lastPmc.cargoKey,rows);
  const previousModeChanged = lastPmc && !!lastPmc.config?.longCargo !== !!config.longCargo;
  const historyCheck = useRef(null);

  const historyToken = useRef(localStorage.getItem(PLAN_HISTORY_KEY));
  async function saveHistory(update,nextRows,nextConfig) {
    const expected=currentInputs.current.signature;
    return withLocalWriteLock(()=>{
      if(currentInputs.current.signature!==expected)throw storageError('Yük girdileri değişti; önceki plan korundu.');
      const token=currentHistoryToken(localStorage,historyToken.current,'pmc');
      const next=withManifest(nextRows,nextConfig,active=>writeHistory(update,localStorage,token,active));
      historyToken.current=localStorage.getItem(PLAN_HISTORY_KEY);return next;
    });
  }

  async function recordPmcResult(next, nextRows, nextConfig) {
    const latest = currentInputs.current;
    const existing = latest.result;
    let basis;
    try { basis = JSON.parse(resultSignature); } catch { /* No completed geometry yet. */ }
    const previous = existing && !existing.errors?.length && basis && (
      layoutKey(existing) !== layoutKey(next) || cargoKey(basis.rows) !== cargoKey(nextRows))
      ? makePmcSnapshot(existing,basis.rows,basis.config) : null;
    setHistory(await saveHistory(current=>({ ...current,
      currentPmc:makePmcSnapshot(next,nextRows,nextConfig),
      pmc:previous ? [previous,...current.pmc] : current.pmc,
    }),nextRows,nextConfig));
    setHistoryNotice('');
  }

  async function restorePmcPlan() {
    if (viewOnly || busy || restoring || !lastPmc || previousOutdated || previousModeChanged || aiProgress) return false;
    const saved = expandPmcSnapshot(lastPmc);
    if (!saved) { setHistoryNotice('Önceki yerleşim okunamadı.'); return false; }
    const controller = new AbortController();
    historyCheck.current = controller;
    const before = currentInputs.current;
    const targetConfig = pmcRestoreConfig(lastPmc,config);
    setRestoring(true);
    try {
      const checked = await measuredEngine({rows,config:targetConfig,baseline:saved},controller.signal);
      if (controller.signal.aborted || currentInputs.current.signature !== before.signature ||
          currentInputs.current.result !== before.result) {
        throw new Error('Yük veya ayar değişti. Önceki plan uygulanmadı.');
      }
      if (!checked.validation.valid) throw new Error('Önceki plan güncel kısıtlarda geçerli değil: '+checked.validation.errors[0]);
      const next = {...checked.result,config:{...saved.config,...targetConfig}};
      setHistory(await saveHistory(current=>({...current,pmc:current.pmc.slice(1),currentPmc:makePmcSnapshot(next,rows,targetConfig)}),rows,targetConfig));
      setConfig(targetConfig);
      setResult(next);
      setResultSignature(signature(rows,targetConfig));
      if (selectedItemId && !next.placements.some(item=>item.id===selectedItemId)) setSelectedItemId(null);
      if (selectedPallet !== null && !next.pallets.some(item=>item.index===selectedPallet)) setSelectedPallet(next.pallets[0]?.index ?? 0);
      setHistoryNotice('Önceki yerleşim ve sabit konumlar geri yüklendi.');
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setHistoryNotice(error.message);
      return false;
    } finally {
      if (!controller.signal.aborted) setRestoring(false);
      if (historyCheck.current === controller) historyCheck.current = null;
    }
  }

  return {
    currentPmc:history.currentPmc, lastPmc, previousOutdated, previousModeChanged, historyNotice, restoring,
    restorePmcPlan, recordPmcResult, cancelHistoryCheck: () => historyCheck.current?.abort(),
  };
}
