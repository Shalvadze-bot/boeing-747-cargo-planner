import {currentProfileSession} from './profile-session.mjs';

export function calculationWorker(task,localFactory) {
  const profileSession=currentProfileSession();
  if(!profileSession) return localFactory();
  const worker=new Worker(new URL('./profile-worker.mjs',import.meta.url),{type:'module'});
  const send=worker.postMessage.bind(worker);
  worker.postMessage=input=>send({task,input,profileSession});
  return worker;
}
