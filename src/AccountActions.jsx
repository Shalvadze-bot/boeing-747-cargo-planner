import React,{createContext,useContext} from 'react';
export const AccountContext=createContext(null);
export function AccountActions(){
 const account=useContext(AccountContext);
 if(!account)return null;
 const {member,openAdmin,leave}=account;
 return <div className="auth-account-bar"><span title={member.email}>{member.email} · {member.role==='admin'?'Admin':'Abone'}</span>
 {member.role==='admin'&&<button type="button" onClick={openAdmin}>Yönetim paneli</button>}
 <button type="button" onClick={leave}>Çıkış yap</button></div>;
}
