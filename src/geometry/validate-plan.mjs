import { isSingleLayerEngine } from '../packing/engine-modes.mjs';
import { indexPalletMembers, matchesPalletMembers } from './pallet-membership.mjs';
import { positionGeometry, profileRef, resolveProfile, TC_MCZ_RECORDED } from '../profiles/aircraft-profiles.mjs';
import { boxRelation, geometricSupport, NUMERICAL_EPS_MM } from './pmc-geometry.mjs';
import { measureEnvelope, measurePlacement, ORIENTATION_MODES } from './validate-placement.mjs';
import { validationChecks, VERDICT } from './validation-report.mjs';

const { PASS, FAIL, UNKNOWN } = VERDICT;
const positive = value => Number.isFinite(value) && value>0;
const nonnegative = value => Number.isFinite(value) && value>=0;

function inventory(rows, flag) {
  const pieces = new Map(), rowIds = new Set();
  if (!Array.isArray(rows) || rows.length>100) {
    flag('input',FAIL,'INPUT_ROWS','Yük listesi geçersiz.');
    return pieces;
  }
  for (const row of rows) {
    const id = row?.id;
    if (typeof id!=='string' || !id.trim() || rowIds.has(id)) {
      flag('input',FAIL,'DUPLICATE_INPUT_ID','Yük kimliği eksik veya tekrarlanmış.',{id});
      continue;
    }
    rowIds.add(id);
    if (!Number.isInteger(row.quantity) || row.quantity<1 || pieces.size+row.quantity>200 ||
        ![row.width,row.length,row.height].every(positive) || (row.weight!=null && !positive(row.weight)) ||
        (row.allowRotation!=null && typeof row.allowRotation!=='boolean') || (row.stackable!=null && typeof row.stackable!=='boolean') ||
        (row.orientationMode!=null && !ORIENTATION_MODES.includes(row.orientationMode)) ||
        (row.pieceOrientations!=null && (typeof row.pieceOrientations!=='object' || Array.isArray(row.pieceOrientations) ||
          Object.entries(row.pieceOrientations).some(([key,value])=> !/^[1-9]\d*$/.test(key) || !ORIENTATION_MODES.includes(value))))) {
      flag('input',FAIL,'INPUT_VALUES','Yük ölçüsü, adedi, ağırlığı veya izni geçersiz.',{id});
      continue;
    }
    for (let ordinal=1;ordinal<=row.quantity;ordinal++) pieces.set(id+':'+ordinal,{row,ordinal});
  }
  return pieces;
}

function validateWeight(groups, profile, assignments, flag) {
  const positions = new Set(), weights = [];
  for (const [index,boxes] of groups) {
    const assignment = assignments?.[index];
    if (!assignment?.positionId) {
      flag('positionWeight',UNKNOWN,'POSITION_UNASSIGNED','Fiziksel PMC için uçak pozisyonu verilmedi.',{palletIndex:index});
      continue;
    }
    const position = positionGeometry(profile,assignment.positionId)?.position;
    if (!position || positions.has(position.id)) {
      flag('positionWeight',FAIL,'POSITION_ID','Pozisyon bilinmiyor veya birden çok fiziksel PMC’ye atanmış.',{palletIndex:index});
      continue;
    }
    positions.add(position.id);
    const {tareKg,auxiliaryKg} = assignment;
    if ([tareKg,auxiliaryKg].some(value=>value!=null&&!nonnegative(value)) || tareKg===0) {
      flag('positionWeight',FAIL,'GROSS_COMPONENT','Dara veya yardımcı malzeme ağırlığı geçersiz.',{palletIndex:index});
      continue;
    }
    const limitKg=position.grossLimitKg.value;
    const complete=positive(tareKg)&&nonnegative(auxiliaryKg)&&boxes.every(box=>box.weight!==null);
    const lowerBoundKg=boxes.reduce((sum,box)=>sum+(box.weight??0),0)+(tareKg??0)+(auxiliaryKg??0);
    weights.push({palletIndex:index,positionId:position.id,limitKg,lowerBoundKg,grossKg:complete?lowerBoundKg:null});
    if (lowerBoundKg>limitKg) flag('positionWeight',FAIL,'POSITION_GROSS_LIMIT','Bilinen brüt ağırlık alt sınırı dahi pozisyon limitini aşıyor.',{palletIndex:index});
    else if (!complete) flag('positionWeight',UNKNOWN,'GROSS_INCOMPLETE','Brüt kontrolü için yük ağırlığı, dara veya yardımcı malzeme ağırlığı eksik.',{palletIndex:index});
  }
  return weights;
}

