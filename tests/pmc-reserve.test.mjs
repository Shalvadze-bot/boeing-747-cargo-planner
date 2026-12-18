import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {demo} from './hub-fixtures/examples.mjs';
import {emptyDeckIssue,explainMissing} from '../src/packing/next/unplaced.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';

test('standard search reserves work and keeps oversized IDs outside repair',()=>{
  const {rows,config}=demo('mor');
  const scenario={config:{...config,maxPallets:null},rows:[
    {...rows[0],id:'A',length:210,width:142,height:105,quantity:60,weight:null},
    {...rows[0],id:'B',length:321,width:112,height:98,quantity:2,weight:null}]};
  const d=solveStudy(scenario.rows,scenario.config,{goal:'recommended',priority:'balance'});
  const n=d.diagnostics.next;
  assert.equal(n.reserve,36000);
  assert.ok(n.startWork<=84000);
  assert.ok(n.counters.iterations>0&&n.repairWork>0);
  assert.ok(n.startWork+n.repairWork<=120000);
  assert.equal(d.evaluation.permitted,true);
  validateTrial(scenario,d.result);
  witnessFor(scenario,d.result);
  const blocked=d.result.unplaced.filter(b=>b.rowId==='B');
  assert.equal(blocked.length,2);
  for(const b of blocked)assert.match(b.reason,/321 cm.*300,5 cm/);
});
test('only definitive geometry failures exclude a face',()=>{
  const p={item:{length:210,width:210,height:230},faces:[{w:210,l:210,h:230}]};
  assert.match(emptyDeckIssue(p),/kontur/);
  p.faces.push({w:60,l:120,h:130});
  assert.equal(emptyDeckIssue(p),null);
  const reason=explainMissing(p,null,{input:{}},{maxPallets:1},{pallets:[{}]},true,1);
  assert.match(reason,/Palet sınırına.*Kilitli.*işlem sınırına/);
  assert.match(explainMissing(p,null,{input:{maxGross:100}},{},{},false,0),/bilinmediği/);
});
