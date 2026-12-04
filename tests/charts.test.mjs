import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {summarize} from '../src/indicators.mjs';
import {assessQuote} from '../src/quotes.mjs';
import {renderAnnotatedChart} from '../src/charts.mjs';
import {renderChartPng} from '../src/png-charts.mjs';

function candles(n=100){
  const start=Date.UTC(2026,10,1);
  return Array.from({length:n},(_,i)=>{
    const p=9.5+Math.sin(i/7)*0.07+i*0.0002;
    return {timestamp:start+i*900000,open:p-0.003,high:p+0.013,low:p-0.015,close:p+0.004};
  });
}
const metadata=svg=>JSON.parse(svg.match(/<metadata>(.*?)<\/metadata>/s)[1].replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&'));
const chartText=svg=>[...svg.matchAll(/<text\b[^>]*>(.*?)<\/text>/gs)].map(m=>m[1].replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')).join('\n');
function liveFixture(symbol='ZAR/JPY'){
  const rows=candles(),last=rows.at(-1),closeTime=last.timestamp+900000,generatedMs=closeTime+600000;
  const summary=summarize(rows,'m15',generatedMs),close=summary.close;
  summary.supports=[{price:close-.02},{price:close-.04},{price:close-.06}];
  summary.resistances=[{price:close+.02},{price:close+.04},{price:close+.06}];
  const forming=[{timestamp:closeTime,open:close,high:close+.05,low:close-.01,close:close+.03}];
  return {symbol,timeframe:'m15',candles:rows,forming,summary,generatedUTC:new Date(generatedMs).toISOString(),ticker:{bid:close+.03,ask:close+.035,timestamp:new Date(generatedMs-1000).toISOString(),status:'OPEN'}};
}

test('confirmed chart preserves exact OHLC annotations, both clocks, account and full indicators',()=>{
  const f=liveFixture();delete f.ticker;f.forming=[];
  const svg=renderAnnotatedChart(f),m=metadata(svg);
  assert.match(svg,/ローソク足/);assert.match(svg,/確定スイング高安値/);assert.match(svg,/最新確定終値/);
  assert.equal(m.symbol,'ZAR/JPY');assert.equal(m.account,'みんなのFX');assert.equal(m.priceType,'BID');
  assert.equal(m.generatedUTC,f.generatedUTC);assert.equal(m.latestCloseUTC,f.summary.latestCloseUTC);
  assert.equal(m.liveQuoteStatus,'unavailable');assert.equal(m.hasLiveQuote,false);
  assert.match(svg,/S3 /);assert.match(svg,/R3 /);assert.match(svg,/JST/);assert.match(svg,/UTC/);
  assert.match(svg,/Signal/);assert.match(svg,/Hist/);assert.match(svg,/条件未確認なら発注しない/);
  assert.equal((svg.match(/<rect x=/g)||[]).length>30,true);
});

test('forming OHLC and fresh quote remain separate from confirmed C and indicators',()=>{
  const f=liveFixture(),before=JSON.stringify(f.summary),svg=renderAnnotatedChart(f),m=metadata(svg);
  assert.equal(m.hasLiveQuote,true);assert.equal(m.quoteUTC,f.ticker.timestamp);assert.equal(m.bid,f.ticker.bid);assert.equal(m.ask,f.ticker.ask);
  assert.deepEqual(m.formingOpenUTC,[new Date(f.forming[0].timestamp).toISOString()]);
  assert.match(svg,/data-candle-state="forming"/);assert.match(svg,/stroke-dasharray="3,2"/);
  assert.match(chartText(svg),new RegExp('C｜最新確定終値（配信値とは別）\\n'+f.summary.close.toFixed(4).replace('.','\\.')));
  assert.equal(JSON.stringify(f.summary),before);
  assert.match(svg,/確定足の指標/);
});

test('crossed resistance is never a short-entry candidate; next higher R is selected without new prices',()=>{
  const f=liveFixture(),svg=renderAnnotatedChart(f);
  assert.match(chartText(svg),new RegExp('R1 '+f.summary.resistances[0].price.toFixed(4).replace('.','\\.')+'\\n旧抵抗・Bid上抜け中'));
  assert.match(chartText(svg),new RegExp('R2 '+f.summary.resistances[1].price.toFixed(4).replace('.','\\.')+'\\n次のショート開始観察'));
  f.ticker.bid=f.summary.resistances[2].price+.01;f.ticker.ask=f.ticker.bid+.005;
  const crossed=renderAnnotatedChart(f);
  assert.doesNotMatch(crossed,/次のショート開始観察/);assert.match(chartText(crossed),/上へ：ショート開始観察\n該当する候補なし/);
  assert.doesNotMatch(svg,/9\.124125/);
});

test('support breaks are marked and only the next valid lower support gets an observation role',()=>{
  const f=liveFixture('USD/JPY');f.ticker.bid=f.summary.supports[0].price-.01;f.ticker.ask=f.ticker.bid+.005;
  const svg=renderAnnotatedChart(f);
  assert.match(chartText(svg),/S1 [\d.]+\n旧支持・Bid下抜け中/);
  assert.match(chartText(svg),/S2 [\d.]+\n押し目\/下抜け観察/);
  assert.equal(metadata(svg).account,'GMOクリック証券');
});

test('stale, closed, future or malformed quotes do not draw live prices or entry labels',()=>{
  for(const change of [
    f=>{f.ticker.timestamp=new Date(Date.parse(f.generatedUTC)-120001).toISOString();},
    f=>{f.ticker.status='CLOSE';},
    f=>{f.ticker.timestamp=new Date(Date.parse(f.generatedUTC)+5001).toISOString();},
    f=>{f.ticker.ask=f.ticker.bid-.01;},
    f=>{f.ticker.bid=true;f.ticker.ask=2;},
    f=>{f.ticker.timestamp=[f.ticker.timestamp];}
  ]){
    const f=liveFixture();change(f);const svg=renderAnnotatedChart(f);
    assert.equal(metadata(svg).hasLiveQuote,false);assert.match(svg,/配信値：未更新\/判定不可/);
    assert.doesNotMatch(svg,/Bid [\d.]+　配信時点の価格/);assert.doesNotMatch(svg,/次のショート開始観察/);
  }
});

test('upstream quote validation cannot be overridden after invalid prices have been normalized',()=>{
  const f=liveFixture();
  f.ticker=assessQuote({...f.ticker,bid:true,ask:2},{now:Date.parse(f.generatedUTC)});
  assert.equal(f.ticker.bid,1);assert.equal(f.ticker.quality,'unavailable');
  assert.equal(metadata(renderAnnotatedChart(f)).hasLiveQuote,false);
  for(const quality of ['stale','market_closed','unavailable',null,'unrecognized']){
    const current=liveFixture();current.ticker.quality=quality;
    const svg=renderAnnotatedChart(current),m=metadata(svg);
    assert.equal(m.hasLiveQuote,false);assert.doesNotMatch(svg,/次のショート開始観察/);
    assert.match(svg,/配信Bidの構造：未更新\/判定不可/);
    assert.equal(m.liveQuoteStatus,['stale','market_closed'].includes(quality)?quality:'unavailable');
  }
});

test('confirmed structural failure and a live-only breach are distinguished without changing swing Dow',()=>{
  const f=liveFixture(),now=Date.parse(f.generatedUTC);
  f.ticker.bid=f.summary.importantLows.at(-1).price-.01;f.ticker.ask=f.ticker.bid+.005;
  f.summary=summarize(f.candles,'m15',now,{latestBid:f.ticker.bid,quoteTimestampUTC:f.ticker.timestamp});
  assert.equal(f.summary.trend,'上昇');assert.equal(f.summary.structuralState.confirmedTrendInvalidated,false);
  let svg=renderAnnotatedChart(f);
  assert.match(svg,/ダウ（確定スイング）上昇/);
  assert.match(svg,/配信Bid（終値未確定）：直近確定安値を下抜け／従来トレンドに反する動き・終値確認前/);
  assert.doesNotMatch(svg,/確定終値で従来トレンドの維持条件崩れ/);
  f.candles.at(-1).close=f.ticker.bid;f.candles.at(-1).low=f.ticker.bid-.01;
  f.summary=summarize(f.candles,'m15',now,{latestBid:f.ticker.bid,quoteTimestampUTC:f.ticker.timestamp});
  assert.equal(f.summary.structuralState.confirmedTrendInvalidated,true);
  svg=renderAnnotatedChart(f);
  assert.match(svg,/確定足終値：直近確定安値を下抜け／確定終値で従来トレンドの維持条件崩れ/);
  f.ticker.timestamp=new Date(Date.parse(f.ticker.timestamp)+1).toISOString();
  assert.match(renderAnnotatedChart(f),/配信Bidの構造：照合未取得/);
});

test('a bar whose period ended inside the two-minute grace is explicitly unconfirmed and awaiting confirmation',()=>{
  const f=liveFixture(),barEnd=f.forming[0].timestamp+900000;
  f.generatedUTC=new Date(barEnd+60000).toISOString();f.ticker.timestamp=f.generatedUTC;
  const svg=renderAnnotatedChart(f);
  assert.match(svg,/未確定（形成中・確定待ち）/);
  assert.match(svg,/data-candle-state="forming"/);
  assert.equal(metadata(svg).latestCloseUTC,f.summary.latestCloseUTC);
  assert.equal(metadata(svg).formingCount,1);
  f.generatedUTC=new Date(barEnd+120000).toISOString();
  assert.throws(()=>renderAnnotatedChart(f),/not current/);
});

test('missing levels display candidates-none and conflicting accounts or candles are rejected',()=>{
  const f=liveFixture();f.summary.supports=[];f.summary.resistances=[];
  const svg=renderAnnotatedChart(f);assert.match(svg,/S1 候補なし/);assert.match(svg,/R3 候補なし/);
  assert.throws(()=>renderAnnotatedChart({...f,account:'GMOクリック証券'}),/brokerage/);
  assert.throws(()=>renderAnnotatedChart({...f,summary:{...f.summary,close:f.summary.close+1}}),/close/);
  assert.throws(()=>renderAnnotatedChart({...f,forming:[f.candles.at(-1)]}),/overlaps/);
  assert.throws(()=>renderAnnotatedChart({...f,summary:{status:'insufficient'}}));
  assert.throws(()=>renderAnnotatedChart({...f,timeframe:'wrong'}));
});

test('PNG keeps matching SVG/live metadata at double resolution and rejects a different quote timestamp',async t=>{
  const f=liveFixture(),svg=renderAnnotatedChart(f),m=metadata(svg);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fx-live-chart-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const svgFile=path.join(dir,'chart.svg'),pngFile=path.join(dir,'chart.png');await fs.writeFile(svgFile,svg);
  const result=await renderChartPng(svgFile,pngFile,m);
  assert.equal(result.width,m.width*2);assert.equal(result.height,m.height*2);assert.equal(result.quoteUTC,m.quoteUTC);
  assert.equal(result.generatedUTC,m.generatedUTC);assert.match(result.sourceSvgSha256,/^[a-f0-9]{64}$/);
  await assert.rejects(renderChartPng(svgFile,pngFile,{...m,quoteUTC:'2026-11-01T00:00:00Z'}),/metadata mismatch/);
});
