import fs from 'node:fs/promises';
import {assessReportFreshness} from './freshness.mjs';
const file=process.argv[2]??'reports/latest.json';
let report=null;try{report=JSON.parse(await fs.readFile(file,'utf8'));}catch{}
const result=assessReportFreshness(report);
console.log(JSON.stringify(result,null,2));
if(result.needsRefresh)process.exitCode=1;
