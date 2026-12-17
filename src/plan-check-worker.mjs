import {evaluateCandidate} from './p03/candidate-gateway.mjs';
import {stampPlannerResult} from './p03/planner-validation.mjs';
import { runPacking } from './pmc-engine.mjs';
import { runLongCargo } from './pmc-long-cargo.mjs';
import { normalizePmcInput, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { repackOnePmc } from './repack-single.mjs';
import { validatePmcCandidate } from './pmc-candidate-validation.mjs';

self.onmessage = ({ data }) => {
  try {
    const { rows, config } = normalizePmcInput(data.rows, data.config);
    if (data.strategy && !STRATEGY_NAMES.includes(data.strategy)) throw new Error('Bilinmeyen arama stratejisi.');
    const started = performance.now();
    const result = data.singlePmc ? repackOnePmc(rows,config,data.current,data.singlePmc.index,data.strategy) :
      data.baseline ?? (config.longCargo ? runLongCargo : runPacking)(rows, config, data.strategy);
    // A baseline or a one-pallet revision inherits the recorded source profile.
    const measured = result && !data.baseline && !data.singlePmc ? stampPlannerResult(result,data.rows,data.config) : result&&data.singlePmc?{...result,geometryProfile:data.current?.geometryProfile,engineVersion:data.current?.engineVersion,validationOrigin:data.current?.validationOrigin}:result;
    const evaluation=evaluateCandidate({originalRows:data.rows,result:measured,currentConfiguration:data.config,action:config.longCargo?'research':data.baseline?'restore':'accept-ai'});
    const validation=validatePmcCandidate(rows,config,result);
    validation.valid=validation.valid&&evaluation.permitted;
    if(!evaluation.permitted)validation.errors.push('P03.1: '+evaluation.blockingReasons.join(', '));
    self.postMessage({ result:measured, evaluation, validation, elapsedMs: performance.now() - started });
  } catch {
    self.postMessage({ error: 'Yerleşim güvenli biçimde doğrulanamadı.' });
  }
};
