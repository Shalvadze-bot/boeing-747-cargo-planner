// Only app-owned paths are accepted, including after sign-in.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function route(url=window.location.href){
 const u=new URL(url,'https://local.invalid');
 const path=u.pathname.replace(/\/+$/,'')||'/';
 const key=path.split('/')[2];
 if(path==='/yuk-listeleri')return {kind:'list',path};
 if(path.startsWith('/yuk-listeleri/')){
  if(!uuid.test(key)||path!=='/yuk-listeleri/'+key)return {kind:'list',path:'/yuk-listeleri'};
  return {kind:'project',id:key,path,mode:'pmc'};
 }
 if(path==='/yeni-yuk'){
  const flight=u.searchParams.get('gorunum')==='ucak';
  return {kind:'draft',mode:flight?'aircraft':'pmc',path:path+(flight?'?gorunum=ucak':'')};
 }
 if(path==='/admin')return {kind:'admin',path};
 if(path==='/paletleme'||path==='/ucak-yerlesimi'){
  const id=u.searchParams.get('liste');
  if(id!==null&&!uuid.test(id))return route('/yuk-listeleri');
  return {kind:id?'project':'home',id,mode:path==='/paletleme'?'pmc':'aircraft',path:path+(id?'?liste='+id:'')};
 }
 return {kind:'home',mode:'pmc',path:u.searchParams.get('pilot')==='02h'?'/?pilot=02h':'/'};
}
export function editorPath(mode,id,draft){
 if(draft)return '/yeni-yuk'+(mode==='aircraft'?'?gorunum=ucak':'');
 return (mode==='aircraft'?'/ucak-yerlesimi':'/paletleme')+(uuid.test(id)?'?liste='+id:'');
}
export function projectPath(id){return uuid.test(id)?'/yuk-listeleri/'+id:'/paletleme'}
export function startLogin(){
 const {history,location}=window;
 if(location.pathname!=='/giris'){
  history.replaceState({returnPath:route().path},'','/giris');
 }
}
export function finishLogin(){
 if(window.location.pathname==='/giris'){
  window.history.replaceState(null,'',route(window.history.state?.returnPath||'/').path);
 }
}

// Entries record their position so a cancelled Back/Forward can return to
// the actual entry, retaining the browser's forward history.
export function navigation(){
 const {history}=window;
 let index=history.state?.cargoIndex??0;
 let path=route().path;
 let restoring=false;
 function write(next,replace=false,id=null){
  if(restoring)return;
  const push=!replace&&path!==next;
  if(push)index++;
  path=next;
  history[push?'pushState':'replaceState']({cargoIndex:index,project:uuid.test(id)?id:null},'',path);
 }
 function listen(handle){
  function pop(){
   const next=history.state?.cargoIndex;
   if(restoring&&next===index){restoring=false;return}
   const to=route();
   if(to.kind==='home'&&history.state?.project&&uuid.test(history.state.project)){
    to.kind='project';to.id=history.state.project;
   }
   const delta=Number.isInteger(next)?next-index:0;
   function undo(){
    if(delta){restoring=true;history.go(-delta)}
    else write(path,true);
   }
   function accept(){index=next??index;path=to.path}
   handle({to,accept,undo});
  }
  window.addEventListener('popstate',pop);
  return ()=>window.removeEventListener('popstate',pop);
 }
 return {write,listen,get path(){return path}};
}
