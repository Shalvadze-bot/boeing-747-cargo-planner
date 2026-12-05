import { runPmcEngine } from './packing/run-pmc-engine.mjs';
import { normalizePmcInput, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { reviewPmcResult } from './pmc-ai-validation.mjs';
import { researchCandidateEligible, validateGeometryPlan } from './geometry/validate-plan.mjs';

self.onmessage = ({ data }) => {
  try {
    const { rows, config } = normalizePmcInput(data.rows, data.config);
    const strategy = STRATEGY_NAMES.includes(data.strategy) ? data.strategy : undefined;
    const result = runPmcEngine(rows,config,strategy,{onIncumbent:incumbent=>{
      self.postMessage({incumbent});
    }});
    const validation = strategy ? reviewPmcResult(rows,config,result) : null;
    if (validation && !validation.valid) {
      self.postMessage({ error: 'Kayıtlı AI yerleşimi mevcut ayarlarla doğrulanamadı.' });
      return;
    }
    const geometryReview = validation?.geometryReview ?? validateGeometryPlan({rows,config,result,fresh:true});
    const canApply=!result.errors?.length && researchCandidateEligible(geometryReview);
    self.postMessage({ result:{...result,geometryReview},canApply });
  } catch {
    self.postMessage({ error: 'Hesaplama tamamlanamadı. Girdileri kontrol edip yeniden deneyin.' });
  }
};
