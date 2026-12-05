import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { cpus, platform, release } from 'node:os';
import { parseArgs } from 'node:util';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { GEOMETRY_PROFILES, profileRef } from '../src/profiles/aircraft-profiles.mjs';
import { DEFAULT_CANDIDATE_BUDGET,runPackingV2 } from '../src/packing/optimizer-v2.mjs';
import { collectBenchmarkMetrics, hashText, summarizeTimes } from '../src/benchmark/benchmark-metrics.mjs';
import { matchedInputs,matchedStandard,parsePrivateBenchmark,syntheticRows } from '../src/benchmark/benchmark-inputs.mjs';

const fixturePath=new URL('../tests/fixtures/benchmark-scenarios.json',import.meta.url);
const {values:args}=parseArgs({options:{
  bd001:{type:'string'},bd002:{type:'string'},out:{type:'string'},'witness-dir':{type:'string'},
  runs:{type:'string',default:'7'},warmup:{type:'string',default:'2'},
  advanced:{type:'boolean'},sensitivity:{type:'boolean'},'reference-v2':{type:'string'},
  'candidate-budget':{type:'string',default:String(DEFAULT_CANDIDATE_BUDGET)},seed:{type:'string',default:'173'},
}});
const runs=Number(args.runs), warmup=Number(args.warmup);
const candidateBudget=Number(args['candidate-budget']),seed=Number(args.seed);
if (!Number.isInteger(candidateBudget)||candidateBudget<0||candidateBudget>200_000 ||
    !Number.isInteger(seed)||seed<0||seed>0xffffffff) throw Error('Geçersiz aday bütçesi veya tohum.');
const original=args['reference-v2']?await import(pathToFileURL(resolve(args['reference-v2'])).href):null;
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
const cases=fixture.scenarios.filter(entry=>args.advanced||!entry.advancedOnly).map(entry=>({...entry,rows:syntheticRows(entry)}));
const sources=[];
for(const [arg,kind] of [['bd001','BD001'],['bd002','BD002']]) {
  if(!args[arg]) continue;
  const raw=await readFile(args[arg],'utf8');
  const rows=parsePrivateBenchmark(raw,kind);
  const variants=kind==='BD001'?[['yaw0',false],['yaw0-90',true]]:[['source-axis-order',false]];
  sources.push({kind,filename:basename(args[arg]),sha256:hashText(raw),packages:rows.length,
    sourceIssues:rows.filter(row=>row.sourceEvidence.sourceHold).map(row=>({id:row.id,...row.sourceEvidence})),
    grossKg:rows.reduce((sum,row)=>sum+row.weight*row.quantity,0)});
  for(const [variant,yaw] of variants) cases.push({id:kind+'-'+variant,rows:rows.map(row=>row.sourceEvidence.sourceHold ? row : {...row,orientationMode:'upright',allowRotation:yaw}),
    assumptions:[kind==='BD002'?'Axis 1/2/3 → L/W/H yalnız araştırma girdisi.':'Dik yükseklik, belge aktarımındaki eksen sırasıyla.',
      yaw?'Yatay 0/90° dönüş yalnız deney için kabul edildi.':'Yatay dönüş kapalıdır.',
      ...(kind==='BD002'?['20/50 kaynak brüt ağırlığı netten düşük olduğu için bekletildi.']:[])]});
  cases.push({id:kind+'-permission-hold',profiles:['tc-mcz-a330-243f-sbs'],limits:[22],
    rows:rows.map(row=>({...row,orientationMode:null,allowRotation:null})),
    assumptions:['Gerçek yön izni doğrulanmadı. Açık deney varsayımı bulunmadığında tüm birimler bekletildi.']});
}

function experimentSettings(entry,profile,maxPallets) {
  if (!args.advanced) return {};
  const variants={
    clustered:{clustering:true},vcs:{vcs:true},lns:{lns:true},grid:{grid:true},
    combined:{clustering:true,vcs:true,lns:true,grid:true},
  };
  const scope=['fragmented-mix','fragmentation-repair','dense-grid-mirror','BD001-yaw0-90','BD002-source-axis-order'];
  if (args.sensitivity && scope.includes(entry.id) &&
      (profile.kind==='recorded'||entry.id==='dense-grid-mirror') && maxPallets!==30) {
    Object.assign(variants,{
      clusterExact:{clustering:true,clusterThresholds:{dimensions:0,height:0,area:0,aspect:0}},
      clusterLoose:{clustering:true,clusterThresholds:{dimensions:.15,height:.18,area:.24,aspect:.17}},
      vcsPackageOnly:{vcs:true,vcsBoundaryWeight:0},
      grid250:{grid:true,gridCellMm:250},grid1200:{grid:true,gridCellMm:1200},
      clusteredVcs:{clustering:true,vcs:true},combinedBrute:{clustering:true,vcs:true,lns:true},
    });
  }
  return variants;
}

