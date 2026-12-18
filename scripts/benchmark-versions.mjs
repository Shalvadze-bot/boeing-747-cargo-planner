// Run trusted releases from the Sites source history against identical inputs.
// Private inputs stay local. The report contains aggregate metrics and digests.
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {measure,summarize} from '../src/benchmark/metrics.mjs';
import {compare} from '../src/benchmark/compare.mjs';
import {samples} from '../src/benchmark/scenarios.mjs';
import {parseArgs} from 'node:util';

const current=JSON.parse(readFileSync(new URL('../worker/benchmark-history.json',import.meta.url)));
const releases={...current.source};
const {values:{input,output,version,runs,previous}}=parseArgs({options:{
  input:{type:'string'},output:{type:'string'},previous:{type:'string'},
  version:{type:'string',default:String(current.version)},runs:{type:'string',default:'3'}}});
if(!output||!/^([3-9]|10)$/.test(runs)||!/^\d+$/.test(version)||Number(version)<current.version)
  throw Error('Beklenen parametreler --output rapor.json --version 125 --runs 3');
if(Number(version)>current.version)releases[current.version]=previous;
if(Object.values(releases).some(sha=>!/^[0-9a-f]{40}$/.test(sha)))
  throw Error('Önceki Sites sürümünün tam kaynak kimliğini --previous ile belirtin.');
const cases={};
if(input){
  const {full,industrial,garment}=JSON.parse(readFileSync(input,'utf8'));
  const change=fn=>({...full,rows:full.rows.map(r=>({...r,weight:fn(r)}))});
  cases.full={...full,label:'Scanned Document'};
  cases.equal={...change(()=>100),label:'Eşit ağırlık · simülasyon'};
  cases.volume={...change(r=>Math.round(r.width*r.height*r.length/10000)),label:'Hacme göre ağırlık · simülasyon'};
  cases.industrial={...industrial,label:'Endüstriyel yük'};
  cases.garment={...garment,label:'Tekstil'};
}
Object.assign(cases,samples);
const tmp=mkdtempSync(join(tmpdir(),'pmc-release-'));
try{
  const engines=[];
  for(const [v,sha] of Object.entries(releases)){
    const dir=join(tmp,v);
    mkdirSync(dir);
    const archive=execFileSync('git',['archive',sha,'src'],{maxBuffer:32*1024*1024});
    execFileSync('tar',['-xf','-','-C',dir],{input:archive});
    const {solveStudy}=await import(pathToFileURL(join(dir,'src/packing/next/solve.mjs')));
    engines.push({v,solveStudy});
  }
  engines.push({v:version,solveStudy:(await import('../src/packing/next/solve.mjs')).solveStudy});
  const report={version:Number(version),runs:Number(runs),warmup:1,source:releases,cases:{}};
  for(const [key,scenario] of Object.entries(cases)){
    const supported=engines.filter(e=>!scenario.config.mechanicalLimits||Number(e.v)>=124);
    const samplesByVersion=Object.fromEntries(supported.map(({v})=>[v,[]]));
    for(let i=-1;i<Number(runs);i++){
      const order=i%2?[...supported].reverse():supported;
      for(const {v,solveStudy} of order){
        const sample=measure(scenario,solveStudy);
        if(i>=0)samplesByVersion[v].push(sample);
      }
    }
    const results=Object.fromEntries(supported.map(({v})=>[v,summarize(samplesByVersion[v])]));
    report.cases[key]={label:scenario.label,results};
    console.log(key,Object.entries(results).map(([v,r])=>'V'+v+' '+r.placed+'/'+r.requested+' '+r.pmcs+' PMC').join(' | '));
  }
  const base=Object.keys(releases).at(-1);
  const checks=Object.entries(report.cases).map(([key,{results}])=>{
    const {state,slow,loss}=compare(results[base],results[version]);
    return {key,base,version,state,slow,loss:loss?.join(', ')};
  });
  console.table(checks);
  writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  if(checks.some(c=>!['same','gain'].includes(c.state)))process.exitCode=1;
}finally{rmSync(tmp,{recursive:true,force:true});}
