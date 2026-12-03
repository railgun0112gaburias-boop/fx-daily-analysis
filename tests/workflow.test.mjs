import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const publisher=fileURLToPath(new URL('../.github/scripts/publish-report.sh',import.meta.url));
const workflow=fileURLToPath(new URL('../.github/workflows/daily-fx.yml',import.meta.url));
const started='2026-12-03T22:00:00.000Z';
const generated='2026-12-03T22:00:01.000Z';

function git(cwd,...args) {
  const result=spawnSync('git',args,{cwd,encoding:'utf8',env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  assert.equal(result.status,0,`${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fx-publish-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const remote=path.join(root,'remote.git'),work=path.join(root,'work');
  await fs.mkdir(work);
  git(root,'init','--bare','--initial-branch=main',remote);
  git(work,'init','--initial-branch=main');
  git(work,'config','user.name','FX workflow test');
  git(work,'config','user.email','fx-test@example.invalid');
  git(work,'remote','add','origin',remote);
  await fs.mkdir(path.join(work,'reports','charts'),{recursive:true});
  await fs.writeFile(path.join(work,'program.txt'),'original source\n');
  await fs.writeFile(path.join(work,'reports','latest.json'),'{}\n');
  await fs.writeFile(path.join(work,'reports','status.json'),'{}\n');
  await fs.writeFile(path.join(work,'reports','charts','obsolete.svg'),'old chart');
  git(work,'add','.');git(work,'commit','-m','Initial source and old report');
  git(work,'push','-u','origin','main');
  const sha=git(work,'rev-parse','HEAD');
  const env={...process.env,GITHUB_REF:'refs/heads/main',GITHUB_SHA:sha,GITHUB_RUN_ID:'test-run',GITHUB_RUN_ATTEMPT:'1',
    FX_RUN_STARTED_UTC:started,FX_QUICK_CHECK:'0',GITHUB_OUTPUT:path.join(root,'outputs'),GITHUB_STEP_SUMMARY:path.join(root,'summary'),GIT_TERMINAL_PROMPT:'0'};
  const report={generatedUTC:generated,runStartedUTC:started,runId:env.GITHUB_RUN_ID,runAttempt:'1',runStatus:'success'};
  const status={generatedUTC:generated,reportGeneratedUTC:generated,runStartedUTC:started,runId:env.GITHUB_RUN_ID,runAttempt:'1',status:'success'};
  async function write(reportValue=report,statusValue=status) {
    await fs.writeFile(path.join(work,'reports','latest.json'),JSON.stringify(reportValue));
    await fs.writeFile(path.join(work,'reports','status.json'),JSON.stringify(statusValue));
  }
  await write();
  return {root,remote,work,sha,env,report,status,write,
    publish:(overrides={})=>spawnSync('bash',[publisher],{cwd:work,encoding:'utf8',env:{...env,...overrides}}),
    head:()=>git(remote,'rev-parse','refs/heads/main')};
}

async function advanceMain(fixture) {
  const other=path.join(fixture.root,'other');
  git(fixture.root,'clone',fixture.remote,other);
  git(other,'config','user.name','Concurrent source update');
  git(other,'config','user.email','other@example.invalid');
  await fs.writeFile(path.join(other,'program.txt'),'newer source\n');
  git(other,'add','program.txt');git(other,'commit','-m','New source');
  return {other,sha:git(other,'rev-parse','HEAD')};
}

test('publishes only the current finalized attempt and propagates obsolete chart deletion',async t=>{
  const fx=await fixture(t);
  await fs.rm(path.join(fx.work,'reports','charts','obsolete.svg'));
  const result=fx.publish();
  assert.equal(result.status,0,result.stderr);
  assert.notEqual(fx.head(),fx.sha);
  assert.equal(git(fx.remote,'show','main:program.txt'),'original source');
  assert.equal(JSON.parse(git(fx.remote,'show','main:reports/latest.json')).runId,'test-run');
  assert.equal(git(fx.remote,'ls-tree','-r','--name-only','main').includes('obsolete.svg'),false);
  assert.match(await fs.readFile(fx.env.GITHUB_OUTPUT,'utf8'),/publish_result=published/);
});

test('publishes a current failed status rather than retaining an older successful report',async t=>{
  const fx=await fixture(t);
  await fx.write({...fx.report,runStatus:'failed'},{...fx.status,status:'failed'});
  const result=fx.publish();
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(git(fx.remote,'show','main:reports/status.json')).status,'failed');
});

test('does not publish a different run attempt, a quick check, or a non-main ref',async t=>{
  const fx=await fixture(t);
  await fx.write({...fx.report,runAttempt:'0'});
  assert.notEqual(fx.publish().status,0);
  await fx.write();
  assert.notEqual(fx.publish({FX_QUICK_CHECK:'1'}).status,0);
  assert.notEqual(fx.publish({GITHUB_REF:'refs/heads/review'}).status,0);
  assert.equal(fx.head(),fx.sha);
});

test('refuses results from a source commit superseded before publication',async t=>{
  const fx=await fixture(t),update=await advanceMain(fx);
  git(update.other,'push','origin','main');
  const result=fx.publish();
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/superseded report was not published/);
  assert.equal(fx.head(),update.sha);
  assert.equal(git(fx.remote,'show','main:reports/latest.json'),'{}');
});

test('a source update between verification and push is rejected without force or overwrite',async t=>{
  const fx=await fixture(t),update=await advanceMain(fx);
  const hook=path.join(fx.work,'.git','hooks','pre-push');
  // The competing push occurs after the script's remote-HEAD check.
  await fs.writeFile(hook,'#!/bin/sh\ngit -C "$FX_TEST_COMPETING_WORKTREE" push origin main\n');
  await fs.chmod(hook,0o755);
  const result=fx.publish({FX_TEST_COMPETING_WORKTREE:update.other});
  assert.notEqual(result.status,0);
  assert.equal(fx.head(),update.sha);
  assert.equal(git(fx.remote,'show','main:reports/latest.json'),'{}');
});

test('a refresh request supersedes the old run and permits a new attempt at the requested HEAD',async t=>{
  const fx=await fixture(t),requestWork=path.join(fx.root,'request');
  git(fx.root,'clone',fx.remote,requestWork);
  git(requestWork,'config','user.name','Refresh request');
  git(requestWork,'config','user.email','refresh@example.invalid');
  await fs.mkdir(path.join(requestWork,'requests'));
  await fs.writeFile(path.join(requestWork,'requests','refresh.json'),JSON.stringify({schemaVersion:1,requestId:'morning-refresh',requestedUTC:started}));
  git(requestWork,'add','requests/refresh.json');git(requestWork,'commit','-m','Request current market report');
  git(requestWork,'push','origin','main');
  const requestedSha=git(requestWork,'rev-parse','HEAD');
  assert.notEqual(fx.publish().status,0,'The older queued attempt must not overwrite the request HEAD.');
  assert.equal(fx.head(),requestedSha);
  const newReport={...fx.report,runId:'refresh-run'};
  const newStatus={...fx.status,runId:'refresh-run'};
  await fs.writeFile(path.join(requestWork,'reports','latest.json'),JSON.stringify(newReport));
  await fs.writeFile(path.join(requestWork,'reports','status.json'),JSON.stringify(newStatus));
  const result=spawnSync('bash',[publisher],{cwd:requestWork,encoding:'utf8',env:{...fx.env,GITHUB_SHA:requestedSha,GITHUB_RUN_ID:'refresh-run'}});
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(git(fx.remote,'show','main:reports/status.json')).runId,'refresh-run');
  assert.equal(JSON.parse(git(fx.remote,'show','main:requests/refresh.json')).requestId,'morning-refresh');
});

test('never commits tracked source edits or unexpected staged files with a report',async t=>{
  const fx=await fixture(t);
  await fs.writeFile(path.join(fx.work,'program.txt'),'changed during analysis\n');
  assert.notEqual(fx.publish().status,0);
  git(fx.work,'restore','program.txt');
  await fs.writeFile(path.join(fx.work,'unrelated.txt'),'not a report');
  git(fx.work,'add','unrelated.txt');
  assert.notEqual(fx.publish().status,0);
  assert.equal(fx.head(),fx.sha);
});

test('workflow has four JST morning opportunities, current-attempt checkout, and failure diagnostics',async()=>{
  const yaml=await fs.readFile(workflow,'utf8');
  assert.match(yaml,/cron: '17 5,6,7 \* \* \*'/);
  assert.match(yaml,/cron: '47 7 \* \* \*'/);
  assert.equal((yaml.match(/timezone: 'Asia\/Tokyo'/g)??[]).length,2);
  assert.match(yaml,/branches: \[main\]/);
  assert.match(yaml,/ref: \$\{\{ github\.sha \}\}/);
  assert.match(yaml,/'\.github\/scripts\/\*\*'/);
  assert.match(yaml,/'requests\/refresh\.json'/);
  assert.match(yaml,/if: always\(\) && steps\.checkout\.outcome == 'success'/);
  assert.match(yaml,/gmo-ohlc-v1-/);
  assert.match(yaml,/npm ci --no-audit --no-fund/);
});