function validateSupport(groups, flag, placements, {width,length}) {
  for (const boxes of groups.values()) for (const box of boxes) {
    const detail=placements.get(box.id);
    if (box.z<=NUMERICAL_EPS_MM) {
      const hasContact=Math.min(width,box.x+box.w)-Math.max(0,box.x)>NUMERICAL_EPS_MM &&
        Math.min(length,box.y+box.l)-Math.max(0,box.y)>NUMERICAL_EPS_MM;
      detail.support={status:hasContact?PASS:FAIL,supportIds:[],bearingCapacity:'UNKNOWN'};
      if (!hasContact) flag('support',FAIL,'FLOATING_OFF_PMC','Parça hiçbir fiziksel PMC taban yüzeyine temas etmiyor.',{id:box.id});
      continue;
    }
    const candidates=boxes.filter(other=>other.id!==box.id);
    const permitted=geometricSupport(box,candidates.filter(other=>other.canSupport===true));
    const possible=permitted.fullySupported ? permitted :
      geometricSupport(box,candidates.filter(other=>other.canSupport!==false));
    const status=permitted.fullySupported ? PASS : possible.fullySupported ? UNKNOWN : FAIL;
    detail.support={ status,supportIds:possible.supportIds,coveredAreaMm2:possible.coveredArea,bearingCapacity:'UNKNOWN' };
    if (status!==PASS) flag('support',status,status===FAIL?'GEOMETRIC_GAP':'STACK_PERMISSION_UNKNOWN',
      status===FAIL?'Üst parça tam geometrik destek almıyor.':'Bir veya daha fazla desteğin istif izni bilinmiyor.',{id:box.id});
  }
}

function validateCollisions(groups, lengthMm, longCargo, flag) {
  const comparisonGroups=longCargo ? [...groups.values()] :
    [[...groups.values()].flatMap(boxes=>boxes.map(box=>({...box,y:box.y+box.palletIndex*lengthMm})))];
  for (const boxes of comparisonGroups) for (let i=0;i<boxes.length;i++) {
    for (let j=i+1;j<boxes.length;j++) if (boxRelation(boxes[i],boxes[j])==='OVERLAP') {
      flag('collision',FAIL,'POSITIVE_OVERLAP','İki parça pozitif hacimde çakışıyor.',{id:boxes[i].id,otherId:boxes[j].id});
    }
  }
}

/** Review v1 cm wire coordinates using canonical mm and caller-owned inputs.
 * Position assignments are explicit scenario data, independent of packing output.
 */
