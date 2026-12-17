import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker/index.js';
import {readManifestPreview} from '../src/features/pmc/read-manifest-preview.mjs';
test('retired endpoints return 404 without external calls, ledger or asset access',async()=>{
 const old=globalThis.fetch;
 let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('Unexpected request')};
 try{
  for(const route of ['status','propose','document-import','chat','chat/stream']){
   const r=await worker.fetch(new Request('https://example.test/api/ai/'+route,{method:route==='status'?'GET':'POST',headers:{accept:'text/html'}}),{});
   assert.equal(r.status,404);
  }
  assert.equal(calls,0);
 }finally{globalThis.fetch=old}
});
test('local import preserves ranges and repeated items and warns on unreadable pages',async()=>{
 const scan=async(_,o)=>{
  for(let index=1;index<=4;index++)if(await o.onPage({index,total:4,unreadable:index===3,text:async()=>{
    assert.notEqual(index,1);return 'Length Width Height Pcs\n1 100 X 50 X 20 2\nTotal MC: 0.2\nTotal Pcs: 2';
  }})===false)break;
 };
 const result=await readManifestPreview({type:'application/pdf'},{firstPage:2,scan,signal:new AbortController().signal});
 assert.equal(result.rows.length,2);
 assert.equal(result.capped,true);
 assert.match(result.warning,/sayfalar: 3/);
 assert.equal(result.rows[0].unit,'cm');
});
test('local PDF limit and CSV reading work without network',async()=>{
 const signal=new AbortController().signal;
 const scan=async(_,o)=>o.onPage({index:1,total:1,text:async()=>Array(101).fill('20 x 10 x 30 cm').join('\n')});
 const pdf=await readManifestPreview({type:'application/pdf'},{scan,signal});
 assert.equal(pdf.rows.length,100);assert.equal(pdf.capped,true);
 const csv=await readManifestPreview(new File(['Length (cm),Width (cm),Height (cm),Pcs\n10,20,30,4'],'test.csv',{type:'text/csv'}),{signal});
 assert.equal(csv.rows[0].quantity,'4');
});
