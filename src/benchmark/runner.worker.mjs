import {acceptWorkerProfile,databaseMode} from '../profiles/profile-session.mjs';
self.onmessage=async({data})=>{
  self.onmessage=null;
  try{
    if(data.profile)await acceptWorkerProfile(data.profile);
    else if(databaseMode)throw Error('Profil eksik');
    const {runSuite}=await import('./suite.mjs');
    self.postMessage({results:runSuite(progress=>self.postMessage({progress}))});
  }catch{self.postMessage({error:true});}
};