export function validateGeometryPlan({rows, config = {}, result, positionAssignments, fresh} = {}) {
  const {checks,flag}=validationChecks();
  const profile=resolveProfile(config.geometryProfile);
  const legacy=profile?.kind==='legacy';
  const longCargo=config.longCargo===true;
  const singleLayer=isSingleLayerEngine(config.packingEngine);
  const expected=inventory(rows,flag);
  const groups=new Map(), details=new Map(), seen=new Map(), declared=new Set();
  const report={version:1,unit:'mm',profile:profile?profileRef(profile):null,scenario:longCargo?'LONG_CARGO_CONDITIONAL':'STANDARD',
    operationalApproved:false,verdict:UNKNOWN,checks,placements:[],positionWeights:[],counts:null};
  const unknown=(key,code,message,context)=>flag(key,UNKNOWN,code,message,context);
  const fail=(key,code,message,context)=>flag(key,FAIL,code,message,context);
  unknown('mechanical','MECHANICS_UNRESOLVED','Basınç, sehim, yük yolu, ambalaj ve EPS taşıma kapasitesi bilinmiyor.');
  unknown('operational','OPERATION_UNRESOLVED','Operasyonel uygunluk doğrulanmadı.');
  unknown('actualContour','ACTUAL_GEOMETRY_UNKNOWN','Gerçek TC-MCZ tam kesiti, boyuna kapsamı ve destek yüzeyi ofseti çözülmedi.');
  if (longCargo) unknown('longScenario','LONG_CARGO_RESEARCH','Uzun yük ve komşu işgali koşullu simülasyondur.');
  else unknown('longScenario','LONG_CARGO_NOT_REQUESTED','Standart PMC planında özel uzun yük kontrolü uygulanmaz.');
  if (fresh===false) fail('freshness','STALE','Girdiler değişti. Görüntülenen hesap güncel değil.');
  if (fresh==null) unknown('freshness','FRESHNESS_UNPROVEN','Güncel girdilerle hesap eşleşmesi sunulmadı.');

  const returned=resolveProfile(result?.geometryProfile ?? result?.config?.geometryProfile);
  const stamped=result?.geometryProfile;
  const configured=result?.config?.geometryProfile;
  if (!profile || !returned || profile!==returned ||
      (stamped!==undefined && resolveProfile(stamped)!==profile) ||
      (configured!==undefined && resolveProfile(configured)!==profile) ||
      (!legacy && (stamped===undefined || configured===undefined)) ||
      (result?.config && (Boolean(result.config.longCargo)!==longCargo || Boolean(result.config.mirrored)!==Boolean(config.mirrored) ||
        (singleLayer || isSingleLayerEngine(result.config.packingEngine)) && result.config.packingEngine!==config.packingEngine))) {
    fail('profile','PROFILE_MISMATCH','Geometri profili, mod, ayna yönü veya revizyonu uyuşmuyor.');
  }
  const max=config.maxPallets??6;
  if (!Number.isInteger(max) || max<1 || max>30) fail('input','PALLET_CAP','Fiziksel PMC sınırı geçersiz.');
  if (singleLayer && (longCargo || config.allowOverhang)) fail('input','V2_SCOPE','V2 yalnız taşmasız tek katmanlı standart modda çalışır.');
  if (profile && !legacy && !longCargo && config.allowOverhang) fail('adjacency','STANDARD_MODE_OVERHANG','Standart TC-MCZ modunda komşuya taşma kapalı olmalı.');
  const lists=[result?.placements,result?.unplaced,result?.pallets];
  if (!lists.every(Array.isArray) || lists.some(list=>list.length>200)) {
    fail('input','PLAN_SHAPE','Yerleşim, yerleşmeyen ve fiziksel PMC listeleri geçersiz.');
  }
  const [placed, unplaced, pallets]=lists.map(list=>Array.isArray(list)&&list.length<=200?list:[]);
  for (const pallet of pallets) {
    const index=pallet?.index;
    if (!Number.isInteger(index)||index<0||index>=max||declared.has(index)) fail('physicalPmc','PALLET_ID','Fiziksel PMC kimliği tekrarlı veya geçersiz.',{palletIndex:index});
    else declared.add(index);
  }
  const members=indexPalletMembers(placed);
  for (const pallet of pallets) {
    if (!matchesPalletMembers(pallet?.items,members.get(pallet?.index)??[])) {
      fail('physicalPmc','PALLET_ITEMS_MISMATCH','PMC parça listesi ana yerleşim kaydıyla uyuşmuyor.',{palletIndex:pallet?.index});
    }
  }
  const lengthMm=profile?.deck.nominalMm.value.length;
  const claim=(id,disposition)=>{
    if (!expected.has(id) || seen.has(id)) {
      fail('accounting',expected.has(id)?'DUPLICATE':'PHANTOM',expected.has(id)?'Parça birden çok kez kaydedilmiş.':'Girdi listesinde olmayan parça raporlanmış.',{id});
      return false;
    }
    seen.set(id,disposition);
    return true;
  };

  for (const placement of placed) {
    const id=placement?.id, index=placement?.palletIndex;
    if (!claim(id,'PLACED')) continue;
    if (!declared.has(index)) {
      fail('physicalPmc','PLACEMENT_PALLET','Parça geçerli bir fiziksel PMC’ye bağlı değil.',{id,palletIndex:index});
      continue;
    }
    const original=expected.get(id);
    if (singleLayer && placement.z!==0) {
      fail('input','V2_LAYER','V2 araştırma planında üst katman kullanılamaz.',{id});
    }
    if ((placement.rowId!=null&&placement.rowId!==original.row.id) ||
        ![placement.x,placement.y,placement.z].every(Number.isFinite) ||
        placement.z < -NUMERICAL_EPS_MM/10 || ![placement.w,placement.l,placement.h].every(positive)) {
      fail('input','PLACEMENT_COORDINATES','Parça ölçüsü, koordinatı veya kaynak kimliği geçersiz.',{id});
      continue;
    }
    if (!profile) continue;
    const touched=placement.touchedPallets;
    const legacyAdjacency=legacy && !singleLayer && !longCargo && config.allowOverhang===true;
    const crossesDeck=legacyAdjacency && placement.y+placement.l>(index+1)*lengthMm/10+(profile.deck.edgeMm.value+NUMERICAL_EPS_MM)/10;
    const expectedTouched=crossesDeck?[index,index+1]:[index];
    if ((touched!==undefined || singleLayer || crossesDeck) &&
        (!Array.isArray(touched) || touched.length!==expectedTouched.length ||
          expectedTouched.some((member,i)=>touched[i]!==member || !declared.has(member)))) {
      fail('physicalPmc','PALLET_MEMBERSHIP','Parçanın fiziksel PMC üyeliği geçersiz.',{id});
    }
    if (placement.weight!=null && placement.weight!==original.row.weight ||
        singleLayer && ((placement.weight??null)!==(original.row.weight??null) || placement.rowId!==original.row.id)) {
      fail('input','PLACEMENT_MANIFEST','Parça kimliği veya ağırlığı kaynak kaydıyla uyuşmuyor.',{id});
    }
    const measured=measurePlacement(placement,original.row,original.ordinal,lengthMm,legacy&&!singleLayer,singleLayer);
    if (measured.status!==PASS) flag('orientation',measured.status,measured.code,
      measured.status===UNKNOWN?'Yerleştirilen parçanın yön izni bilinmiyor.':'Yerleşim ölçüsü veya yönü özgün yük girdisiyle uyuşmuyor.',{id});
    if (!measured.box) continue;
    const box=measured.box;
    const assignedPosition=positionAssignments?.[index]?.positionId;
    const geometry=positionGeometry(profile,legacy?undefined:assignedPosition,config.mirrored===true);
    const envelope=measureEnvelope(box,profile,geometry,longCargo);
    const {edgeViolation,outsidePhysical,roofMargin,contourStatus}=envelope;
    const legacyException=legacy&&config.allowOverhang===true&&!longCargo;
    if (edgeViolation) flag('footprint',longCargo||legacyException?UNKNOWN:FAIL,'EDGE_INTRUSION',
      longCargo||legacyException?'Standart 85 mm zarfı aşılıyor. Bu yerleşim ayrı bir taşma senaryosu.':'Parça bir veya daha fazla 85 mm kenar bölgesine giriyor.',{id});
    if (outsidePhysical) flag('adjacency',longCargo||legacyException?UNKNOWN:FAIL,'ADJACENT_OCCUPANCY',
      longCargo||legacyException?'Komşu işgali şematik ve teknik doğrulama bekliyor.':'Standart parça fiziksel PMC dışına taşıyor.',{id});
    if (singleLayer && geometry?.contour?.roof && contourStatus===UNKNOWN) {
      fail('researchContour','MODEL_ROOF_UNRESOLVED','Seçili hesap konturu parçanın tamamı için değerlendirilemedi.',{id});
    }
    if (contourStatus!==PASS) flag('researchContour',contourStatus,contourStatus===FAIL?'ROOF_EXCEEDED':'ROOF_UNRESOLVED',
      contourStatus===FAIL?'Parça seçili konturun en düşük tavanını aşıyor.':'Parçanın tamamı için uygulanabilir hesap konturu bilinmiyor.',{id});
    if (geometry?.family==='RR') unknown('actualContour','RR_HEIGHT_CONFLICT','RR üst yükseklik etiketleri 2150 ve 2200 mm olarak çelişiyor.',{id});
    const group=groups.get(index)??[];
    group.push(box);groups.set(index,group);
    details.set(id,{id,palletIndex:index,marginsMm:envelope.margins,roofMarginMm:roofMargin,
      standardFootprint:edgeViolation?FAIL:PASS,researchContour:contourStatus});
  }

  for (const item of unplaced) {
    const held=item?.disposition==='HELD';
    if (!claim(item?.id,held?'HELD':'UNPLACED') || !singleLayer) continue;
    const {row,ordinal}=expected.get(item.id);
    if (held!==(row.pieceOrientations?.[ordinal]==null && row.orientationMode==null)) {
      fail('accounting','PERMISSION_DISPOSITION','Parçanın bekleme durumu kaynak yön izniyle uyuşmuyor.',{id:item.id});
    }
  }
  const counts={requested:expected.size,placed:0,unplaced:0,held:0,missing:0,physicalPmcs:groups.size};
  for (const id of expected.keys()) {
    switch (seen.get(id)) {
      case 'PLACED': counts.placed++; break;
      case 'UNPLACED': counts.unplaced++; break;
      case 'HELD': counts.held++; break;
      default: counts.missing++; fail('accounting','MISSING','Girdi parçasının yerleşim durumu eksik.',{id});
    }
  }
  if (counts.missing || counts.unplaced) fail('completeness','INCOMPLETE','Talep edilen tüm parçalar yerleşmedi.');
  else if (counts.held) unknown('completeness','HELD','Bazı parçalar eksik izin nedeniyle bekliyor.');
  else if (!counts.requested) unknown('completeness','EMPTY','Boş plan tam yerleşim kararı alamaz.');
  else if (details.size!==counts.placed) fail('completeness','UNVERIFIABLE_PLACEMENT','Bir veya daha fazla yerleşim doğrulanabilir biçimde değil.');
  if (!(legacy && !longCargo && config.allowOverhang) && [...declared].some(index=>!groups.has(index))) {
    fail('physicalPmc','UNUSED_PALLET_ID','Yerleşimlerle eşleşmeyen fiziksel PMC kaydı var.');
  }
  if (groups.size===0) for (const key of ['orientation','footprint','adjacency','researchContour','collision','support','positionWeight']) {
    unknown(key,'NO_PLACEMENTS','İncelenecek yerleşim yok.');
  }
  if (profile) {
    validateCollisions(groups,lengthMm,longCargo,flag);
    validateSupport(groups,flag,details,profile.deck.nominalMm.value);
    report.positionWeights=validateWeight(groups,legacy?TC_MCZ_RECORDED:profile,positionAssignments,flag);
  }
  report.placements=[...details.values()];
  report.counts=counts;
  report.verdict=Object.values(checks).some(check=>check.status===FAIL)?FAIL:UNKNOWN;
  return report;
}

// Incomplete candidates can still be compared as previews. Known geometry
// failures, stale results and unresolved permissions cannot be applied.
export function researchCandidateEligible(report, {allowEmpty=false}={}) {
  const hasPlacements=report.placements.length>0;
  return (hasPlacements || allowEmpty) && Object.entries(report.checks).every(([key,check])=>
    key==='completeness' || (check.status!==FAIL && (!hasPlacements || !['orientation','support'].includes(key) || check.status===PASS)));
}
