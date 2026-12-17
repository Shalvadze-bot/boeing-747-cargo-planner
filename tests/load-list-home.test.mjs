import {installStorageLocks} from './helpers/storage-locks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';

test('aircraft home, list navigation, save in place and first list creation', async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test/' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document,
    localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  installStorageLocks(dom.window);
const { createRoot } = await import('react-dom/client');
  const output = resolve('node_modules/.cache/list-home-' + process.pid + '.mjs');
  await mkdir(resolve('node_modules/.cache'), { recursive: true });
  await build({ stdin:{contents:"export {CloudPlanGate} from './src/CloudPlanGate.jsx'; export {AccountContext} from './src/AccountActions.jsx';", resolveDir:process.cwd()}, outfile: output, bundle: true,
    loader: { '.css': 'empty' }, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'planner-controls', setup(builder) {
      builder.onResolve({ filter: /^\.\/App$/ }, () => ({ path: 'planner', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'jsx', resolveDir: process.cwd(),
        contents: 'import {AccountActions} from "./src/AccountActions.jsx";export function App(p){return <><AccountActions/><output aria-label="plan-mode">{p.viewOnly ? "viewer" : "editor"}</output><h1>{p.cloudProjectName}</h1>{p.activityPanel}<button onClick={p.onGoProjects}>Listeler</button><button onClick={p.onSaveProject}>Kaydet</button></>}' }));
    } }] });
  const { CloudPlanGate,AccountContext } = await import(pathToFileURL(output));
  const root = createRoot(document.querySelector('#root'));
  t.after(async () => { await act(() => root.unmount()); dom.window.close(); await rm(output); });
  const payload = { version: 1, aircraft: null, pmc: null, recovery: [] };
  const record = { id:'test', name:'İlk liste', last_changed_by:'Test düzenleyici', online_count:3, can_edit:true, updated_at:new Date().toISOString(), payload };
  let records = [record];
  const writes = [];
  let failSave=false;
  globalThis.fetch = async (url, options) => {
    let result;
    if (url.endsWith('?presence')) result = { updated_at: record.updated_at, online:[] };
    else if (options.method === 'GET') result = url.endsWith('/projects') ? { projects: records } : record;
    else {
      const body = JSON.parse(options.body);
      if(failSave)return Response.json({error:'offline'},{status:503});
      writes.push(body);
      if(options.method==='PATCH'&&body.name)return Response.json({...record,name:body.name});
      result = options.method === 'POST' ? {...record,name:body.name,payload:body.payload} : { updated_at:record.updated_at };
    }
    return Response.json(result);
  };
  const mount = (key,path='/') => {
    window.history.replaceState(null,'',path);
    return act(async () => root.render(React.createElement(CloudPlanGate, { key })));
  };
  const click = node => act(async () => node.click());
  const button = title => [...document.querySelectorAll('button')].find(b => b.textContent === title);
  const title = () => document.querySelector('h1').textContent;
  await mount('existing');
  assert.equal(title(), record.name);
  assert.ok(button('Görüntüleme erişimi'));
  assert.doesNotMatch(document.body.textContent, /Listeyi görüntüleyenler|evrimiçi|Test düzenleyici/i);
  assert.equal(writes.length, 0);
  await click(button('Kaydet'));
  assert.equal(writes.length, 1);
  assert.equal(title(), record.name);
  await click(button('Listeler'));
  assert.equal(title(), 'Yük listesi');
  assert.equal(document.querySelector('.online-card-count'), null);
  assert.doesNotMatch(document.body.textContent, /Test düzenleyici/);
  assert.equal(document.querySelectorAll('.cargo-nav').length, 1);
  assert.equal(document.querySelector('.warning'), null);
  for (const control of ['.cargo-nav-logo', '.cargo-nav-title', '.cargo-nav-model']) {
    await click(document.querySelector(control));
    assert.equal(title(), record.name);
    await click(button('Listeler'));
  }
  await click(button('Ana sayfaya dön'));
  assert.equal(title(), record.name);
  await t.test('only the separate action before delete starts rename',async()=>{
    await click(button('Listeler'));
    const before=writes.length;
    assert.equal(document.querySelector('.project-card h3 button'),null);
    assert.equal(button('Yeniden adlandır').nextElementSibling,button('Sil'));
    await click(button('Yeniden adlandır'));
    assert.equal(document.querySelector('.project-open'),null);
    await click(button('Vazgeç'));
    assert.equal(writes.length,before);
    await click(button('Yeniden adlandır'));
    const input=document.querySelector('.project-rename-form input');
    await act(async()=>{
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,'Ad testi');
      input.dispatchEvent(new window.Event('input',{bubbles:true}));
    });
    await click(button('Adı kaydet'));
    assert.deepEqual(writes.at(-1),{name:'Ad testi'});
    assert.equal(document.querySelector('.project-card h3').textContent,'Ad testi');
    await click(document.querySelector('.project-open'));
    assert.equal(title(),record.name);
  });
  await t.test('new list opens empty without a write, file import goes straight to the picker',async()=>{
    await click(button('Listeler'));
    const before=writes.length;
    await click(button('Yeni yük listesi'));
    assert.equal(title(),'Taslak');
    assert.deepEqual(JSON.parse(localStorage.getItem('cargo-pmc-v1')).rows,[]);
    assert.deepEqual(JSON.parse(localStorage.getItem('cargo-demo-a330-v1')).cargo,[]);
    assert.equal(document.querySelector('[role=dialog]'),null);
    await click(button('Listeler'));
    assert.equal(title(),'Yük listesi');
    let opened=0;
    const detect=e=>{if(e.target.type==='file')opened++;};
    document.addEventListener('click',detect);
    await click(button('Dosyadan içe aktar'));
    document.removeEventListener('click',detect);
    assert.equal(opened,1);
    const file=document.querySelector('input[type=file]');
    Object.defineProperty(file,'files',{value:[new File(['abc'],'Aralık.csv')]});
    await act(async()=>file.dispatchEvent(new window.Event('change',{bubbles:true})));
    assert.equal(document.querySelector('.cargo-import-form input[maxlength]').value,'Aralık');
    assert.equal(button('Manuel oluştur'),undefined);
    await click(button('Vazgeç'));
    assert.equal(writes.length,before);
    await click(button('Ana sayfaya dön'));
  });
  await t.test('edits stay local, exit requires a choice and failed saves keep the editor open',async()=>{
    const edit=rows=>act(async()=>{
      localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows}));
      window.dispatchEvent(new window.Event('cargo:local-plan-change'));
    });
    const before=writes.length;
    await edit([{id:'K01',length:143}]);
    await act(async()=>new Promise(resolve=>setTimeout(resolve,850)));
    assert.equal(writes.length,before);
    const unload=new window.Event('beforeunload',{cancelable:true});
    window.dispatchEvent(unload);
    assert.ok(unload.defaultPrevented);
    await click(button('Listeler'));
    assert.ok(document.querySelector('dialog[open]'));
    assert.deepEqual([...document.querySelectorAll('dialog button')].map(b=>b.textContent),['Vazgeç','Kaydetmeden devam et','Kaydet']);
    await click(button('Vazgeç'));
    assert.equal(title(),record.name);
    assert.equal(JSON.parse(localStorage.getItem('cargo-pmc-v1')).rows[0].length,143);
    await edit([]);
    await click(button('Listeler'));
    await click(button('Kaydetmeden devam et'));
    assert.equal(writes.length,before);
    assert.equal(title(),'Yük listesi');
    await click(button('Ana sayfaya dön'));
    assert.equal(localStorage.getItem('cargo-pmc-v1'),null);
    await edit([{id:'K01',length:185}]);
    await click(button('Listeler'));
    failSave=true;
    await click(document.querySelector('dialog button.primary'));
    assert.equal(title(),record.name);
    assert.ok(document.querySelector('dialog [role=alert]'));
    failSave=false;
    await click(document.querySelector('dialog button.primary'));
    assert.equal(writes.length,before+1);
    assert.equal(writes.at(-1).payload.pmc.rows[0].length,185);
    assert.equal(title(),'Yük listesi');
    await click(button('Ana sayfaya dön'));
    await click(button('Listeler'));
    assert.equal(writes.length,before+1);
  });
  await t.test('logout waits for the discard decision without saving',async()=>{
    window.history.replaceState(null,'','/');
    const logouts=[];
    const account={member:{email:'test@example.test'},leave:async confirmed=>{logouts.push(confirmed);return true;}};
    await act(async()=>root.render(React.createElement(AccountContext.Provider,{value:account},React.createElement(CloudPlanGate))));
    const before=writes.length;
    localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[]}));
    await click(button('Çıkış yap'));
    assert.equal(logouts.length,0);
    await click(button('Vazgeç'));
    assert.equal(logouts.length,0);
    await click(button('Çıkış yap'));
    await click(button('Kaydetmeden devam et'));
    assert.deepEqual(logouts,[true]);
    assert.equal(writes.length,before);
  });
  records = [];
  await mount('empty');
  assert.equal(title(), 'Taslak');
  const before = writes.length;
  await click(button('Kaydet'));
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(writes.length, before);
  const input = dialog.querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Yeni liste');
    input.dispatchEvent(new dom.window.Event('input', { bubbles:true }));
  });
  await click(dialog.querySelector('button.primary'));
  assert.equal(writes.at(-1).name, 'Yeni liste');
  assert.equal(title(), 'Yeni liste');

  await t.test('a view-only project opens but cannot save through the cloud gate', async () => {
    record.can_edit = false;
    records = [record];
    const writesBeforeView = writes.length;
    await mount('viewer');
    assert.equal(title(),record.name);
    assert.equal(document.querySelector('[aria-label="plan-mode"]').textContent,'viewer');
    assert.equal(button('Görüntüleme erişimi'),undefined);
    await click(button('Kaydet'));
    assert.equal(writes.length,writesBeforeView);
    await click(button('Listeler'));
    assert.equal(title(),'Yük listesi');
    assert.equal(document.querySelector('.project-delete'),null);
    assert.equal(document.querySelector('.project-action'),null);
  });
  await t.test('deep link, navigation history and unsaved changes',async()=>{
    const id='11111111-1111-4111-8111-111111111111';
    const path='/yuk-listeleri/'+id;
    record.id=id;record.can_edit=true;
    const move=direction=>act(async()=>{
      const done=new Promise(resolve=>window.addEventListener('popstate',resolve,{once:true}));
      window.history[direction]();
      await done;
    });
    const before=writes.length;
    await mount('index','/yuk-listeleri');
    assert.equal(title(),'Yük listesi');
    await click(document.querySelector('.project-open'));
    assert.equal(window.location.pathname,path);
    await mount('direct',path);
    assert.equal(title(),record.name);
    await click(button('Listeler'));
    await click(document.querySelector('.project-open'));
    const edit=()=>act(async()=>{
      localStorage.setItem('cargo-pmc-v1',JSON.stringify({version:1,rows:[{id:'K01',length:143}]}));
      window.dispatchEvent(new window.Event('cargo:local-plan-change'));
    });
    await edit();
    await move('back');
    assert.ok(document.querySelector('dialog.save-choice'));
    const restored=new Promise(resolve=>window.addEventListener('popstate',resolve,{once:true}));
    await click(button('Vazgeç'));await act(async()=>{await restored});
    assert.equal(window.location.pathname,path);
    assert.equal(title(),record.name);
    await move('back');
    await click(button('Kaydetmeden devam et'));
    assert.equal(title(),'Yük listesi');
    assert.equal(writes.length,before);
    await move('forward');
    assert.equal(title(),record.name);
    await edit();await move('back');
    await click(document.querySelector('dialog .primary'));
    assert.equal(writes.length,before+1);
    assert.equal(title(),'Yük listesi');
    await click(button('Yeni yük listesi'));
    assert.equal(window.location.pathname,'/yeni-yuk');
    await move('back');
    assert.equal(title(),'Yük listesi');
    await mount('wrong-id','/yuk-listeleri/22222222-2222-4222-8222-222222222222');
    assert.equal(title(),'Yük listesi');
    assert.equal(window.location.pathname,'/yuk-listeleri');
    assert.ok(document.querySelector('[role=alert]'));
  });
  await t.test('quota shows the fetched lists and allows reopening without a cloud save',async()=>{
    const proto=Object.getPrototypeOf(localStorage),set=proto.setItem;
    const original=localStorage.getItem('cargo-cache-session-v1');
    let block=true;
    proto.setItem=function(k,v){
      if((block&&k==='cargo-cache-transaction-v1')||k==='cargo-last-open-list')
        throw new DOMException('storage full','QuotaExceededError');
      return set.call(this,k,v);
    };
    try{
      record.id='second';
      const count=writes.length;
      await mount('full');
      assert.equal(title(),'Yük listesi');
      assert.match(document.querySelector('[role="alert"]').textContent,/tarayıcı alanı/);
      assert.equal(localStorage.getItem('cargo-cache-session-v1'),original);
      block=false;
      await click(document.querySelector('.project-open'));
      assert.equal(title(),record.name);
      assert.equal(localStorage.getItem('cargo-cache-project-v1'),'second');
      assert.notEqual(localStorage.getItem('cargo-cache-session-v1'),original);
      assert.equal(writes.length,count);
    }finally{proto.setItem=set;}
  });
});
