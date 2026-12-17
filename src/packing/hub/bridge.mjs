import {floorQuality} from '../next/floor-quality.mjs';
import {planShipments,replayProposal} from './plan.mjs';
import {evaluateCandidate} from '../../p03/candidate-gateway.mjs';
import {stampPlannerResult} from '../../p03/planner-validation.mjs';

export const hasShipments=rows=>rows.some(r=>r?.awb||r?.destination||r?.awbPieces!=null);
export const labels={
  AWB_REQUIRED:'Her satıra AWB kimliği gerekli.',
  AWB_DESTINATION_CONFLICT:'Aynı AWB için iki farklı varış noktası yazılmış.',
  AWB_COUNT_CONFLICT:'Aynı AWB için farklı toplam adetler girilmiş.',
  AWB_COUNT_MISMATCH:'Bir AWB’nin beyan edilen adedi ile listelenen parça sayısı uyuşmuyor.',
  DESTINATION_REQUIRED:'Her satır için üç harfli varış kodu gerekli.',
  DESTINATION_NOT_ON_ROUTE:'Bir varış noktası uçuş sırasına dahil edilmemiş.',
  INVALID_MANIFEST:'Ölçüleri, adetleri ve satır kimliklerini kontrol edin.',
  INVALID_NUMBER:'Ölçü, adet veya ağırlık sayısal olmalı.',
  ROW_ID:'Her satırın ayrı bir metin kimliği olmalı.',
  INVALID_OPTIONS:'Hesap seçenekleri okunamadı.',
  INVALID_ROUTE:'Uğranacak havalimanlarını sırayla girin.',
  DUPLICATE_STOP:'Aynı durak birden fazla kez belirtilmiş.',
  STACK_LIMIT:'Üst yük sınırı sıfır veya pozitif bir sayı olmalı.',
  PMC_INPUT:'Palet sınırlarını ve denge bilgilerini kontrol edin.',
  INVALID_CAPACITY:'Uçuş, güverte veya konum sınırını kontrol edin.',
  FLIGHT_LIMITS_REQUIRED:'Net kargo ağırlığı ve kargo hacmi için ayrı uçuş sınırları gerekli.',
  FLIGHT_INPUT:'Konum, mevcut yük veya ekipman listesi okunamadı.',
  FLIGHT_REQUIRED:'Uçuş verilerini kontrol edin.',
  MODEL_PROFILE_REQUIRED:'Bu araştırma profili yalnızca A330-243F için tanımlı.',
  DOOR_ACCESS:'Etaplara göre boşaltma için kapı erişim sırası eksik veya geçersiz.',
  POSITION_ARM_REQUIRED:'Konumların denge hesabı için gereken mesafeler eksik.',
  EXISTING_CONFLICT:'Mevcut yükleri ve ayrılmış konumları kontrol edin.',
  EXISTING_ROUTE_REQUIRED:'Mevcut yükler için durak ve erişim sırası gerekli.',
  UNKNOWN_POSITION:'Kullanılabilir konumları kontrol edin.',
  UNKNOWN_OR_DUPLICATE_POSITION:'Bilinmeyen veya tekrarlanan konum var.',
  CONFLICTING_TARE:'Palet ve uçuş bilgilerindeki daralar farklı.',
  INVALID_EQUIPMENT:'Palete özel dara, EPS ve yardımcı malzeme kütlelerini kontrol edin.',
  LOCK_SOURCE_REQUIRED:'Bir parçayı kilitlemek için kaynak yerleşim gerekli.',
  LOCK_MISSING:'Kilitli parça kaynak planda bulunamadı.',
  LOWER_CONTOUR:'Alt güverte kontur noktaları geçersiz.',
  MUTUALLY_EXCLUSIVE_LAYOUTS:'Birbirini dışlayan yerleşim düzenleri aynı anda kullanılamaz.',
  MIX_PERMISSION:'Farklı destinasyonların karışma izni belirtilmeli.',
  SEARCH_LIMIT:'Arama sınırları geçersiz.',
  PIECE_MASS_REQUIRED:'Uçuş denemesi için her parçanın ağırlığı gerekli.',
  EQUIPMENT_MASS_REQUIRED:'Dara, yardımcı malzeme ve EPS kütlelerini kontrol edin.',
  STANDARD_PMC_ONLY:'Bu deneme standart PMC ile sınırlı.',
  LOWER_PROFILE_INCOMPLETE:'Alt güverte ölçülerinin tamamı girilmemiş.',
  SPECIAL_REVIEW:'Özel taşıma gereksinimi incelenmeli.',
  NET_KG:'Uçuş net yük sınırı aşılıyor.',
  GROSS_KG:'Uçuş brüt sınırı aşılıyor.',
  AVAILABLE_ZONE_CAPACITY:'Açık konumlar ve bölge sınırları bu yükün tamamını karşılamıyor.',
  VOLUME_M3:'Uçuş hacim sınırı aşılıyor.',
  NO_COMPLETE_GEOMETRY:'Tüm parçaları alan geçerli bir palet düzeni bulunamadı.',
  INCOMPLETE_PLAN:'Bir veya daha fazla parça yerleşmedi.',
  DESTINATION_MIX:'Destinasyonların karışmasına izin verilmiyor.',
  NO_POSITION_FOR_PMC:'Bir palete izinli konum bulunamadı.',
  INSUFFICIENT_POSITIONS:'Uygun konum sayısı yetersiz.',
  FLIGHT_CAPACITY:'Palet daraları dahil uçuş kapasitesi yetmiyor.',
  FLIGHT_BALANCE:'Denge sınırı karşılanmadı.',
  LATER_LEG_BALANCE:'Sonraki etapta denge sınırı karşılanmadı.',
  POSITION_GROUP_OR_SEQUENCE:'Konum sınırı veya boşaltma sırası uygun değil.',
  STALE_LOCK_SOURCE:'Kilitli plan ile güncel girdi uyuşmuyor.',
  BLOCKED_SUPPORT:'İlk durakta boşaltılacak yük başka yüke destek veriyor.',
};
export function shipmentMessage(report){
  if(report.status==='REVIEW_OPTIONS')return 'Yalnızca tam AWB’leri bekleterek yerleşim bulundu. Sevkiyat ayrıntılarını inceleyin. Hiçbir yük çıkarılmadı.';
  if(report.status==='NEEDS_INPUT')return labels[report.reason]??'Sevkiyat bilgileri eksik veya tutarsız.';
  if(!report.complete)return 'Tüm AWB’leri eksiksiz taşıyan plan bulunamadı. Önceki yerleşim korundu.';
  return 'Simülasyon tamamlandı.';
}

