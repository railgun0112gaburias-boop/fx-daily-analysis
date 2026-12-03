import {analyze} from './analyze.mjs';
import {finalizeRun} from './finalize-run.mjs';

// One complete local entry point: source retrieval -> charts -> verified report.
// It also records a current failure when the analysis throws before JSON output.
process.env.FX_RUN_STARTED_UTC??=new Date().toISOString();
const quick=process.env.FX_QUICK_CHECK==='1';
const reportsDir=process.env.FX_REPORTS_DIR??(quick?'.cache/quick-report':'reports');
let analysisOutcome='failure';
try{const result=await analyze({quick,reportsDir});analysisOutcome=result.failed?'failure':'success';}
catch(error){console.error(error.stack??error.message);}
const result=await finalizeRun({reportsDir,runStartedUTC:process.env.FX_RUN_STARTED_UTC,runId:process.env.GITHUB_RUN_ID??null,runAttempt:process.env.GITHUB_RUN_ATTEMPT??null,analysisOutcome,quickCheck:quick});
console.log(JSON.stringify(result,null,2));
if(result.failed)process.exitCode=1;
