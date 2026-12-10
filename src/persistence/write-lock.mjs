import {storageError} from './archive.mjs';
// Same origin-wide lock as the existing aircraft writer. Hold it only around
// synchronous storage transactions, never across workers or HTTP requests.
export function withLocalWriteLock(operation) {
  const locks=(globalThis.window?.navigator||globalThis.navigator)?.locks;
  if(!locks?.request)return Promise.reject(storageError('Güvenli kayıt kilidi kullanılamıyor. Mevcut kayıt korundu.'));
  return locks.request('cargo-demo-write-v1',{mode:'exclusive'},operation);
}
