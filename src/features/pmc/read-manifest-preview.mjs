import {readCargoDocument} from '../../cargo-document-reader.mjs';
import {parseCargoText} from '../../cargo-import-parser.mjs';
import {MAX_ROWS} from '../../manifest-parser.mjs';

import {dimensionTable,reconcileScans} from './dimension-table.mjs';
const readLocal=async (...args)=>(await import('../../local-manifest.mjs')).readLocalManifest(...args);
const empty='Yük satırı bulunamadı. Ölçülerin okunabildiği bir belge seçin.';
async function pdfPreview(file,{signal,progress,scan,firstPage,lastPage}){
  if(!Number.isInteger(firstPage)||firstPage<1||firstPage>24||
      (lastPage!=null&&(!Number.isInteger(lastPage)||lastPage<firstPage||lastPage>24))){
    throw Error('Geçerli bir PDF sayfa aralığı seçin (1–24).');
  }
  const rows=[],warnings=[],localPages=[],missing=[],incomplete=[];
  let expected=null,overflow=false,totalPages=0,overflowMessage="";
  await scan(file,{signal,onProgress:progress,onPage:async({index,total,text,unreadable,retryText})=>{
    signal.throwIfAborted();
    const end=lastPage??total;
    if(end>total||firstPage>total)throw Error(`PDF ${total} sayfa. Sayfa aralığını kontrol edin.`);
    if(index<firstPage)return;
    if(index>end)return false;
    totalPages=end-firstPage+1;
    if(unreadable){missing.push(index);return;}
    let data;
    localPages.push(index);
    progress(`Sayfa ${index}/${total} · Cihazda okunuyor…`);
    try{
      const content=await text();
      signal.throwIfAborted();
      let table=dimensionTable(content);
      if(retryText&&!table?.complete&&(table||/total\s*(pcs|mc|cbm)/i.test(content))){
        progress('Tablo daha yüksek çözünürlükte kontrol ediliyor…');
        try{
          const retry=await retryText();
          const second=dimensionTable(retry);
          if(second?.complete)table=second;
          else if(table&&second)table=reconcileScans(content,retry)??table;
        }catch{signal.throwIfAborted();}
      }
      if(table){
        if(total===1)expected=table.expected;
        if(table.gap)incomplete.push(index);
        if(!table.complete)warnings.push('Sayfa '+index+' · Eksik satır olabilir. Adet, birim ve hacim toplamlarını kontrol edin.');
        else warnings.push('Sayfa '+index+' · Ölçü birimi toplam hacimden çıkarıldı. Birimi doğrulayın.');
      }
      data={rows:table?.rows??parseCargoText(content,MAX_ROWS+1),capped:content.length>100000};
    }catch{
      signal.throwIfAborted();
      data={rows:[]};
    }

    if(!data.rows.length)missing.push(index);
    else if(data.capped)incomplete.push(index);
    const space=MAX_ROWS-rows.length;
    for(const row of data.rows.slice(0,space)){
      rows.push({...row,weight:row.weight??'',source:`Sayfa ${index} · Cihaz · ${row.source??''}`});
    }
    overflow=data.rows.length>space||(rows.length===MAX_ROWS&&index<end);
    if(overflow){
      overflowMessage=data.rows.length>space
        ? `Sayfa ${index} kısmen alındı. Bu sayfadan yalnızca ilk ${space} satır önizlemede.`
        : `Sayfa ${index} sonuna kadar okundu. Sonraki aralığı ${index+1}. sayfadan başlatın.`;
    }
    return !overflow&&index<end;
  }});
  signal.throwIfAborted();
  if(localPages.length)warnings.push('Cihazda okunan sayfalar: '+localPages.join(', ')+'. Adet, ölçü sırası, birim ve ağırlıkları kontrol edin.');
  if(missing.length)warnings.push('Yük satırı bulunamayan sayfalar: '+missing.join(', ')+'. Bu sayfaları belgeden doğrulayın.');
  if(incomplete.length)warnings.push('Kısmen okunan sayfalar: '+incomplete.join(', ')+'. Eksik satırları kontrol edin.');
  if(overflow)warnings.push('100 satır sınırına ulaşıldı. '+overflowMessage+' Eksik veya çift kayıt olmaması için daha küçük, kesişmeyen sayfa aralıklarıyla ayrı listeler oluşturun.');
  if(!rows.length)throw Error([...warnings,empty].join(' '));
  return {rows,expected,warning:warnings.join(' '),capped:!!(overflow||missing.length||incomplete.length),
    pages:{total:totalPages,local:localPages.length}};
}

export async function readManifestPreview(file,{signal,progress=()=>{},local=readLocal,
  scan=readCargoDocument,firstPage=1,lastPage=null}){
  signal.throwIfAborted();
  if(file.type==='application/pdf')return pdfPreview(file,{signal,progress,scan,firstPage,lastPage});
  const data=await local(file,signal,progress);
  signal.throwIfAborted();
  if(!data?.rows?.length)throw Error(empty);
  return data;
}
