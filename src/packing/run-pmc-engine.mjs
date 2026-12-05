import { isSingleLayerEngine,V3_DEFAULT_FEATURES } from './engine-modes.mjs';
import { runPacking } from '../pmc-engine.mjs';
import { runLongCargo } from '../pmc-long-cargo.mjs';
import { runPackingV2 } from './optimizer-v2.mjs';

export function runPmcEngine(rows, config, strategy, options) {
  if (isSingleLayerEngine(config.packingEngine)) {
    const features=config.packingEngine==='v3'
      ? Object.fromEntries(Object.entries(V3_DEFAULT_FEATURES).map(([key,value])=>
          [key,config.researchFeatures?.[key]??value]))
      : {};
    return runPackingV2(rows,config,{timeBudgetMs:25_000,...features,...options,hint:strategy});
  }
  if (config.longCargo) return runLongCargo(rows,config,strategy);
  return runPacking(rows,config,strategy);
}
