import { runPacking } from '../pmc-engine.mjs';
import { runLongCargo } from '../pmc-long-cargo.mjs';
import { runPackingV2 } from './optimizer-v2.mjs';

export function runPmcEngine(rows, config, strategy) {
  if (config.packingEngine==='v2') return runPackingV2(rows,config,{hint:strategy});
  if (config.longCargo) return runLongCargo(rows,config,strategy);
  return runPacking(rows,config,strategy);
}
