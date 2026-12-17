import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {route,editorPath,projectPath,startLogin,finishLogin} from '../src/planner-routes.mjs';
const id='12345678-1234-4123-8123-123456789abc';
test('shared link survives sign-in, login never redirects to another host',()=>{
 const dom=new JSDOM('',{url:'https://example.test'+projectPath(id)});
 globalThis.window=dom.window;
 try{
  startLogin();startLogin();
  assert.equal(window.location.pathname,'/giris');
  finishLogin();
  assert.equal(window.location.pathname,'/yuk-listeleri/'+id);
  window.history.replaceState({returnPath:'https://other.test/'},'','/giris');
  finishLogin();
  assert.equal(window.location.href,'https://example.test/');
 }finally{dom.window.close();delete globalThis.window}
});
test('project and draft modes round trip, malformed project links do not select another project',()=>{
 for(const mode of ['pmc','aircraft']){
  const project=route(editorPath(mode,id,false));
  assert.equal(project.mode,mode);
  assert.equal(project.id,id);
  const draft=route(editorPath(mode,null,true));
  assert.equal(draft.mode,mode);
  assert.equal(draft.kind,'draft');
 }
 assert.equal(route('/yuk-listeleri/not-a-project').kind,'list');
 assert.equal(route('/paletleme?liste=invalid').kind,'list');
 assert.equal(route('/admin').kind,'admin');
 assert.equal(route('/').path,'/');
});
