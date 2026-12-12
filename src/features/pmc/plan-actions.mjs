import { useState } from 'react';
import { completeLocalGeometry } from '../../p03/planner-validation.mjs';
import { preparePmcTransfer } from '../../pmc-aircraft.mjs';
import { createPmcWorkbook, PMC_EXCEL_MIME } from '../../pmc-workbook.mjs';

export function useAircraftTransfer({ result, rows, config, stale, busy, onImportAircraft, setError }) {
  const [transfer,setTransfer] = useState(null);
  const [transferError,setTransferError] = useState('');
  function openTransfer(){try{setTransferError('');setTransfer(preparePmcTransfer(result,rows,config));}catch(cause){setError(cause.message);}}
  function submitTransfer(event){event.preventDefault();if(stale || busy || !result){setTransferError('PMC girdileri değişti. Kapatıp yeniden hesaplayın.');return;}try{const form=new FormData(event.currentTarget);onImportAircraft(result,transfer.map(p=>Number(form.get('weight-'+p.index))),rows,config);setTransfer(null);}catch(cause){setTransferError(cause.message);}}
  return { transfer, setTransfer, transferError, openTransfer, submitTransfer };
}

export function usePmcExport({ result, rows, config, stale, busy, restoring, p03Assessment, setError }) {
  const exportBlocked = !result || stale || busy || !!result.errors?.length || restoring;
  function downloadExcel() {
    if (exportBlocked) return;
    try {
      const workbook = createPmcWorkbook(result,{originalRows:rows,currentConfiguration:config});
      const url = URL.createObjectURL(new Blob([workbook], { type: PMC_EXCEL_MIME }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = completeLocalGeometry(p03Assessment?.report) ? 'pmc-paletleme-plani.xlsx' : 'pmc-geometri-inceleme.xlsx';
      document.body.append(anchor);
      try { anchor.click(); }
      finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } catch {
      setError('Excel dosyası indirilemedi. Lütfen tekrar deneyin.');
    }
  }

  return { exportBlocked, downloadExcel };
}
