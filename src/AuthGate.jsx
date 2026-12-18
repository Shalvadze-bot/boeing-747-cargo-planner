import {startLogin,finishLogin} from './planner-routes.mjs';
import {authFetch,trackSession,watchSession} from './device-session.mjs';
import React,{useState,useEffect} from 'react';
import {AccountContext} from './AccountActions.jsx';
import {installScope} from './auth-storage.mjs';
const api=async(path,body)=>{
 const result=await authFetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await result.json();
 if(!result.ok)throw Error(data.error||'İşlem tamamlanamadı.');
 return data;
};
const notice=<footer className="cloud-simulation-note">SİMÜLASYON — Uçuş operasyonları için onaylı değildir. Gerçek yükleme için onaylı uçak ve operatör limitleri gerekir.</footer>;
const Benchmarks=React.lazy(()=>import('./benchmark/Benchmarks.jsx'));
function AdminPanel({close}){
 const [bench,setBench]=useState(false);
 const [users,setUsers]=useState([]),[email,setEmail]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const refresh=()=>api('admin').then(r=>setUsers(r.users)).catch(e=>setError(e.message));
 useEffect(()=>{void refresh()},[]);
 async function update(address,enabled){
  setBusy(true);setError('');
  try{await api('admin',{email:address,enabled});setEmail('');await refresh()}catch(e){setError(e.message)}finally{setBusy(false)}
 }
 if(bench)return <div className="overlay"><section className="dialog bench-dialog" role="dialog" aria-modal="true" aria-label="Algoritma testleri">
   <div className="bench-head"><button className="text-btn" type="button" onClick={()=>setBench(false)}>Kullanıcı yönetimi</button>
   <button className="text-btn" type="button" onClick={close}>Kapat</button></div>
   <React.Suspense fallback={<p role="status">Testler açılıyor…</p>}><Benchmarks/></React.Suspense>
 </section></div>;
 return <div className="overlay"><section className="dialog" role="dialog" aria-modal="true" aria-label="Kullanıcı yönetimi" style={{maxHeight:'85vh',overflow:'auto'}}><div className="bench-head"><h2>Kullanıcı yönetimi</h2>
 <button className="bench-launch" type="button" onClick={()=>setBench(true)}>Algoritma testleri</button></div>
 <p>Abone erişimi oluşturun veya kapatın. Yük listeleri ve sahiplik değişmez.</p>
 {error&&<p role="alert">{error}</p>}
 <form onSubmit={e=>{e.preventDefault();void update(email,true)}}><label>Abone e-posta adresi<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><button className="primary" disabled={busy}>Abone erişimi ekle</button></form>
 <table><thead><tr><th>Hesap</th><th>Rol</th><th>Durum</th></tr></thead><tbody>{users.map(u=><tr key={u.email}><td>{u.email}</td><td>{u.role==='admin'?'Admin':'Abone'}</td><td>{u.role==='admin'?(u.linked?'Aktif':'Hesap bekleniyor'):<button disabled={busy} onClick={()=>update(u.email,!u.enabled)}>{u.enabled?'Erişimi kapat':'Erişimi aç'}</button>}</td></tr>)}</tbody></table>
 <button className="text-btn" onClick={close}>Kapat</button></section></div>;
}
function retryModuleOnce(){
 try{
  const key='cargo-boot-retry';
  const last=Number(window.sessionStorage.getItem(key));
  if(last && Date.now()-last<120000)return false;
  window.sessionStorage.setItem(key,String(Date.now()));
  window.location.reload();
  return true;
 }catch{return false}
}
export function AuthGate({initial,onEnter}){
 const [remember,setRemember]=useState(false);
 const [member,setMember]=useState(initial.member),[guest,setGuest]=useState(false),[view,setView]=useState(null),[admin,setAdmin]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[email,setEmail]=useState(''),[step,setStep]=useState('email'),[code,setCode]=useState(''),[cooldown,setCooldown]=useState(0),[message,setMessage]=useState('');
 async function enter(who){
  let phase='CP-01';
  try{
   if(who)finishLogin();
   installScope(who);
   const planner=await onEnter(who,next=>{phase=next});
   setView(planner);setGuest(!who);
  }catch(reason){
   // A tab left open across a release can reference a retired module URL.
   // Retry only the boot page, never the OTP submission or a project write.
   if(phase==='CP-03' && reason?.name==='TypeError' && retryModuleOnce())return;
   const detail={
    'CP-01':'Tarayıcı depolama alanına erişilemedi.',
    'CP-02':'Uçak profili yüklenemedi veya doğrulanamadı.',
    'CP-03':'Planlayıcı dosyaları açılamadı.'
   }[phase];
   const code=phase==='CP-02' && /^(?:[0-9]{1,3}|REDIR|NET|PIN|DATA|SLOTS|BODY|REV|FORMAT|STATE)$/.test(reason?.profileStage)
    ? phase+'-'+reason.profileStage : phase;
   setError(detail+' ('+code+')');
  }
 }
 useEffect(()=>member?watchSession():undefined,[member]);
 useEffect(()=>{if(initial.member)void enter(initial.member);else startLogin()},[]);
 useEffect(()=>{if(cooldown<=0)return;const timer=setTimeout(()=>setCooldown(n=>Math.max(0,n-1)),1000);return()=>clearTimeout(timer)},[cooldown]);
 async function send(){
  setBusy(true);setError('');setMessage('');
  try{
   await api('otp/request',{email});
   setStep('code');setCode('');setCooldown(60);
   setMessage('E-posta adresiniz yetkiliyse kod gönderilir. Gelen kutusunu ve spam klasörünü kontrol edin.');
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 async function submit(e){
  e.preventDefault();
  if(step==='email'){await send();return}
  setBusy(true);setError('');
  try{
   const data=await api('otp/verify',{email,code,remember});
   trackSession(data);
   setMember(data.member);await enter(data.member);
  }catch(e){setError('Kod doğrulanamadı. Kodu kontrol edin veya yeni kod isteyin.')}finally{setBusy(false)}
 }
 async function leave(approved){
  if(approved!==true&&!guest&&!window.confirm('Çıkış yapılsın mı?'))return;
  try{await api('logout',{});window.history.replaceState(null,'','/giris');window.location.reload();return true}catch(e){setError(e.message);return false}
 }
 if(view)return guest?<>{view}<button onClick={leave}>Girişe dön</button></>:<AccountContext.Provider value={{member,showAdmin:close=>setAdmin(()=>close),hideAdmin:()=>setAdmin(false),leave}}>{error&&<p role="alert">{error}</p>}{view}{admin&&<AdminPanel close={admin}/>}</AccountContext.Provider>;
 if(member)return <main className="cloud-gate"><section className="cloud-card"><h1>{error?'Planlayıcı açılamadı':'Planlayıcı açılıyor'}</h1>
   {error&&<><p role="alert">{error}</p><p>Giriş doğrulandı. Yük listeleriniz korunuyor.</p>
    <button type="button" className="primary" onClick={()=>window.location.reload()}>Yeniden dene</button>{' '}
    <button type="button" onClick={leave}>Çıkış yap</button></>}</section>{notice}</main>;
 return <main className="cloud-gate"><section className="cloud-card"><h1>Cargo Planner</h1><h2>{step==='email'?'E-posta ile giriş':'Doğrulama kodu'}</h2>
 <form onSubmit={submit}><label>E-posta<input name="email" type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} readOnly={step==='code'} required maxLength={254}/></label>
 {step==='code'&&<label>6 haneli kod<input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,'').slice(0,6))} pattern="[0-9]{6}" maxLength={6} required/></label>}
 <label className="remember-device"><input type="checkbox" checked={remember} disabled={busy} onChange={e=>setRemember(e.target.checked)}/>
   <span>Beni bu cihazda hatırla<small>Yalnızca kişisel cihazlarında kullan.</small></span>
 </label>
 <button className="primary" disabled={busy||(step==='code'&&code.length!==6)}>{busy?'Bekleyin…':step==='email'?'Kod gönder':'Giriş yap'}</button></form>
 {step==='code'&&<><button className="text-btn" disabled={busy||cooldown>0} onClick={()=>void send()}>{cooldown>0?'Yeni kod iste ('+cooldown+' sn)':'Yeni kod iste'}</button><button className="text-btn" disabled={busy} onClick={()=>{setStep('email');setCode('');setMessage('');setError('')}}>E-posta adresini değiştir</button></>}
 {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
 </section>{notice}</main>;
}
