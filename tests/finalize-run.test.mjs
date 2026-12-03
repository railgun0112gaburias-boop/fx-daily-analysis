import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {finalizeRun} from '../src/finalize-run.mjs';

const generatedUTC='2026-11-25T22:50:00.000Z';
const context={runStartedUTC:'2026-11-25T22:49:00.000Z',runId:'run-26',runAttempt:'1',now:Date.parse('2026-11-25T22:51:00.000Z'),analysisOutcome:'success'};
const frameNames=['m15','h1','h4','d1','w1'];
const pairSpecs=[['ZAR/JPY','みんなのFX','zarjpy'],['USD/JPY','GMOクリック証券','usdjpy']];

async function fixture(t) {
  const reportsDir=await fs.mkdtemp(path.join(os.tmpdir(),'fx-finalize-'));
  t.after(()=>fs.rm(reportsDir,{recursive:true,force:true}));
  await fs.mkdir(path.join(reportsDir,'charts'));
  const report={generatedUTC,runId:context.runId,runAttempt:context.runAttempt,source:'GMOコイン FX Public API (BID OHLC)',pairs:{}};
  for(const [symbol,account,instrument] of pairSpecs) {
    const entry={account,frames:{},charts:{},errors:[]};report.pairs[symbol]=entry;
    for(const timeframe of frameNames) {
      const latestCloseUTC='2026-11-25T22:00:00.000Z';
      entry.frames[timeframe]={status:'ok',latestCloseUTC,close:symbol==='ZAR/JPY'?9:159,trend:'混在',rsi14:50,macd12269:{macd:0,signal:0},supports:[],resistances:[],importantHighs:[],importantLows:[]};
      const relative=`charts/${instrument}_${timeframe}.svg`;entry.charts[timeframe]=relative;
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1180" height="620"><metadata>${JSON.stringify({symbol,timeframe,generatedUTC,latestCloseUTC})}</metadata><rect width="1180" height="620" fill="#101b2b"/><text x="10" y="30">確定高値 ${symbol}</text></svg>`;
      await fs.writeFile(path.join(reportsDir,relative),svg);
    }
  }
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  return {reportsDir,report};
}

async function changeMetadata(reportsDir,relative,change) {
  const filename=path.join(reportsDir,relative),svg=await fs.readFile(filename,'utf8');
  const match=svg.match(/<metadata>([\s\S]*?)<\/metadata>/);
  assert.ok(match,'The fixture must contain chart metadata.');
  const metadata=JSON.parse(match[1]);
  change(metadata);
  await fs.writeFile(filename,svg.replace(match[0],`<metadata>${JSON.stringify(metadata)}</metadata>`));
  return metadata;
}

async function schema3Fixture(t) {
  const result=await fixture(t),{reportsDir,report}=result;
  Object.assign(report,{schemaVersion:3,runStartedUTC:context.runStartedUTC,requestedCutoffUTC:generatedUTC});
  const latest={
    m15:'2026-11-25T22:45:00.000Z',h1:'2026-11-25T22:00:00.000Z',
    h4:'2026-11-25T20:00:00.000Z',d1:'2026-11-25T00:00:00.000Z',w1:'2026-11-23T00:00:00.000Z'
  };
  for(const [symbol,account] of pairSpecs) {
    const entry=report.pairs[symbol],bid=symbol==='ZAR/JPY'?9.001:159.001;
    Object.assign(entry,{
      priceType:'BID',marketStatus:'OPEN',executionPrices:{broker:account,rrStatus:'業者の約定Bid/Ask未取得のためRR未算定'},
      ticker:{timestamp:'2026-11-25T22:49:59.000Z',bid,ask:bid+0.005,status:'OPEN',quality:'ok',accountQuotes:false},
      formingFrames:{}
    });
    for(const timeframe of frameNames) {
      const latestCloseUTC=latest[timeframe];
      entry.frames[timeframe].latestCloseUTC=latestCloseUTC;
      entry.frames[timeframe].macd12269.histogram=0;
      entry.formingFrames[timeframe]={candles:[{timestamp:Date.parse(latestCloseUTC),open:bid,high:bid,low:bid,close:bid}]};
      await changeMetadata(reportsDir,entry.charts[timeframe],metadata=>Object.assign(metadata,{
        latestCloseUTC,account,priceType:'BID',quoteUTC:entry.ticker.timestamp,bid:entry.ticker.bid,ask:entry.ticker.ask,
        hasLiveQuote:true,formingOpenUTC:[latestCloseUTC]
      }));
    }
  }
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  return result;
}

