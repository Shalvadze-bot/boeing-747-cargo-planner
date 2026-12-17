import {acceptWorkerProfile} from './profile-session.mjs';

// One calculation per Worker. Pin before module-level engine constants resolve.
self.onmessage=async ({data})=>{
  self.onmessage=null;
  if(data.confirmStart)self.postMessage({type:'cargo-worker-ready'});
  try {
    await acceptWorkerProfile(data.profileSession);
  } catch {
    self.postMessage({error:'Hesaplama profili doğrulanamadı. Mevcut plan korundu. (PMC-02)'});
    return;
  }
  try {
    switch(data.task) {
      case 'pmc': await import('../pmc-worker.mjs');break;
      case 'verify': await import('../plan-check-worker.mjs');break;
      default: throw new Error();
    }
    const run=self.onmessage;
    self.onmessage=null;
    run({data:data.input});
  } catch {
    self.postMessage({error:'Hesaplama modülü başlatılamadı. Mevcut plan korundu. (PMC-03)'});
  }
};
