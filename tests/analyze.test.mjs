import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {analyze,buildPairReport,PAIRS} from '../src/analyze.mjs';
import {WINDOWS} from '../src/indicators.mjs';
import {expectedCandleClose,overlapsGmoSession} from '../src/freshness.mjs';

const NOW=Date.parse('2026-12-04T03:37:00Z');
const usd=PAIRS.find(p=>p.symbol==='USD/JPY');
const round=n=>Math.round(n*1e6)/1e6;
const candle=(timestamp,close,high=close+.04,low=close-.04)=>({timestamp,open:close,high:round(high),low:round(low),close:round(close)});
function history(tf,now,count,base){
  const period=WINDOWS[tf],times=[];
  for(let end=expectedCandleClose(tf,now);times.length<count;end-=period){
    if(overlapsGmoSession(end-period,end))times.push(end-period);
  }
  return times.reverse().map((time,i)=>candle(time,base+.1*Math.sin(i*.73)+.025*Math.sin(i*.17)));
}
function fetched(now=NOW,base=159){
  return {candles:Object.fromEntries(['m15','h1','h4','d1'].map(tf=>[tf,history(tf,now,tf==='d1'?360:96,base)])),
    forming:{m15:[],h1:[],h4:[],d1:[]},errors:{},
    metadata:{provider:'GMOコイン',priceType:'BID',accountQuotes:false,marketStatus:'OPEN',fetchedUTC:new Date(now).toISOString(),networkRequests:0}};
}
const quote=(pair=usd,now=NOW,patch={})=>({symbol:pair.apiSymbol,bid:pair.apiSymbol==='USD_JPY'?159.12:9.12,ask:pair.apiSymbol==='USD_JPY'?159.125:9.129,status:'OPEN',timestamp:new Date(now).toISOString(),...patch});
const confirmedFields=frame=>({close:frame.close,latestCloseUTC:frame.latestCloseUTC,count:frame.count,trend:frame.trend,
  highs:frame.importantHighs,lows:frame.importantLows,rsi:frame.rsi14,macd:frame.macd12269,
  structuralClose:frame.structuralState.confirmedClose});

test('forming OHLC cannot contaminate confirmed RSI, MACD, Dow or swing confirmation',()=>{
  const input=fetched(),original=buildPairReport(usd,input,quote(),NOW);
  const changed=structuredClone(input);
  for(const tf of ['m15','h1','h4','d1']){
    const start=Math.floor(NOW/WINDOWS[tf])*WINDOWS[tf];
    changed.forming[tf]=[candle(start,500,900,.1)];
  }
  const current=buildPairReport(usd,changed,quote(),NOW);
  for(const tf of ['m15','h1','h4','d1']){
    assert.equal(current.frames[tf].status,'ok',tf);
    assert.deepEqual(confirmedFields(current.frames[tf]),confirmedFields(original.frames[tf]),tf);
    assert.deepEqual(current._candleSets[tf],original._candleSets[tf]);
    assert.equal(current.formingFrames[tf].candles[0].close,500);
    assert.equal(current.formingFrames[tf].candles[0].high,900);
    assert.ok(current._candleSets[tf].every(c=>c.timestamp+WINDOWS[tf]+120000<=NOW));
  }
});

test('pending candles move to confirmed exactly at the two-minute grace for all native/daily frames',()=>{
  for(const tf of ['m15','h1','h4','d1']){
    const boundary=Date.parse(tf==='d1'?'2026-12-04T00:00:00Z':'2026-12-04T04:00:00Z');
    const before=boundary+119999,input=fetched(before),pending=candle(boundary-WINDOWS[tf],159.25);
    input.forming[tf]=[pending];
    const a=buildPairReport(usd,input,quote(usd,before),before);
    assert.equal(a.frames[tf].status,'ok',tf+' before grace');
    assert.equal(a._candleSets[tf].some(c=>c.timestamp===pending.timestamp),false);
    assert.deepEqual(a.formingFrames[tf].candles,[pending]);
    const after=before+1,b=buildPairReport(usd,input,quote(usd,after),after);
    assert.equal(b.frames[tf].status,'ok',tf+' after grace');
    assert.equal(b.frames[tf].latestCloseUTC,new Date(boundary).toISOString());
    assert.equal(b.frames[tf].close,159.25);
    assert.equal(b._candleSets[tf].length,a._candleSets[tf].length+1);
    assert.deepEqual(b.formingFrames[tf].candles,[]);
  }
});

