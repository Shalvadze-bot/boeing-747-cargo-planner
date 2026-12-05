import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { cpus, platform, release } from 'node:os';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GEOMETRY_PROFILES, profileRef } from '../src/profiles/aircraft-profiles.mjs';
import { runPackingV2 } from '../src/packing/optimizer-v2.mjs';
import { collectBenchmarkMetrics, hashText, summarizeTimes } from '../src/benchmark/benchmark-metrics.mjs';
import { matchedInputs,matchedStandard,parsePrivateBenchmark,syntheticRows } from '../src/benchmark/benchmark-inputs.mjs';

const fixturePath=new URL('../tests/fixtures/benchmark-scenarios.json',import.meta.url);
const {values:args}=parseArgs({options:{
  bd001:{type:'string'},bd002:{type:'string'},out:{type:'string'},'witness-dir':{type:'string'},
  runs:{type:'string',default:'7'},warmup:{type:'string',default:'2'},
}});
const runs=Number(args.runs), warmup=Number(args.warmup);
if(!Number.isInteger(runs)||runs<1||runs>50||!Number.isInteger(warmup)||warmup<0||warmup>10) {
  throw new Error('runs 1–50, warmup 0–10 aralığında tam sayı olmalı.');
}
if(args.out && !resolve(args.out).endsWith('.json')) throw new Error('Benchmark çıktısı bir JSON dosyası olmalı.');
// The opt-in private input and witnesses live outside all tracked app assets.
for(const path of [args.out,args['witness-dir']].filter(Boolean)){
  const target=resolve(path);
  const root=fileURLToPath(new URL('../',import.meta.url));
  if (target===root.slice(0,-1)||target.startsWith(root)) {
    throw new Error('Benchmark sonuçlarını kaynak deposu dışında ayrı bir dizine yazın.');
  }
}
const fixture=JSON.parse(await readFile(fixturePath,'utf8'));
const cases=fixture.scenarios.map(entry=>({...entry,rows:syntheticRows(entry)}));
const sources=[];
for(const [arg,kind] of [['bd001','BD001'],['bd002','BD002']]) {
  if(!args[arg]) continue;
  const raw=await readFile(args[arg],'utf8');
  const rows=parsePrivateBenchmark(raw,kind);
  const variants=kind==='BD001'?[['yaw0',false],['yaw0-90',true]]:[['source-axis-order',false]];
  sources.push({kind,filename:basename(args[arg]),sha256:hashText(raw),packages:rows.length,
    grossKg:rows.reduce((sum,row)=>sum+row.weight*row.quantity,0)});
  for(const [variant,yaw] of variants) cases.push({id:kind+'-'+variant,rows:rows.map(row=>row.sourceEvidence.sourceHold ? row : {...row,orientationMode:'upright',allowRotation:yaw}),
    assumptions:[kind==='BD002'?'Axis 1/2/3 → L/W/H yalnız araştırma girdisi.':'Dik yükseklik, belge aktarımındaki eksen sırasıyla.',
      yaw?'Yatay 0/90° dönüş yalnız deney için kabul edildi.':'Yatay dönüş kapalıdır.',
      ...(kind==='BD002'?['20/50 kaynak brüt ağırlığı netten düşük olduğu için bekletildi.']:[])]});
  cases.push({id:kind+'-permission-hold',profiles:['tc-mcz-a330-243f-sbs'],limits:[22],
    rows:rows.map(row=>({...row,orientationMode:null,allowRotation:null})),
    assumptions:['Gerçek yön izni doğrulanmadı. Açık deney varsayımı bulunmadığında tüm birimler bekletildi.']});
}

