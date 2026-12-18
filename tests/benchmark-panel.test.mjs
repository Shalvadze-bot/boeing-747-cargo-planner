import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import history from '../worker/benchmark-history.json' with {type:'json'};

test('dashboard retries, compares, flags unsupported limits and stops the isolated worker',async()=>{
  const {window}=new JSDOM('<div id="root"></div>');
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const {createRoot}=await import('react-dom/client');
  const bundle=await build({entryPoints:['src/benchmark/Benchmarks.jsx'],define:{'import.meta.env':'{}','import.meta.url':'"https://example.test/"'},
    bundle:true,platform:'node',loader:{'.css':'empty'},external:['react'],write:false});
  const mod={exports:{}};
  new Function('module','require',bundle.outputFiles[0].text)(mod,createRequire(import.meta.url));
  const root=createRoot(document.querySelector('#root'));
  const find=s=>document.querySelector(s);
  const click=s=>act(()=>{find(s).click()});
  const original=globalThis.fetch;
  let calls=0,worker;
  globalThis.fetch=async(path,options)=>{
    assert.equal(path,'/api/auth/benchmarks');
    assert.equal(options.cache,'no-store');
    return ++calls===1?new Response('',{status:503}):Response.json(history);
  };
  globalThis.Worker=class {
    constructor(){worker=this;}
    postMessage(message){assert.deepEqual(Object.keys(message),['profile']);}
    terminate(){this.stopped=true;}
  };
  try{
    await act(async()=>root.render(React.createElement(mod.exports.default)));
    assert.ok(find('[role=alert]'));
    await click('.bench-launch');
    assert.equal(find('.bm-cases').children.length,Object.keys(history.cases).length);
    assert.match(find('.bm').textContent,/84 \/ 90/);
    await act(()=>{const el=find('select');el.value='119';el.dispatchEvent(new window.Event('change',{bubbles:true}));});
    assert.equal(find('tbody tr:nth-child(2) td').textContent,'32');
    await click('.bm-cases button:last-child');
    assert.match(find('[role=status]').textContent,/test yok/);
    await click('.bm-nav button:last-child');
    await click('.bm-device button');
    assert.ok(find('progress'));
    await click('.bm-device button');
    assert.ok(worker.stopped);
    await click('.bm-device button');
    const results=Object.fromEntries(Object.entries(history.cases).map(([k,c])=>[k,c.results[history.version]]));
    await act(()=>worker.onmessage({data:{results}}));
    assert.match(find('.bm-device').textContent,/6 \/ 6/);
    assert.ok(worker.stopped);
    await click('.bm-device button');
    await click('.bm-nav button:first-child');
    assert.ok(worker.stopped);
    assert.equal(calls,2);
  }finally{
    await act(()=>root.unmount());
    globalThis.fetch=original;delete globalThis.Worker;window.close();
  }
});