test('forming day updates only the forming week, leaving confirmed weekly indicators and OHLC unchanged',()=>{
  const input=fetched(),base=buildPairReport(usd,input,quote(),NOW);
  const day=Math.floor(NOW/WINDOWS.d1)*WINDOWS.d1;
  input.forming.d1=[candle(day,500,900,.1)];
  const current=buildPairReport(usd,input,quote(),NOW);
  assert.equal(current.frames.w1.status,'ok');
  assert.deepEqual(confirmedFields(current.frames.w1),confirmedFields(base.frames.w1));
  assert.deepEqual(current._candleSets.w1,base._candleSets.w1);
  const week=current.formingFrames.w1.candles[0];
  assert.equal(week.timestamp,Date.parse('2026-11-30T00:00:00Z'));
  assert.equal(week.high,900);assert.equal(week.low,.1);assert.equal(week.close,500);
  assert.equal(current._candleSets.w1.some(c=>c.high===900),false);
});

test('weekly boundary respects two-minute grace and cannot absorb the new Monday forming day',()=>{
  const boundary=Date.parse('2026-12-07T00:00:00Z'),before=boundary+119999,input=fetched(before);
  const sunday=candle(boundary-WINDOWS.d1,159.4),monday=candle(boundary,500,900,.1);
  input.forming.d1=[sunday,monday];
  const a=buildPairReport(usd,input,quote(usd,before),before);
  assert.equal(a.frames.w1.latestCloseUTC,'2026-11-30T00:00:00.000Z');
  const after=before+1,b=buildPairReport(usd,input,quote(usd,after),after);
  assert.equal(b.frames.w1.latestCloseUTC,'2026-12-07T00:00:00.000Z');
  assert.equal(b.frames.w1.close,159.4);
  assert.equal(b._candleSets.w1.at(-1).high<900,true);
  assert.equal(b.formingFrames.w1.candles[0].timestamp,boundary);
  assert.equal(b.formingFrames.w1.candles[0].close,500);
});

test('each account is kept distinct from the reference provider and execution quotes stay unavailable',()=>{
  for(const pair of PAIRS){
    const p=buildPairReport(pair,fetched(NOW,pair===usd?159:9),quote(pair,NOW,{accountQuotes:true,priceSource:pair.account}),NOW);
    assert.equal(p.account,pair.account);
    assert.equal(p.fetch.provider,'GMOコイン');assert.equal(p.fetch.accountQuotes,false);
    assert.equal(p.ticker.priceSource,'GMO Coin Forex Public API');assert.equal(p.ticker.accountQuotes,false);
    assert.equal(p.executionPrices.broker,pair.account);assert.equal(p.executionPrices.accountQuotesAvailable,false);
    assert.equal(p.executionPrices.rr,null);
    assert.deepEqual(p.executionPrices.entry,{buy:'ASK',sell:'BID'});
    assert.deepEqual(p.executionPrices.exit,{long:'BID',short:'ASK'});
  }
});

test('stale/future/invalid ticker never reaches current Bid structural analysis while confirmed frames remain valid',()=>{
  const input=fetched(),fresh=buildPairReport(usd,input,quote(),NOW);
  for(const raw of [quote(usd,NOW-120001,{bid:200,ask:201}),quote(usd,NOW+5001,{bid:200,ask:201}),quote(usd,NOW,{bid:NaN}),undefined]){
    const p=buildPairReport(usd,input,raw,NOW);
    assert.notEqual(p.ticker.quality,'ok');assert.ok(p.errors.some(e=>e.startsWith('ticker:')));
    for(const tf of ['m15','h1','h4','d1','w1']){
      assert.equal(p.frames[tf].status,'ok',tf);
      assert.equal(p.frames[tf].structuralState.latestBid,null);
      assert.deepEqual(confirmedFields(p.frames[tf]),confirmedFields(fresh.frames[tf]));
    }
  }
  const exact=buildPairReport(usd,input,quote(usd,NOW-120000),NOW);
  assert.equal(exact.ticker.quality,'ok');assert.equal(exact.frames.m15.structuralState.latestBid.price,159.12);
});

test('a ticker for the other currency cannot become the current price of this account',()=>{
  const wrong=quote(PAIRS.find(p=>p.symbol==='ZAR/JPY'),NOW,{status:'CLOSE'});
  const p=buildPairReport(usd,fetched(),wrong,NOW);
  assert.notEqual(p.ticker.quality,'ok');
  assert.equal(p.ticker.bid,null);assert.equal(p.ticker.ask,null);assert.equal(p.marketStatus,'OPEN');
  assert.equal(p.frames.m15.structuralState.latestBid,null);
  assert.equal(p.frames.m15.status,'ok');
  assert.throws(()=>buildPairReport({...usd,account:'みんなのFX'},fetched(),quote(),NOW),/Currency\/account mismatch/);
});