function measuredBundle(bundle,config,profile) {
  const engineFunctions={
    standard:()=>matchedStandard(bundle,config),
    v2:()=>runPackingV2(bundle.normalized,{...config,packingEngine:'v2'}),
  };
  const engines=Object.keys(engineFunctions);
  const timing=Object.fromEntries(engines.map(name=>[name,[]]));
  const samples={};
  for(let i=0;i<warmup+runs;i++) for(const name of (i%2===0?engines:[...engines].reverse())) {
    const start=performance.now();
    const result=engineFunctions[name]();
    const ms=performance.now()-start;
    if(result.errors.length) throw Error(name+': '+result.errors.join(' '));
    if(i<warmup) continue;
    timing[name].push(ms);
    const metrics=collectBenchmarkMetrics(bundle.normalized,result,profile,bundle.input);
    if(samples[name]?.hash && samples[name].hash!==metrics.hash) throw Error(name+': deterministik çıktı değişti.');
    if(metrics.knownViolations.length) throw Error(name+': bilinen geometri ihlali '+JSON.stringify(metrics.knownViolations));
    samples[name]=metrics;
  }
  return Object.fromEntries(engines.map(name=>[name,{...samples[name],runtime:summarizeTimes(timing[name]),peakMemoryBytes:null}]));
}

function outcome(a,b) {
  if(a.held!==b.held||a.eligible!==b.eligible||a.requested!==b.requested) throw Error('Eşdeğer yük kümesi korunmadı.');
  const improvement=b.placed-a.placed || a.physicalPmcs-b.physicalPmcs;
  return improvement>0?'V2_IMPROVED':improvement<0?'V2_REGRESSED':'TIED_COUNTS';
}

const experiments=[];
const processRssStart=process.memoryUsage().rss;
for(const entry of cases) for(const profile of GEOMETRY_PROFILES) {
  if(entry.profiles&&!entry.profiles.includes(profile.id)) continue;
  const bundle=matchedInputs(entry.rows);
  for(const maxPallets of (entry.limits??fixture.limits)) {
    const config={maxPallets,mirrored:false,allowOverhang:false,geometryProfile:profileRef(profile)};
    const {standard,v2}=measuredBundle(bundle,config,profile);
    const comparison=outcome(standard,v2);
    const id=[entry.id,profile.id,maxPallets].join('__');
    const {coords:oldCoords,dispositions:oldDispositions,...standardMetrics}=standard;
    const {coords,dispositions,...v2Metrics}=v2;
    let witness=null;
    if(args['witness-dir'] && comparison==='V2_IMPROVED') {
      const dir=resolve(args['witness-dir']);
      await mkdir(dir,{recursive:true});
      witness=id+'.json';
      await writeFile(resolve(dir,witness),JSON.stringify({schemaVersion:1,profile:profileRef(profile),scenario:entry.id,
        maxPallets,unit:'mm',frame:'physical PMC-local X/Y, cargo-support Z',asset:'research witness',operationalApproved:false,
        hash:v2.hash,counts:{placed:v2.placed,unplaced:v2.unplaced,held:v2.held,physicalPmcs:v2.physicalPmcs},
        assumptions:[...(entry.assumptions??[]),...(profile.assumptions??[])],placements:coords,dispositions},null,2)+'\n');
    }
    experiments.push({id,scenario:entry.id,profile:profileRef(profile),scope:profile.kind,maxPallets,
      assumptions:[...(entry.assumptions??[]),...(profile.assumptions??[]),'Tek taban katmanı, eş 85 mm kenar ve taşma yok.'],
      comparison,standard:standardMetrics,v2:v2Metrics,witness});
  }
}
const report={schemaVersion:1,environment:{platform:platform(),release:release(),arch:process.arch,node:process.version,cpu:cpus()[0]?.model??null},
  method:{warmup,runs,sequence:'Alternating engine order. Direct Node computation includes each engine’s final independent verification and excludes the extra reporting pass and browser/worker transport.',
    p95:'Nearest rank with at least 20 samples.',
    memory:'Whole-process RSS and OS high-water mark, not a per-engine allocation.',processRssStartBytes:processRssStart,
    processRssEndBytes:process.memoryUsage().rss,processHighWaterKiB:process.resourceUsage().maxRSS},
  sourceFiles:sources,experiments};
if(args.out){
  const output=resolve(args.out);
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(`${experiments.length} eşleştirilmiş senaryo kaydedildi.`);
} else console.log(JSON.stringify(report,null,2));
