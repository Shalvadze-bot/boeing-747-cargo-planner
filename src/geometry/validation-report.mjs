export const VERDICT = Object.freeze({ PASS:'PASS', FAIL:'FAIL', UNKNOWN:'UNKNOWN' });

export const CHECK_LABELS = Object.freeze({
  input:'Girdi', accounting:'Parça hesabı', completeness:'Yerleşim tamlığı', profile:'Profil ve revizyon',
  orientation:'Yön izni', physicalPmc:'Fiziksel PMC', footprint:'85 mm kenar sınırı',
  adjacency:'Komşu pozisyon', researchContour:'Seçili simülasyon konturu',
  actualContour:'Gerçek TC-MCZ konturu', collision:'Çakışma', support:'Geometrik destek',
  positionWeight:'Pozisyon brüt ağırlığı', mechanical:'Mekanik uygunluk', operational:'Operasyonel uygunluk',
  freshness:'Hesap güncelliği', longScenario:'Özel uzun yük',
});

export function validationChecks() {
  const checks = Object.fromEntries(Object.keys(CHECK_LABELS).map(key => [key,{status:VERDICT.PASS,issues:[]}]));
  function flag(key, status, code, message, context) {
    const check = checks[key];
    if (status===VERDICT.FAIL || check.status!==VERDICT.FAIL) check.status=status;
    check.issues.push({status,code,message,...context});
  }
  return { checks, flag };
}
