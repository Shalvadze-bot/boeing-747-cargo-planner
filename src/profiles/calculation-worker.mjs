import {currentProfileSession} from './profile-session.mjs';

// One request per worker. Retry a failed script load only, never a profile
// rejection, validation failure or a calculation that already started.
export function startCalculationWorker(createClassic,createModule,task,profileSession){
  let active, timer, stopped=false, sent=false;
  function dispose(){
    clearTimeout(timer);
    active?.terminate();
    active=null;
  }
  const client={
    terminate(){stopped=true;dispose()},
    postMessage(input){
      if(stopped||sent)return;
      sent=true;
      const payload=structuredClone({task,profileSession,input});
      function launch(backup){
        if(stopped)return;
        let worker,started=false;
        const failed=event=>{
          if(stopped||active!==worker)return;
          dispose();
          if(!backup&&!started)launch(true);
          else client.onerror?.(event);
        };
        try{
          active=worker=backup?createModule():createClassic();
          worker.onerror=worker.onmessageerror=failed;
          worker.onmessage=event=>{
            if(stopped||active!==worker)return;
            clearTimeout(timer);
            if(event.data?.type==='cargo-worker-ready'){started=true;return}
            client.onmessage?.(event);
          };
          if(!backup)timer=setTimeout(()=>failed(new Error('worker start timeout')),7000);
          worker.postMessage({...payload,confirmStart:!backup});
        }catch(error){
          if(!worker)active=worker=null;
          failed(error);
        }
      }
      launch(false);
    },
  };
  return client;
}

export function calculationWorker(task,localFactory) {
  const profileSession=currentProfileSession();
  if(!profileSession) return localFactory();
  // Stable path across releases, with a query for the current browser build.
  const build=encodeURIComponent(import.meta.url.split('/').pop().split('?')[0]);
  return startCalculationWorker(
    ()=>new Worker('/assets/cargo-calculation-v1.js?v='+build),
    ()=>new Worker(new URL('./profile-worker.mjs',import.meta.url),{type:'module'}),
    task,profileSession
  );
}
