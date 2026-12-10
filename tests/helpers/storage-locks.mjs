// Serialize injected browser-storage transactions in jsdom, as Web Locks does.
export function installStorageLocks(window) {
  let pending=Promise.resolve();
  Object.defineProperty(window.navigator,'locks',{configurable:true,value:{request(_name,_options,operation){
    const next=pending.then(operation);pending=next.catch(()=>{});return next;
  }}});
}