test('publishes a verified current attempt with all 10 matching charts',async t=>{
  const {reportsDir}=await fixture(t);
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'success');assert.equal(result.publishable,true);assert.equal(result.failed,false);
  assert.equal(result.chartCount,10);
  assert.equal(result.pngChartCount,10);
  const markdown=await fs.readFile(path.join(reportsDir,'latest.md'),'utf8');
  assert.match(markdown,/ZAR\/JPY（みんなのFX）/);assert.match(markdown,/USD\/JPY（GMOクリック証券）/);
  assert.match(markdown,/!\[ZAR\/JPY 注釈付き4時間足\]\(\.\/charts\/zarjpy_h4\.png\)/);
  const report=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  assert.equal(report.pairs['ZAR/JPY'].chartArtifacts.h4.generatedUTC,generatedUTC);
  assert.equal(report.pairs['ZAR/JPY'].chartArtifacts.h4.width,2360);
  assert.equal(report.pairs['ZAR/JPY'].chartArtifacts.h4.height,1240);
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  assert.equal(report.pairs['ZAR/JPY'].chartArtifacts.h4.sourceSvgSha256,hash(await fs.readFile(path.join(reportsDir,'charts/zarjpy_h4.svg'))));
  assert.equal(report.pairs['ZAR/JPY'].chartArtifacts.h4.pngSha256,hash(await fs.readFile(path.join(reportsDir,'charts/zarjpy_h4.png'))));
});

test('a failed run replaces an old success snapshot and removes its images',async t=>{
  const {reportsDir,report}=await fixture(t);
  report.generatedUTC='2026-11-22T22:48:54.160Z';
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir,analysisOutcome:'failure'});
  assert.equal(result.status,'failed');assert.equal(result.publishable,true);assert.equal(result.failed,true);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  assert.equal(actual.generatedUTC,new Date(context.now).toISOString());
  assert.equal(actual.pairs['ZAR/JPY'].frames.m15.status,'unavailable');
  assert.deepEqual(actual.pairs['USD/JPY'].charts,{});assert.deepEqual(await fs.readdir(path.join(reportsDir,'charts')),[]);
});

test('a partial run retains only current usable charts and rejects mismatched images',async t=>{
  const {reportsDir,report}=await fixture(t);
  report.pairs['ZAR/JPY'].frames.m15={status:'unavailable',error:'HTTP 403'};
  report.pairs['ZAR/JPY'].errors=['m15: HTTP 403'];
  await fs.writeFile(path.join(reportsDir,'charts/zarjpy_m15.png'),'old PNG');
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const usdChart=path.join(reportsDir,'charts/usdjpy_h4.svg');
  const svg=await fs.readFile(usdChart,'utf8');
  await fs.writeFile(usdChart,svg.replace(generatedUTC,'2026-11-22T22:00:00.000Z'));
  const result=await finalizeRun({...context,reportsDir,analysisOutcome:'failure'});
  assert.equal(result.status,'partial');assert.equal(result.chartCount,8);assert.equal(result.failed,true);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  assert.equal(actual.pairs['USD/JPY'].frames.h4.status,'ok');assert.match(actual.pairs['USD/JPY'].frames.h4.chartError,/一致/);
  assert.equal(actual.pairs['ZAR/JPY'].charts.m15,undefined);assert.equal(actual.pairs['USD/JPY'].charts.h4,undefined);
  const files=await fs.readdir(path.join(reportsDir,'charts'));
  assert.equal(files.includes('zarjpy_m15.svg'),false);assert.equal(files.includes('usdjpy_h4.svg'),false);
  assert.equal(files.includes('zarjpy_m15.png'),false);
});

test('missing or foreign-attempt results cannot publish old successful data',async t=>{
  const {reportsDir,report}=await fixture(t);
  report.runId='another-run';
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'failed');assert.match(result.errors.join(' '),/実行ID/);
  await fs.writeFile(path.join(reportsDir,'latest.json'),'{broken');
  const broken=await finalizeRun({...context,reportsDir,analysisOutcome:'skipped'});
  assert.equal(broken.status,'failed');assert.match(broken.errors.join(' '),/読み込めません/);
});

