import {initialSession} from './device-session.mjs';
import {databaseMode, startProfileSession} from './profiles/profile-session.mjs';

async function start() {
  if (databaseMode) {
    // Only public UI code loads alongside the session check. No engine or data.
    const ui=import('./auth-entry.jsx');
    ui.catch(()=>{}); // Legacy mode may never consume this promise.
    const response=await fetch('/api/auth/session',{cache:'no-store'});
    if(response.ok){
      const status=await response.json();
      if(status.mode==='independent'){
        const [{mountAuth},initial]=await Promise.all([ui,initialSession(status)]);
        mountAuth(initial);
        return;
      }
      if(status.mode!=='legacy')throw Error('Invalid auth mode');
    }else if(response.status!==404)throw Error('Auth unavailable');
    await startProfileSession();
  }
  // Import the unchanged UI (and its CSS) only after locking the session.
  await import('./mount.jsx');
}

start().catch(() => {
  document.getElementById('root').textContent =
    'Planlayıcı başlatılamadı. Kayıtlarınız korunuyor. Lütfen sayfayı yenileyin.';
});
