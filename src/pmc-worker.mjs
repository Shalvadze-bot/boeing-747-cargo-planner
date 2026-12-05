import {runLongCargo} from './pmc-long-cargo.mjs';
import { runPacking } from './pmc-engine.mjs';
import { normalizePmcInput, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { reviewPmcResult } from './pmc-ai-validation.mjs';
import { validateGeometryPlan } from './geometry/validate-plan.mjs';

self.onmessage = ({ data }) => {
  try {
    const { rows, config } = normalizePmcInput(data.rows, data.config);
    const strategy = STRATEGY_NAMES.includes(data.strategy) ? data.strategy : undefined;
    const result = (config.longCargo ? runLongCargo : runPacking)(rows, config, strategy);
    const validation = strategy ? reviewPmcResult(rows,config,result) : null;
    if (validation && !validation.valid) {
      self.postMessage({ error: 'Kayıtlı AI yerleşimi mevcut ayarlarla doğrulanamadı.' });
      return;
    }
    const geometryReview = validation?.geometryReview ?? validateGeometryPlan({rows,config,result,fresh:true});
    self.postMessage({ result:{...result,geometryReview} });
  } catch {
    self.postMessage({ error: 'Hesaplama tamamlanamadı. Girdileri kontrol edip yeniden deneyin.' });
  }
};