function measuredBundle(bundle,config,profile,settings) {
  const opts={candidateBudget,seed};
  const engineFunctions={
    standard:()=>matchedStandard(bundle,config),
    ...(original?{originalV2:()=>original.runPackingV2(bundle.normalized,{...config,packingEngine:'v2'},opts)}:{}),
    v2:()=>runPackingV2(bundle.normalized,{...config,packingEngine:'v2'},opts),
  };
  for (const [name,features] of Object.entries(settings)) {
    engineFunctions[name]=()=>runPackingV2(bundle.normalized,{...config,packingEngine:'v3'}, {...opts,...features});
  }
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
    if(metrics.requested!==bundle.input.requested || metrics.eligible!==bundle.input.pieces.length ||
        metrics.held!==bundle.input.held.length || metrics.placed+metrics.unplaced!==metrics.eligible) {
      throw Error(name+': fiziksel parça hesabı eşleşmedi.');
    }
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
    const config={maxPallets,mirrored:entry.mirrored===true,allowOverhang:false,geometryProfile:profileRef(profile)};
    const settings=experimentSettings(entry,profile,maxPallets);
    const measured=measuredBundle(bundle,config,profile,settings);
    const comparison=outcome(measured.standard,measured.v2);
    const id=[entry.id,profile.id,maxPallets].join('__');
    const output={};
    const assumptions=[...(entry.assumptions??[]),...(profile.assumptions??[]),'Tek taban katmanı, eş 85 mm kenar ve taşma yok.'];
    const witnesses={};
    for(const [name,{coords,dispositions,...metrics}] of Object.entries(measured)) {
      output[name]=metrics;
      const improved=name==='v2'?comparison==='V2_IMPROVED':outcome(measured.v2,measured[name])==='V2_IMPROVED';
      const required=entry.id.startsWith('BD00')&&!entry.id.endsWith('permission-hold')&&name==='combined';
      if(args['witness-dir'] && (name!=='standard'&&improved || required)) {
        const dir=resolve(args['witness-dir']);
        await mkdir(dir,{recursive:true});
        const witness=id+(name==='v2'?'':'__'+name)+'.json';
        await writeFile(resolve(dir,witness),JSON.stringify({schemaVersion:2,profile:profileRef(profile),scenario:entry.id,
          engine:name,mirrored:config.mirrored,maxPallets,unit:'mm',frame:'physical PMC-local X/Y, cargo-support Z',
          asset:'research witness',operationalApproved:false,seed:metrics.seed,features:settings[name]??null,
          searchWork:metrics.searchWork,termination:metrics.termination,unknownChecks:metrics.unknownChecks,
          hash:metrics.hash,counts:{requested:metrics.requested,eligible:metrics.eligible,placed:metrics.placed,
            unplaced:metrics.unplaced,held:metrics.held,physicalPmcs:metrics.physicalPmcs},
          assumptions,placements:coords,dispositions},null,2)+'\n',{mode:0o600});
        witnesses[name]=witness;
      }
    }
    experiments.push({id,scenario:entry.id,profile:profileRef(profile),scope:profile.kind,maxPallets,
      mirrored:config.mirrored,assumptions,comparison,settings,...output,witness:witnesses.v2??null,witnesses});
  }
}
const report={schemaVersion:2,environment:{platform:platform(),release:release(),arch:process.arch,node:process.version,cpu:cpus()[0]?.model??null},
  method:{warmup,runs,candidateBudget,seed,referenceV2:original?.OPTIMIZER_VERSION??null,
    referenceBudget:'Historical V2.1 counts evaluated candidates. Hardened variants share the same cap over evaluated candidates and feasibility probes.',
    sequence:'Alternating engine order. Direct Node computation includes each engine’s final independent verification and excludes the extra reporting pass and browser/worker transport.',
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