// Only a complete plan reaches the ordinary 3D workspace. Differences between
// options are read-only and never become an implicit decision to remove cargo.
export function shipmentWorker(rows,config,goal='recommended'){
  const options={allowMixedDestinations:config.allowMixedDestinations===true};
  const r=planShipments(rows,config,options);
  if(!r.complete){
    const held=r.plans?.map(p=>p.shipments.held.join(' + ')).filter(Boolean)??[];
    return {error:held.length?'Tümü yerleşmedi. Bekletme seçenekleri: '+held.join(' / ')+'. Hiçbir yük çıkarılmadı.':shipmentMessage(r)};
  }
  const id=Object.hasOwn(r.goals,goal)&&r.goals[goal];
  if(!id)return {error:goal==='balance'?'Denge için her parçanın ağırlığı gerekli.':'Yerleşim hedefi kullanılamıyor.'};
  const selected=r.plans.find(x=>x.id===id);
  if(!selected||selected.requiresOffloadApproval||selected.shipments.held.length||
      !replayProposal(rows,config,options,selected).ok)
    return {error:'Güncel yük bilgileri doğrulanamadı. Önceki plan korundu.'};
  // Fresh solver output is checked against the canonical manifest above.
  // The existing history compares the exact input, including numeric text,
  // field order and untouched AWB spelling. Never restamp a restored plan.
  const result={
    ...stampPlannerResult(selected.plan,rows,config),engineVersion:'pmc-p15-r1',
  };
  const evaluation=evaluateCandidate({originalRows:rows,currentConfiguration:config,result,
    action:'accept-standard',requireComplete:true});
  if(!evaluation.permitted)return {error:'Girdi ile hesap sonucu uyuşmuyor. Önceki plan korundu.'};
  const goals=Object.fromEntries(Object.entries(r.goals).map(([goal,id])=>{
    const option=r.plans.find(p=>p.id===id);
    if(!option)return [goal,null];
    const m=option.metrics;
    return [goal,{id,placed:m.placed,pmcs:m.pmcs,height:m.top,worstOffset:m.worstOffset,...floorQuality(option.plan)}];
  }));
  const d=r.diagnostics;
  return {result,evaluation,overview:{goals,goal,valid:d.valid,winner:r.selected,distinct:r.plans.length,
    work:d.work,iterations:d.iterations,improvements:d.improvements,
    termination:d.workLimited?'WORK_LIMIT':'COMPLETE',shipments:selected.shipments,flight:selected.flight}};
}
