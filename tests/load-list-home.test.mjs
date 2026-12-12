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
  await build({ entryPoints: ['src/CloudPlanGate.jsx'], outfile: output, bundle: true,
    loader: { '.css': 'empty' }, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'planner-controls', setup(builder) {
      builder.onResolve({ filter: /^\.\/App$/ }, () => ({ path: 'planner', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'jsx', resolveDir: process.cwd(),
        contents: 'export function App(p){return <><output aria-label="plan-mode">{p.viewOnly ? "viewer" : "editor"}</output><h1>{p.cloudProjectName}</h1>{p.activityPanel}<button onClick={p.onGoProjects}>Listeler</button><button onClick={p.onSaveProject}>Kaydet</button></>}' }));
    } }] });
  const { CloudPlanGate } = await import(pathToFileURL(output));
  const root = createRoot(document.querySelector('#root'));
  t.after(async () => { await act(() => root.unmount()); dom.window.close(); await rm(output); });
  const payload = { version: 1, aircraft: null, pmc: null, recovery: [] };
  const record = { id:'test', name:'İlk liste', last_changed_by:'Test düzenleyici', online_count:3, can_edit:true, updated_at:new Date().toISOString(), payload };
  let records = [record];
  const writes = [];
  globalThis.fetch = async (url, options) => {
    let result;
    if (url.endsWith('?presence')) result = { updated_at: record.updated_at, online:[] };
    else if (options.method === 'GET') result = url.endsWith('/projects') ? { projects: records } : record;
    else {
      const body = JSON.parse(options.body);
      writes.push(body);
      result = options.method === 'POST' ? {...record,name:body.name,payload:body.payload} : { updated_at:record.updated_at };
    }
    return Response.json(result);
  };
  const mount = key => act(async () => root.render(React.createElement(CloudPlanGate, { key })));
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
    assert.equal(document.querySelector('.project-title'),null);
  });
});
