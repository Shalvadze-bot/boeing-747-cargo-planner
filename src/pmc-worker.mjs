import {evaluateCandidate} from './p03/candidate-gateway.mjs';
import {stampPlannerResult} from './p03/planner-validation.mjs';
import {runLongCargo} from './pmc-long-cargo.mjs';
import { runPacking } from './pmc-engine.mjs';
import { optimizePmc } from './packing/p04/optimizer.mjs';
import { normalizePmcInput, STRATEGY_NAMES } from './pmc-search-strategies.mjs';
import { validatePmcCandidate } from './pmc-candidate-validation.mjs';
import {solveStudy} from './packing/next/solve.mjs';
import {solveLong} from './packing/next/long.mjs';
import {hasShipments,shipmentWorker} from './packing/hub/bridge.mjs';
import {reviewRequest} from './packing/hub/review.mjs';
import {inspectPlan} from './packing/next/inspect.mjs';

self.onmessage = ({ data }) => {
  try {
    if(data.reviewOnly){
      self.postMessage(reviewRequest(data.reviewOnly));
      return;
    }
    const { rows, config } = normalizePmcInput(data.rows, data.config);
    const strategy = STRATEGY_NAMES.includes(data.strategy) ? data.strategy : undefined;
    if(data.goal!=null&&(data.engine!=='p04'||strategy||config.longCargo||config.allowOverhang||
      !['recommended','compact','balance','count'].includes(data.goal))){
      self.postMessage({error:'Yerleşim hedefi bu modda kullanılamıyor.'});
      return;
    }
    if(hasShipments(rows)){
      if(strategy||data.engine==='v59'||config.longCargo||config.allowOverhang){
        self.postMessage({error:'AWB ve varış kontrolü için yeni motoru standart PMC modunda kullanın. Mevcut plan korundu.'});
        return;
      }
      self.postMessage(shipmentWorker(data.rows,data.config,data.goal));
      return;
    }
    // Restore and strategy replays remain on their original calculation paths.
    if(data.engine==='p04'&&!strategy&&!config.allowOverhang){
      const d=config.longCargo?solveLong(data.rows,data.config):solveStudy(data.rows,data.config,{
        goal:data.goal,priority:data.goal==='recommended'?(config.layoutPriority==='compact'?'compact':'balance'):undefined
      });
      if(d.error||!d.result){self.postMessage({error:d.error||'Palet planı oluşturulamadı.'});return;}
      const overview={goals:d.diagnostics?.next?.goals,valid:d.diagnostics?.next?.valid,goal:data.goal??'recommended'};
      if(data.goal&&!overview.goals?.[data.goal]){
        self.postMessage({error:'Bu ayarlarla yerleşim seçenekleri karşılaştırılamıyor.'});return;
      }
      if(d.result.placements?.length){
        try{
          const report=inspectPlan(d.result,{includeAircraft:false});
          overview.layers=report.mechanical?.maxLayer;
          overview.raised=report.mechanical?.raised;
          overview.eps=report.dunnage?.proposed?.epsM3;
        }catch{ /* Optional inspection cannot grant or bypass validation. */ }
      }
      self.postMessage({result:d.result,evaluation:d.evaluation,overview});
      return;
    }
    if (!config.longCargo && !strategy) {
      const {result,evaluation,error}=optimizePmc(data.rows,data.config,data.engine);
      self.postMessage(error ? {error} : {result,evaluation});
      return;
    }
    if (data.engine!==undefined && data.engine!=='p04') {
      self.postMessage({error:'Bu hesaplama için ayrı bir motor seçilemez. Mevcut plan korundu.'});
      return;
    }
    const result = (config.longCargo ? runLongCargo : runPacking)(rows, config, strategy);
    if (strategy && !validatePmcCandidate(rows, config, result).valid) {
      self.postMessage({ error: 'Kayıtlı yerleşim mevcut ayarlarla doğrulanamadı.' });
      return;
    }
    const measured=stampPlannerResult(result,data.rows,data.config);
    const evaluation=evaluateCandidate({originalRows:data.rows,result:measured,currentConfiguration:data.config,action:config.longCargo?'research':'accept-standard'});
    self.postMessage({result:measured,evaluation});
  } catch {
    self.postMessage({ error: 'Hesaplama tamamlanamadı. Girdileri kontrol edip yeniden deneyin.' });
  }
};
