import test from 'node:test';
import assert from 'node:assert/strict';
import {dimensionTable,compareTotals,reconcileScans} from '../src/features/pmc/dimension-table.mjs';
import {checkManifestRow} from '../src/manifest-parser.mjs';
import {readManifestPreview} from '../src/features/pmc/read-manifest-preview.mjs';
const doc='Length Width Height Pcs\n1 100 X 50: XX 20 2\n2 100 x 50° X 20 3\nTotal MC: _0.500000MC\nTotal Pcs: 5pcs';
test('Noisy table retains duplicate dimensions and checks edits',()=>{
 const {rows,expected,complete}=dimensionTable(doc);
 assert.equal(complete,true);
 assert.deepEqual(rows.map(r=>r.unit),['cm','cm']);
 const mismatch=rs=>compareTotals(rs.map(checkManifestRow),expected).mismatch;
 assert.equal(mismatch(rows),false);
 assert.equal(mismatch(rows.slice(1)),true);
 assert.equal(mismatch([{...rows[0],quantity:'1'},rows[1]]),true);
 assert.equal(mismatch([{...rows[0],c:'21'},rows[1]]),true);
 assert.equal(dimensionTable(doc.split('Total MC')[0]).rows[0].unit,'');
 assert.equal(dimensionTable(doc.replace('Length','Weight')),null);
});
test('Only replace a partial scan with a validated second pass',async()=>{
 const scan=async(_,o)=>o.onPage({index:1,total:1,text:async()=>doc.replace('100 X','bad X'),retryText:async()=>doc});
 const result=await readManifestPreview({type:'application/pdf'},{scan,ai:false,signal:new AbortController().signal});
 assert.equal(result.rows.length,2);
 assert.equal(result.expected.pieces,5);
});
test('Only recover separator noise with both totals, keeping the original lines',()=>{
 const noisy=doc.replace('50: XX','50. -X').replace('50° X','50: +X').replace('20 3','20 3 :');
 const result=dimensionTable(noisy);
 assert.equal(result.complete,true);
 assert.deepEqual(result.rows.map(r=>r.quantity),['2','3']);
 assert.equal(result.rows[0].source,noisy.split('\n')[1]);
 for(const bad of [noisy.replace('5pcs','6pcs'),noisy.replace('0.500000','0.400000'),noisy.split('Total MC')[0],noisy.replace('20 3','20 -3')]){
  assert.ok(!dimensionTable(bad)?.complete);
 }
});
test('Recover complementary numbered scans without guessing or merging identical cargo',async()=>{
 const all='Length Width Height Pcs\n1 100 X 50 X 20 2\n2 100 X 50 X 20 3\n3 100 X 50 X 20 4\nTotal MC: 0.900000MC\nTotal Pcs: 9pcs';
 const a=all.replace('2 100','2 unreadable'),b=all.replace('3 100','3 unreadable');
 const scan=async(_,o)=>o.onPage({index:1,total:1,text:async()=>a,retryText:async()=>b});
 const result=await readManifestPreview({type:'application/pdf'},{scan,signal:new AbortController().signal});
 assert.deepEqual(result.rows.map(r=>r.quantity),['2','3','4']);
 assert.equal(result.capped,false);
 for(const bad of [b.replace('1 100','1 101'),b.replace('9pcs','8pcs'),b.replace('2 100','4 100'),b.replace('2 100','100'),b.replace('2 100','1 100'),b.replace('20 3','20 5')]){
  assert.equal(reconcileScans(a,bad),null);
 }
});