test('one missing timeframe does not erase other valid timeframes; missing daily affects only daily and weekly',()=>{
  for(const tf of ['m15','h1','h4','d1']){
    const input=fetched();input.errors[tf]='fixture source failed';input.candles[tf]=[];
    const p=buildPairReport(usd,input,quote(),NOW);
    assert.equal(p.frames[tf].status,'unavailable');assert.match(p.frames[tf].error,/fixture source failed/);
    for(const other of ['m15','h1','h4','d1','w1']){
      if(other===tf)continue;
      assert.equal(p.frames[other].status,tf==='d1'&&other==='w1'?'unavailable':'ok',`${tf} failure, ${other}`);
    }
    assert.equal(p.account,'GMOクリック証券');assert.equal(p.ticker.quality,'ok');
  }
});

test('analyze refreshes current partitions after cold history and captures quotes only after the refresh',async t=>{
  const reportsDir=await fs.mkdtemp(path.join(os.tmpdir(),'fx-analyze-regression-'));t.after(()=>fs.rm(reportsDir,{recursive:true,force:true}));
  await fs.mkdir(path.join(reportsDir,'charts'));
  await fs.writeFile(path.join(reportsDir,'charts','obsolete.svg'),'old image');
  await fs.writeFile(path.join(reportsDir,'latest.md'),'old report');
  const events=[];let current=NOW,calls=0;
  const client={
    fetchPairCandles:async({symbol,now})=>{
      events.push('candles '+symbol);const data=fetched(now,symbol==='USD_JPY'?159:9);
      current+=++calls<=2?20000:500;data.metadata.fetchedUTC=new Date(current).toISOString();data.metadata.networkRequests=2;return data;
    },
    fetchTicker:async()=>{events.push('ticker');current+=250;return {quotes:Object.fromEntries(PAIRS.map(p=>[p.apiSymbol,quote(p,current)]))};}
  };
  const {report,failed}=await analyze({client,reportsDir,quick:false,clock:()=>current});
  assert.equal(failed,false);
  assert.deepEqual(events,['candles ZAR_JPY','candles USD_JPY','candles ZAR_JPY','candles USD_JPY','ticker']);
  assert.equal(report.generatedUTC,new Date(current).toISOString());assert.equal(report.snapshotNotStreaming,true);
  for(const pair of PAIRS){
    const p=report.pairs[pair.symbol];assert.equal(p.account,pair.account);assert.equal(p._candleSets,undefined);
    assert.equal(p.ticker.quality,'ok');assert.equal(Object.keys(p.charts).length,5);
    for(const file of Object.values(p.charts))assert.match(await fs.readFile(path.join(reportsDir,file),'utf8'),/<svg/);
  }
  await assert.rejects(fs.access(path.join(reportsDir,'charts','obsolete.svg')));
  assert.match(await fs.readFile(path.join(reportsDir,'latest.md'),'utf8'),/生成中/);
  assert.equal(JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8')).generatedUTC,report.generatedUTC);
});

test('quick-check default destination never overwrites production JSON, Markdown or charts',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'fx-quick-destination-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const existing={'reports/latest.json':'production JSON','reports/latest.md':'production Markdown','reports/charts/usdjpy_h4.svg':'production SVG'};
  await fs.mkdir(path.join(cwd,'reports/charts'),{recursive:true});
  for(const [file,content]of Object.entries(existing))await fs.writeFile(path.join(cwd,file),content);
  const moduleURL=new URL('../src/analyze.mjs',import.meta.url).href;
  const script=`import {analyze,PAIRS} from ${JSON.stringify(moduleURL)};
    const now=${NOW};
    const client={fetchPairCandles:async()=>({candles:{m15:[],h1:[],h4:[],d1:[]},forming:{},errors:{},metadata:{marketStatus:'OPEN',provider:'GMOコイン',networkRequests:0}}),
      fetchTicker:async()=>({quotes:Object.fromEntries(PAIRS.map(p=>[p.apiSymbol,{symbol:p.apiSymbol,bid:159,ask:159.005,timestamp:new Date(now).toISOString(),status:'OPEN'}]))})};
    await analyze({quick:true,client,clock:()=>now});`;
  const env={...process.env};delete env.FX_REPORTS_DIR;
  await promisify(execFile)(process.execPath,['--input-type=module','--eval',script],{cwd,env});
  for(const [file,content]of Object.entries(existing))assert.equal(await fs.readFile(path.join(cwd,file),'utf8'),content,file);
  const quick=JSON.parse(await fs.readFile(path.join(cwd,'.cache/quick-report/latest.json'),'utf8'));
  assert.equal(quick.quickCheck,true);assert.equal(quick.generatedUTC,new Date(NOW).toISOString());
  assert.match(await fs.readFile(path.join(cwd,'.cache/quick-report/latest.md'),'utf8'),/生成中/);
});
