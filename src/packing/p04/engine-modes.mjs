// A choice is a request for the next calculation, not a cargo constraint.
// Only a completed plan records its actual engine, using existing provenance.
export const PMC_ENGINES = Object.freeze([
  {id:'p04', label:'Yeni motor', version:'pmc-p04-r1',
    description:'Yeni motor izinli yerleşimleri karşılaştırıp otomatik seçim yapar.'},
  {id:'v59', label:'Eski motor', version:'pmc-v59-standard-r1',
    description:'V59, önceki 3D yerleştirme yöntemini kullanır.'},
].map(Object.freeze));

export function resultEngine(result) {
  return PMC_ENGINES.find(engine=>engine.version===result?.engineVersion)?.id ?? 'p04';
}
