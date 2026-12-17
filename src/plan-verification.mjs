import {calculationWorker} from './profiles/calculation-worker.mjs';
export const unmarkedConfig = ({ aiApplied, ...config }) => config;
export const packingSignature = (rows, config) => JSON.stringify([rows, unmarkedConfig(config)]);
export async function measuredEngine(input, signal) {
  if (signal.aborted) throw signal.reason;
  return new Promise((resolve, reject) => {
    let timer;
    const worker = calculationWorker('verify',()=>new Worker(new URL('./plan-check-worker.mjs', import.meta.url), { type: 'module' }));
    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => { stop(); reject(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = ({data}) => {
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = () => { stop(); reject(new Error('Yerleşim doğrulayıcısı çalışmadı.')); };
    timer = setTimeout(() => { stop(); reject(new Error('Yerleşim hesaplama süresi doldu.')); }, 30000);
    try { worker.postMessage(input); }
    catch (error) { stop(); reject(error); }
  });
}