test('a quick connection check does not publish or rewrite production artifacts',async t=>{
  const {reportsDir}=await fixture(t);
  const before=await fs.readFile(path.join(reportsDir,'latest.json'),'utf8');
  const result=await finalizeRun({...context,reportsDir,quickCheck:true});
  assert.equal(result.publishable,false);
  assert.equal(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'),before);
});

test('a current all-unavailable report preserves the actual fetch errors',async t=>{
  const {reportsDir,report}=await fixture(t);
  for(const entry of Object.values(report.pairs)) {
    entry.frames=Object.fromEntries(frameNames.map(frame=>[frame,{status:'unavailable',error:'HTTP 403'}]));
    entry.errors=['HTTP 403'];
  }
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir,analysisOutcome:'failure'});
  assert.equal(result.status,'failed');assert.equal(result.reportGeneratedUTC,generatedUTC);
  assert.match(result.errors.join(' '),/HTTP 403/);assert.deepEqual(await fs.readdir(path.join(reportsDir,'charts')),[]);
});

test('a verified market closure is recorded without making it a fetch failure',async t=>{
  const {reportsDir,report}=await fixture(t);
  for(const entry of Object.values(report.pairs)) for(const item of Object.values(entry.frames)) item.status='market_closed';
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'market_closed');assert.equal(result.failed,false);assert.equal(result.closedFrames,10);
  assert.equal(result.chartCount,0);assert.deepEqual(await fs.readdir(path.join(reportsDir,'charts')),[]);
});

test('schema 3 publishes only matching live quotes, accounts, confirmed bars and forming bars',async t=>{
  const {reportsDir,report}=await schema3Fixture(t);
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'success');assert.equal(result.failed,false);
  assert.equal(result.chartCount,10);assert.equal(result.pngChartCount,10);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  for(const [symbol,account] of pairSpecs) {
    assert.equal(actual.pairs[symbol].account,account);
    assert.equal(actual.pairs[symbol].executionPrices.broker,account);
    assert.equal(actual.pairs[symbol].ticker.accountQuotes,false);
    for(const timeframe of frameNames) {
      assert.equal(actual.pairs[symbol].frames[timeframe].status,'ok');
      assert.equal(actual.pairs[symbol].frames[timeframe].expectedCloseUTC,report.pairs[symbol].frames[timeframe].latestCloseUTC);
      assert.equal(actual.pairs[symbol].chartArtifacts[timeframe].quoteUTC,report.pairs[symbol].ticker.timestamp);
    }
  }
});

test('schema 3 rejects changed Bid and Ask even when the SVG quote timestamp is unchanged',async t=>{
  const {reportsDir,report}=await schema3Fixture(t);
  const relative=report.pairs['ZAR/JPY'].charts.h4;
  const altered=await changeMetadata(reportsDir,relative,metadata=>{metadata.bid+=0.02;metadata.ask+=0.02;});
  assert.equal(altered.quoteUTC,report.pairs['ZAR/JPY'].ticker.timestamp);
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'partial');assert.equal(result.chartCount,9);assert.equal(result.pngChartCount,9);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  assert.match(actual.pairs['ZAR/JPY'].frames.h4.chartError,/配信値がJSONと一致/);
  assert.equal(actual.pairs['ZAR/JPY'].charts.h4,undefined);
  assert.equal(actual.pairs['ZAR/JPY'].pngCharts.h4,undefined);
  assert.equal(actual.pairs['USD/JPY'].frames.h4.chartError,undefined);
  await assert.rejects(fs.access(path.join(reportsDir,relative)),{code:'ENOENT'});
});

test('schema 3 rejects incorrect or missing chart account, price type, quote time, live flag and forming time',async t=>{
  const {reportsDir,report}=await schema3Fixture(t);
  const corruptions=[
    ['ZAR/JPY','m15',metadata=>{metadata.account='GMOクリック証券';}],
    ['ZAR/JPY','h1',metadata=>{metadata.priceType='ASK';}],
    ['ZAR/JPY','h4',metadata=>{metadata.quoteUTC='2026-11-25T22:49:58.000Z';}],
    ['ZAR/JPY','d1',metadata=>{metadata.hasLiveQuote=false;}],
    ['ZAR/JPY','w1',metadata=>{metadata.formingOpenUTC=['2026-11-16T00:00:00.000Z'];}],
    ['USD/JPY','m15',metadata=>{delete metadata.account;}],
    ['USD/JPY','h1',metadata=>{delete metadata.bid;}]
  ];
  for(const [symbol,timeframe,change] of corruptions) await changeMetadata(reportsDir,report.pairs[symbol].charts[timeframe],change);
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'partial');assert.equal(result.chartCount,3);assert.equal(result.pngChartCount,3);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  for(const [symbol,timeframe] of corruptions) {
    assert.match(actual.pairs[symbol].frames[timeframe].chartError,/一致/,`${symbol} ${timeframe}`);
    assert.equal(actual.pairs[symbol].charts[timeframe],undefined);
    assert.equal(actual.pairs[symbol].pngCharts[timeframe],undefined);
    await assert.rejects(fs.access(path.join(reportsDir,report.pairs[symbol].charts[timeframe])),{code:'ENOENT'});
  }
});

