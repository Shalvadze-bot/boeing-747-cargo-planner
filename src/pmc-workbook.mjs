import {evaluateCandidate} from './p03/candidate-gateway.mjs';
import { strToU8, zipSync } from 'fflate';
import { PMC } from './pmc-engine.mjs';

export const PMC_EXCEL_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006';
const prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xml = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[c]);
const column = n => n < 26 ? String.fromCharCode(65+n) : column(Math.floor(n/26)-1)+column(n%26);
const palletLabel = n => Number.isInteger(n) ? 'PMC ' + String(n+1).padStart(2,'0') : '';
const yesNo = value => value ? 'Evet' : 'Hayır';

function worksheet({rows, widths, filterRow}) {
  const cols = widths.map((width,i) => `<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('');
  const data = rows.map((row,i) => `<row r="${i+1}">${row.map((value,j) => {
    if (value == null) return '';
    const ref = column(j)+(i+1);
    // Always serialize strings as text, never as spreadsheet formulas.
    return typeof value === 'number'
      ? Number.isFinite(value) ? `<c r="${ref}"><v>${value}</v></c>` : ''
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const filter = filterRow ? `<autoFilter ref="A${filterRow}:${column(widths.length-1)}${rows.length}"/>` : '';
  return `<worksheet xmlns="${ns}"><cols>${cols}</cols><sheetData>${data}</sheetData>${filter}</worksheet>`;
}

export function createPmcWorkbook(result, context={}) {
  // Recompute; a caller-supplied cached report cannot certify an export.
  const args={originalRows:context.originalRows??result?.validationOrigin?.rows,result,
    currentConfiguration:context.currentConfiguration??result?.validationOrigin?.configuration};
  const accepted=evaluateCandidate({...args,action:'export'});
  if(accepted.freshnessStatus==='STALE')throw new Error('Eski plan dışa aktarılamaz. Yeniden hesaplayın.');
  const evaluation=accepted.permitted?accepted:evaluateCandidate({...args,action:'export-diagnostic'});
  const validation=evaluation.validationReport;
  if (!result || result.errors?.length) throw new Error('Geçerli bir palet planı gerekli.');
  const {pallets, placements, unplaced, summary} = result;
  const summaryRows = [
    ['PMC paletleme planı'],
    ['Simülasyon — Uçuş operasyonları için onaylı değildir.'],
    ...(validation === undefined ? [] : [
      ['P03 · Palet-yerel simülasyon',validation?.simulationGeometryStatus??'UNKNOWN'],
      ['Manifest durumu',validation?.completeness??'UNKNOWN'],
      ['Rapor türü',accepted.permitted && validation?.completeness==='COMPLETE' ? 'Doğrulanmış yerel geometri simülasyonu' : 'Tanı / inceleme çıktısı'],
      ['Profil kimliği',validation?.profileId??'Bilinmiyor'],
      ['Profil revizyonu',validation?.profileRevision??'Bilinmiyor'],
      ['Profil içerik hash',validation?.profileHash??'Bilinmiyor'],
      ['Doğrulama sürümü',validation?.validationVersion??'P03.1-1'],
      ['Güncellik',evaluation.freshnessStatus],
      ['Sınıflandırma',evaluation.actionDisposition],
      ['Varsayımlar',validation?.assumptions?.join('; ')??'Profil ve kaynak manifest doğrulanamadı'],
      ['Operasyonel uygunluk','UNKNOWN'],
    ]),
    ['Toplam istenen parça',summary.requestedCount],
    ['Yerleşen parça',summary.placedCount],
    ['Yerleşmeyen parça',summary.unplacedCount ?? unplaced.length],
    ['Fiziksel PMC sayısı',summary.physicalPmcCount ?? summary.palletCount],
    ['Yerleşen bilinen ağırlık (kg)',summary.knownWeightKg],
    ['Ağırlığı bilinmeyen yerleşen parça',summary.unknownWeightCount],
    [],
    ['Palet','Bu PMC’ye atanan parça','Temas eden parça','Teknik inceleme'],
    ...pallets.map(p => [palletLabel(p.index), placements.filter(i => i.palletIndex === p.index).length, p.items.length,
      yesNo(p.items.some(i => i.reviewRequired))]),
    [],
    ['Notlar', 'Temas sayısı, birden çok palete taşan parçaları birden fazla satırda gösterebilir.'],
    ...(result.warnings ?? []).map(w => ['Simülasyon notu', w]),
  ];
  const placedRows = [
    ['Parça ID','Yük satırı','Yük adı','Atanan PMC','Temas eden PMC','X (cm)','Y – PMC’ye göre (cm)','Z (cm)','En (cm)','Boy (cm)','Yükseklik (cm)','Ağırlık (kg)','Taşma (cm)','Destek parça ID','Teknik inceleme'],
    ...placements.map(p => [p.id,p.rowId,p.name,palletLabel(p.palletIndex),
      (p.touchedPallets ?? [p.palletIndex]).map(palletLabel).join(', '),p.x,
      p.localY ?? (Number.isFinite(p.y) && Number.isInteger(p.palletIndex) ? p.y-p.palletIndex*PMC.length : null),
      p.z,p.w,p.l,p.h,p.weight,p.overhangCm,(p.supportIds ?? (p.supportId ? [p.supportId] : [])).join(', '),yesNo(p.reviewRequired)]),
  ];
  const unplacedRows = [
    ['Parça ID','Yük satırı','Yük adı','Adet','Neden'],
    ...unplaced.map(p => [p.id,p.rowId,p.name,p.quantity ?? 1,p.reason]),
  ];
  const sheets = [
    {title:'Palet özeti', rows:summaryRows, widths:[39,74,22,22]},
    {title:'Parça yerleşimleri', rows:placedRows, widths:[15,14,27,16,23,12,24,12,12,12,16,16,14,24,20], filterRow:1},
    {title:'Yerleşmeyen yükler', rows:unplacedRows, widths:[17,14,29,9,79], filterRow:1},
  ];
  const files = {};
  const add = (path, contents) => { files[path] = strToU8(prefix + contents); };
  add('[Content_Types].xml', `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,i) => `<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('_rels/.rels', `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${office}"><sheets>${sheets.map((s,i) => `<sheet name="${xml(s.title)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${pkg}/relationships">${sheets.map((_,i) => `<Relationship Id="rId${i+1}" Type="${office}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`);
  sheets.forEach((sheet,i) => add(`xl/worksheets/sheet${i+1}.xml`, worksheet(sheet)));
  return zipSync(files, {level:3});
}
