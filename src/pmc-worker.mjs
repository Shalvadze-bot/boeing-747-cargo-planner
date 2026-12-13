import {evaluateCandidate} from './p03/candidate-gateway.mjs';
import {stampPlannerResult} from './p03/planner-validation.mjs';
import {runLongCargo} from './pmc-long-cargo.mjs';
import { runPacking } from './pmc-engine.mjs';
import { optimizePmc } from './packing/p04/optimizer.mjs';
import { normalizePmcInput, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { validatePmcCandidate } from './pmc-ai-validation.mjs';

self.onmessage = ({ data }) => {
  try {
    const { rows, config } = normalizePmcInput(data.rows, data.config);
    const strategy = STRATEGY_NAMES.includes(data.strategy) ? data.strategy : undefined;
    if (!config.longCargo && !strategy) {
      const {result,evaluation,error}=optimizePmc(data.rows,data.config);
      self.postMessage(error ? {error} : {result,evaluation});
      return;
    }
    const result = (config.longCargo ? runLongCargo : runPacking)(rows, config, strategy);
    if (strategy && !validatePmcCandidate(rows, config, result).valid) {
      self.postMessage({ error: 'Kayıtlı AI yerleşimi mevcut ayarlarla doğrulanamadı.' });
      return;
    }
    const measured=stampPlannerResult(result,data.rows,data.config);
    const evaluation=evaluateCandidate({originalRows:data.rows,result:measured,currentConfiguration:data.config,action:config.longCargo?'research':'accept-standard'});
    self.postMessage({result:measured,evaluation});
  } catch {
    self.postMessage({ error: 'Hesaplama tamamlanamadı. Girdileri kontrol edip yeniden deneyin.' });
  }
};
