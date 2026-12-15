import {databaseMode, startProfileSession} from './profiles/profile-session.mjs';

async function start() {
  if (import.meta.env.BASE_URL === '/boeing-747-cargo-planner/' && location.hash.startsWith('#pdf=')) {
    const { decryptFile } = await import('./shared-list.mjs');
    const root = document.getElementById('root');
    document.title = 'Packing List · Cargo Planner';
    document.body.style.cssText = 'background:#0b192b;color:white;margin:0;font:16px system-ui';
    root.textContent = 'PDF açılıyor…';
    try {
      const pdf = await decryptFile(location.hash.slice(5));
      const url = URL.createObjectURL(new Blob([pdf],{type:'application/pdf'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'PACKING LIST.pdf';
      link.style.cssText = 'display:block;padding:16px;color:#ffd05a';
      link.textContent = 'Packing List · PDF indir';
      const frame = document.createElement('iframe');
      frame.title = 'Packing List';
      frame.style.cssText='border:0;width:100%;height:calc(100dvh - 60px)';
      frame.src=url;
      root.replaceChildren(link,frame);
    } catch (err) { root.textContent=err.message; }
    return;
  }
  if (databaseMode) await startProfileSession();
  // Import the unchanged UI (and its CSS) only after locking the session.
  await import('./mount.jsx');
}

start().catch(() => {
  document.getElementById('root').textContent =
    'Planlayıcı başlatılamadı. Kayıtlarınız korunuyor. Lütfen sayfayı yenileyin.';
});
