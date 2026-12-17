import {route} from './planner-routes.mjs';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {AuthGate} from './AuthGate.jsx';
import {databaseMode,startProfileSession} from './profiles/profile-session.mjs';
import {warmProjects} from './project-start.mjs';
import './styles.css';
import './auth.css';
export function mountAuth(initial){
 async function onEnter(member,stage){
  stage('CP-02');
  // AuthGate already installed this member's isolated storage scope.
  const startup=member&&databaseMode&&['home','admin'].includes(route().kind)?warmProjects():null;
  try{
  if(databaseMode) await startProfileSession();
  stage('CP-03');
  if(member){
   const {CloudPlanGate}=await import('./CloudPlanGate.jsx');
   return <CloudPlanGate independent startup={startup}/>;
  }
  const {default:PmcPlanner}=await import('./PmcPlanner.jsx');
  return <div className="app"><div className="auth-demo-title"><h1>PMC · 3D paletleme</h1><p>Misafir denemesi — yalnızca örnek çalışma, bulut kaydı yok.</p></div><PmcPlanner/ ><footer className="cloud-simulation-note">SİMÜLASYON — Uçuş operasyonları için onaylı değildir.</footer></div>;
  }catch(error){startup?.cancel();throw error;}
 }
 createRoot(document.getElementById('root')).render(<AuthGate initial={initial} onEnter={onEnter}/>);
}
