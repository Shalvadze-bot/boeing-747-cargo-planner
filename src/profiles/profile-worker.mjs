import {acceptWorkerProfile} from './profile-session.mjs';

// One calculation per Worker. Pin before module-level engine constants resolve.
self.onmessage=async ({data})=>{
  self.onmessage=null;
  try {
    await acceptWorkerProfile(data.profileSession);
    switch(data.task) {
      case 'pmc': await import('../pmc-worker.mjs');break;
      case 'ai': await import('../pmc-ai-worker.mjs');break;
      case 'aircraft': await import('../chat-aircraft-worker.mjs');break;
      default: throw new Error();
    }
    const run=self.onmessage;
    self.onmessage=null;
    run({data:data.input});
  } catch {
    self.postMessage({error:'Hesaplama profili doğrulanamadı. Mevcut plan korundu.'});
  }
};