test('schema 3 rejects report-level account confusion, executable-price claims and wrong attempt start',async t=>{
  const cases=[
    ['pair account',report=>{report.pairs['ZAR/JPY'].account='GMOクリック証券';},/通貨ペア・口座/],
    ['execution broker',report=>{report.pairs['USD/JPY'].executionPrices.broker='みんなのFX';},/分析対象口座/],
    ['reference mistaken for account quotes',report=>{report.pairs['USD/JPY'].ticker.accountQuotes=true;},/参照配信/],
    ['non-Bid chart prices',report=>{report.pairs['ZAR/JPY'].priceType='ASK';},/Bid基準/],
    ['run start from another attempt',report=>{report.runStartedUTC='2026-11-25T22:48:00.000Z';},/実行開始日時/]
  ];
  for(const [name,change,reason] of cases) await t.test(name,async sub=>{
    const {reportsDir,report}=await schema3Fixture(sub);
    change(report);
    await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
    const result=await finalizeRun({...context,reportsDir});
    assert.equal(result.status,'failed');assert.equal(result.failed,true);assert.match(result.errors.join(' '),reason);
    assert.equal(result.chartCount,0);assert.equal(result.pngChartCount,0);
    assert.deepEqual(await fs.readdir(path.join(reportsDir,'charts')),[]);
    const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
    assert.equal(actual.pairs['ZAR/JPY'].account,'みんなのFX');
    assert.equal(actual.pairs['USD/JPY'].account,'GMOクリック証券');
  });
});

test('schema 3 rejects invalid indicators while retaining legitimate RSI boundary values',async t=>{
  const {reportsDir,report}=await schema3Fixture(t);
  const zar=report.pairs['ZAR/JPY'].frames,usd=report.pairs['USD/JPY'].frames;
  zar.m15.rsi14=-0.01;zar.h1.rsi14=100.01;zar.h4.rsi14='50';zar.d1.rsi14=null;zar.w1.macd12269.macd=null;
  delete usd.m15.macd12269.histogram;
  usd.h1.macd12269.signal='0';usd.h4.macd12269.histogram=Infinity;
  usd.d1.rsi14=0;usd.w1.rsi14=100;
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'partial');assert.equal(result.availableFrames,2);assert.equal(result.chartCount,2);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  for(const [symbol,frames] of [['ZAR/JPY',frameNames],['USD/JPY',['m15','h1','h4']]]) for(const timeframe of frames) {
    assert.equal(actual.pairs[symbol].frames[timeframe].status,'unavailable');
    assert.match(actual.pairs[symbol].frames[timeframe].error,/RSI\/MACD/);
    assert.equal(actual.pairs[symbol].charts[timeframe],undefined);
  }
  assert.equal(actual.pairs['USD/JPY'].frames.d1.rsi14,0);
  assert.equal(actual.pairs['USD/JPY'].frames.w1.rsi14,100);
  assert.equal(actual.pairs['USD/JPY'].frames.d1.status,'ok');
  assert.equal(actual.pairs['USD/JPY'].frames.w1.status,'ok');
});

test('schema 3 independently rejects stale, future and wrong-boundary bars even when SVG timestamps match',async t=>{
  const {reportsDir,report}=await schema3Fixture(t),entry=report.pairs['ZAR/JPY'];
  const invalid={m15:['2026-11-25T22:30:00.000Z','stale'],h1:['2026-11-25T23:00:00.000Z','unavailable'],h4:['2026-11-25T22:00:00.000Z','unavailable']};
  for(const [timeframe,[latestCloseUTC]] of Object.entries(invalid)) {
    entry.frames[timeframe].latestCloseUTC=latestCloseUTC;
    await changeMetadata(reportsDir,entry.charts[timeframe],metadata=>{metadata.latestCloseUTC=latestCloseUTC;});
  }
  await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report));
  const result=await finalizeRun({...context,reportsDir});
  assert.equal(result.status,'partial');assert.equal(result.availableFrames,7);assert.equal(result.chartCount,7);
  const actual=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8'));
  for(const [timeframe,[,expectedStatus]] of Object.entries(invalid)) {
    assert.equal(actual.pairs['ZAR/JPY'].frames[timeframe].status,expectedStatus);
    assert.equal(actual.pairs['ZAR/JPY'].charts[timeframe],undefined);
  }
});
