import test from 'node:test';
import assert from 'node:assert/strict';
import { checkManifestRow, extractTable, parseCsv } from '../src/manifest-parser.mjs';
import { runPacking } from '../src/pmc-engine.mjs';
import { repackOnePmc, samePieceSet } from '../src/repack-single.mjs';
import { validatePmcCandidate } from '../src/pmc-candidate-validation.mjs';
import { syntheticRows, syntheticConfig } from '../scripts/packing-fixture.mjs';
test('quoted CSV and Excel-shaped tables preserve explicit dimensions and per-piece weights',()=>{
  const csv='Name,L (cm),W (cm),H (cm),Qty,Gross Weight KGS\n"Crate, 1",120,80,60,1,42\nGroup,110,70,55,2,80';
  const rows=extractTable(parseCsv(csv,','));
  assert.equal(rows.length,2);
  assert.deepEqual(checkManifestRow(rows[0]).row,{name:'Crate, 1',length:120,width:80,height:60,quantity:1,weight:42,allowRotation:true,orientationMode:'all',stackable:true});
  assert.equal(checkManifestRow(rows[1]).row.weight,null);
  const noUnit=extractTable([['L','W','H','Qty'],[5,5,5,1]])[0];
  assert.match(checkManifestRow(noUnit).errors.join(' '),/Birimi seçin/);
  assert.equal(checkManifestRow({...rows[0],weight:'-3'}).row,null);
});

test('a selected PMC can be repacked without changing cargo identity or positions elsewhere',()=>{
  const original=runPacking(syntheticRows,syntheticConfig);
  const result=repackOnePmc(syntheticRows,syntheticConfig,original,0,'narrow_first');
  assert.ok(result);
  assert.ok(samePieceSet(result,original));
  assert.deepEqual(result.pallets[1],original.pallets[1]);
  assert.notDeepEqual(result.pallets[0].items,original.pallets[0].items);
  assert.equal(validatePmcCandidate(syntheticRows,syntheticConfig,result).valid,true);
});
