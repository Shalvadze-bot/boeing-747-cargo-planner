import test from 'node:test';
import assert from 'node:assert/strict';
import { readSheet } from 'read-excel-file/node';
import { strFromU8, unzipSync } from 'fflate';
import { createPmcWorkbook } from '../src/pmc-workbook.mjs';
import { DEFAULT_CONFIG, runPacking } from '../src/pmc-engine.mjs';

test('creates a real three-tab workbook with full plan values and literal load names', async () => {
  const text = '=1+1 & <Kutu> Çığ';
  const plan = runPacking([
    {id:'TEST-A',name:text,width:80,length:100,height:60,quantity:2,weight:120},
    {id:'TEST-B',name:'Ağırlık bilinmiyor',width:60,length:60,height:55,quantity:1,weight:null},
    {id:'TEST-C',name:'Sığmayan yük',width:401,length:455,height:302,quantity:1,weight:20},
  ], DEFAULT_CONFIG);
  assert.equal(plan.errors.length,0);
  assert.equal(plan.placements.length,3);
  assert.equal(plan.unplaced.length,1);
  const bytes = createPmcWorkbook(plan);
  const data = Buffer.from(bytes);
  const summary = await readSheet(data,'Palet özeti');
  const placed = await readSheet(data,'Parça yerleşimleri');
  const unplaced = await readSheet(data,'Yerleşmeyen yükler');
  assert.equal(summary.find(row=>row[0]==='Toplam istenen parça')[1],4);
  assert.match(summary[1][0],/Uçuş operasyonları için onaylı değildir/);
  assert.equal(placed.length,4);
  assert.equal(placed.find(row=>row[2]===text)[11],120);
  assert.equal(placed.find(row=>row[2]==='Ağırlık bilinmiyor')[11],null);
  assert.equal(unplaced[1][2],'Sığmayan yük');
  const files = unzipSync(bytes);
  const placementXml = strFromU8(files['xl/worksheets/sheet2.xml']);
  assert.doesNotMatch(placementXml,/<f[\s>]/);
  assert.match(placementXml,/=1\+1 &amp; &lt;Kutu&gt; Çığ/);
  assert.match(placementXml,/<autoFilter ref="A1:O4"/);
});
