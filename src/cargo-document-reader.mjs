export const LIMITS = { bytes: 15 * 1024 * 1024, pages: 8, pixels: 12000000 };
export function checkFile(file) {
  if (!file || file.size > LIMITS.bytes || file.size === 0) throw new Error('Boş dosya veya dosya 15 MB sınırını aşıyor.');
  if (!['application/pdf','image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('Yalnızca PDF, PNG, JPEG veya WebP seçin.');
}
// PDF.js 6 exposes destruction on the loading task, not PDFDocumentProxy.
export async function disposePdfLoadingTask(loading) {
  try { await loading?.destroy(); } catch { /* Cleanup must not replace extraction output. */ }
}
export async function readCargoDocument(file, { signal, onProgress = () => {}, forceOcr = false, onPage } = {}) {
  checkFile(file);
  let worker, pdf, loading, bitmap;
  const abort = () => { if (worker) Promise.resolve(worker.terminate()).catch(() => {}); void disposePdfLoadingTask(loading); };
  const check = () => { if (signal?.aborted) throw new DOMException('İptal edildi','AbortError'); };
  signal?.addEventListener('abort',abort,{once:true});
  async function ocr(input) {
    check();
    if (!worker) {
      const { createWorker } = await import('tesseract.js');
      check();
      const assets = new URL(`${import.meta.env.BASE_URL}ocr/`, window.location.href).href;
      worker = await createWorker('eng', 1, { workerPath: `${assets}worker.min.js`, corePath: assets, langPath: assets, workerBlobURL: false, gzip: true, logger: info => { if (!signal?.aborted && info.status === 'recognizing text') onProgress(`Metin okunuyor: %${Math.round(info.progress * 100)}`); } });
      check();
    }
    const { data } = await worker.recognize(input);
    check();
    return data.text;
  }
  try {
    check();
    if (file.type !== 'application/pdf') {
      bitmap = await createImageBitmap(file); check();
      if (bitmap.width * bitmap.height > LIMITS.pixels) throw new Error('Görsel 12 megapiksel sınırını aşıyor. Küçültüp tekrar deneyin.');
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap,0,0);
      return await ocr(canvas);
    }
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    check(); pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    loading = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useSystemFonts: true });
    check(); pdf = await loading.promise; check();
    const pageLimit=onPage?24:LIMITS.pages;
    if (pdf.numPages > pageLimit) throw new Error(`PDF en fazla ${pageLimit} sayfa olabilir. Gerekli sayfaları ayrı dosya olarak seçin.`);
    const output = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      check(); onProgress(`PDF sayfası ${index}/${pdf.numPages} okunuyor`);
      let page;
      try{page=await pdf.getPage(index);}
      catch(error){
        check();
        if(!onPage)throw error;
        if(await onPage({index,total:pdf.numPages,unreadable:true})===false)break;
        continue;
      }
      let canvas;
      async function render(pixels=3200000){
        check();
        if(canvas)return canvas;
        const original=page.getViewport({scale:1});
        const scale=Math.min(2.5,Math.sqrt(pixels/(original.width*original.height)),4096/Math.max(original.width,original.height));
        const viewport=page.getViewport({scale});
        const surface=document.createElement('canvas');
        surface.width=Math.ceil(viewport.width);surface.height=Math.ceil(viewport.height);
        await page.render({canvasContext:surface.getContext('2d'),viewport,background:'white'}).promise;
        check();
        canvas=surface;
        return canvas;
      }
      async function text(){
        check();
        const content = await page.getTextContent();
        let value='',lastY=null;
        for (const item of content.items) {
          if (!('str' in item)) continue;
          const y = item.transform[5];
          if (lastY !== null && Math.abs(y-lastY) > 3) value+='\n';
          value+=item.str+(item.hasEOL?'\n':' ');lastY=y;
        }
        if(forceOcr||value.replace(/\s/g,'').length<20)return ocr(await render());
        return value;
      }
      try{
        if(onPage){
          async function retryText(){
            if(!canvas)return '';
            canvas.width=canvas.height=0;
            canvas=null;
            return ocr(await render(5400000));
          }
          if(await onPage({index,total:pdf.numPages,text,retryText})===false)break;
        }else output.push(await text());
      }finally{
        if(canvas)canvas.width=canvas.height=0;
        page.cleanup();
      }
    }
    return output.join('\n\n').slice(0,100000);
  } finally {
    signal?.removeEventListener('abort',abort);
    bitmap?.close();
    if (worker) await worker.terminate().catch(() => {});
    await disposePdfLoadingTask(loading);
  }
}
