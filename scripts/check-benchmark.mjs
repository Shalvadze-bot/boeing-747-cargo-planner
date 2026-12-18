import {readFileSync} from 'node:fs';
import {runSuite,checkSuite} from '../src/benchmark/suite.mjs';
const report=JSON.parse(readFileSync(new URL('../worker/benchmark-history.json',import.meta.url)));
const reference=Number(process.argv[2]??report.version);
const checks=checkSuite(report,runSuite(),reference);
console.table(checks);
if(checks.some(c=>c.state!=='same'))process.exitCode=1;
