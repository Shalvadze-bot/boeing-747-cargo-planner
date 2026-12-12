import {databaseMode, startProfileSession} from './profiles/profile-session.mjs';

async function start() {
  if (databaseMode) await startProfileSession();
  // Import the unchanged UI (and its CSS) only after locking the session.
  await import('./mount.jsx');
}

start().catch(() => {
  document.getElementById('root').textContent =
    'Planlayıcı başlatılamadı. Kayıtlarınız korunuyor. Lütfen sayfayı yenileyin.';
});
