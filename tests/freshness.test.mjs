import test from 'node:test';
import assert from 'node:assert/strict';
import {markFreshness,overlapsGmoSession,expectedCandleClose,assessReportFreshness} from '../src/freshness.mjs';

const minute=60_000;
const day=24*60*minute;
const periods={m15:15*minute,h1:60*minute,h4:4*60*minute,d1:day,w1:7*day};
const iso=ms=>new Date(ms).toISOString();
const summary=latestCloseUTC=>({status:'ok',latestCloseUTC,close:9,rsi14:55,ageHours:0});

test('all UTC timeframes advance exactly after the two-minute confirmation grace',()=>{
  const boundary=Date.parse('2026-11-23T00:00:00Z'); // Monday UTC, including weekly boundary.
  const previousCloses={
    m15:'2026-11-22T23:45:00.000Z',h1:'2026-11-22T23:00:00.000Z',
    h4:'2026-11-21T00:00:00.000Z',d1:'2026-11-21T00:00:00.000Z',w1:'2026-11-16T00:00:00.000Z'
  };
  for(const [tf,period] of Object.entries(periods)){
    const previous=summary(previousCloses[tf]);
    const before=markFreshness(previous,tf,'OPEN',boundary+2*minute-1);
    assert.equal(before.status,'ok',tf);
    assert.equal(before.expectedCloseUTC,previous.latestCloseUTC,tf);
    const at=markFreshness(previous,tf,'OPEN',boundary+2*minute);
    assert.equal(at.status,'stale',tf);
    assert.equal(at.expectedCloseUTC,iso(boundary),tf);
    assert.equal(markFreshness(summary(iso(boundary)),tf,'OPEN',boundary+2*minute).status,'ok',tf);
  }
});

test('one missing latest candle is stale even when a permissive age value says fresh',()=>{
  const now=Date.parse('2026-11-25T13:07:00Z');
  const expected={m15:'2026-11-25T13:00:00Z',h1:'2026-11-25T13:00:00Z',h4:'2026-11-25T12:00:00Z',d1:'2026-11-25T00:00:00Z',w1:'2026-11-23T00:00:00Z'};
  for(const [tf,close] of Object.entries(expected)){
    const result=markFreshness(summary(iso(Date.parse(close)-periods[tf])),tf,'OPEN',now);
    assert.equal(result.status,'stale',tf);
    assert.equal(result.expectedCloseUTC,iso(Date.parse(close)),tf);
  }
  // The documented weekend closure overrides an obsolete OPEN status, and an
  // entirely non-trading Sunday UTC candle must never be demanded.
  const weekend=markFreshness(summary('2026-11-28T00:00:00Z'),'d1','OPEN',Date.parse('2026-11-29T07:07:00Z'));
  assert.equal(weekend.status,'market_closed');
  assert.equal(weekend.expectedCloseUTC,'2026-11-28T00:00:00.000Z');
});

test('closed and maintenance states suppress analysis while retaining expected cutoff',()=>{
  const now=Date.parse('2026-11-25T13:07:00Z');
  const frame=summary('2026-11-25T13:00:00Z');
  for(const state of ['CLOSE','CLOSED','PREOPEN']){
    const result=markFreshness(frame,'m15',state,now);
    assert.equal(result.status,'market_closed',state);
    assert.equal(result.expectedCloseUTC,'2026-11-25T13:00:00.000Z',state);
  }
  assert.equal(markFreshness(frame,'m15','MAINTENANCE',now).status,'unavailable');
  assert.equal(frame.status,'ok');
  const unavailable={status:'unavailable',error:'HTTP 503'};
  assert.equal(markFreshness(unavailable,'m15','CLOSED',now),unavailable);
});

test('invalid and not-yet-confirmed timestamps cannot become current charts',()=>{
  const now=Date.parse('2026-11-23T00:01:59Z');
  assert.equal(markFreshness(summary('2026-11-23T00:00:00Z'),'w1','OPEN',now).status,'unavailable');
  assert.equal(markFreshness(summary('invalid'),'m15','OPEN',now).status,'unavailable');
});

test('GMO session opens Monday 07 JST and closes Saturday 06 JST without a DST shift',()=>{
  for(const sunday of ['2026-07-05','2027-01-03']){
    const open=Date.parse(`${sunday}T22:00:00Z`),close=open+4*day+23*60*minute;
    assert.equal(overlapsGmoSession(open-minute,open),false);
    assert.equal(overlapsGmoSession(open,open+1),true);
    assert.equal(overlapsGmoSession(close-1,close),true);
    assert.equal(overlapsGmoSession(close,close+day),false);
    assert.equal(overlapsGmoSession(close,open+7*day+1),true);
  }
  assert.equal(overlapsGmoSession(NaN,1),false);
  assert.equal(overlapsGmoSession(10,10),false);
  assert.equal(overlapsGmoSession(10,9),false);
});

test('Monday 07:53 JST keeps the last traded H1, H4, and daily candles current',()=>{
  const now=Date.parse('2026-11-29T22:53:00Z'); // November 30, Monday, 07:53 JST.
  const expected={
    m15:'2026-11-29T22:45:00.000Z',h1:'2026-11-27T21:00:00.000Z',
    h4:'2026-11-28T00:00:00.000Z',d1:'2026-11-28T00:00:00.000Z',w1:'2026-11-23T00:00:00.000Z'
  };
  for(const [tf,latestCloseUTC] of Object.entries(expected)){
    assert.equal(iso(expectedCandleClose(tf,now)),latestCloseUTC,tf);
    const frame=markFreshness(summary(latestCloseUTC),tf,'OPEN',now);
    assert.equal(frame.status,'ok',tf);
    assert.equal(frame.expectedCloseUTC,latestCloseUTC,tf);
  }
});

test('the first Monday hourly candle becomes mandatory at 08:02 JST, not before',()=>{
  const previous=summary('2026-11-27T21:00:00.000Z');
  assert.equal(markFreshness(previous,'h1','OPEN',Date.parse('2026-11-29T23:01:59.999Z')).status,'ok');
  const now=Date.parse('2026-11-29T23:02:00Z');
  const stale=markFreshness(previous,'h1','OPEN',now);
  assert.equal(stale.status,'stale');
  assert.equal(stale.expectedCloseUTC,'2026-11-29T23:00:00.000Z');
  assert.equal(markFreshness(summary('2026-11-29T23:00:00.000Z'),'h1','OPEN',now).status,'ok');
  for(const tf of ['h4','d1']){
    assert.equal(markFreshness(summary('2026-11-28T00:00:00.000Z'),tf,'OPEN',now).status,'ok',tf);
  }
});

test('UTC partial-session H4, daily and weekly candles become current at Monday 09:02 JST',()=>{
  const now=Date.parse('2026-11-30T00:02:00Z');
  for(const tf of ['h4','d1','w1']){
    assert.equal(iso(expectedCandleClose(tf,now)),'2026-11-30T00:00:00.000Z',tf);
    assert.equal(markFreshness(summary('2026-11-30T00:00:00.000Z'),tf,'OPEN',now).status,'ok',tf);
  }
});

function reportFixture(generatedUTC,closes,marketStatus='OPEN'){
  return {generatedUTC,pairs:Object.fromEntries(['ZAR/JPY','USD/JPY'].map(symbol=>[symbol,{
    marketStatus,frames:Object.fromEntries(Object.entries(closes).map(([tf,close])=>[tf,summary(close)]))
  }]))};
}

test('report consumers re-evaluate at read time instead of trusting saved ok or ageHours',()=>{
  const report=reportFixture('2026-12-03T22:17:00.000Z',{
    m15:'2026-12-03T22:15:00.000Z',h1:'2026-12-03T22:00:00.000Z',
    h4:'2026-12-03T20:00:00.000Z',d1:'2026-12-03T00:00:00.000Z',w1:'2026-11-30T00:00:00.000Z'
  });
  const early=assessReportFreshness(report,Date.parse('2026-12-03T22:18:00Z'));
  assert.equal(early.needsRefresh,false);
  const later=assessReportFreshness(report,Date.parse('2026-12-03T22:32:00Z'));
  assert.equal(later.needsRefresh,true);
  assert.equal(later.pairs['ZAR/JPY'].m15.status,'stale');
  assert.equal(later.pairs['USD/JPY'].m15.expectedCloseUTC,'2026-12-03T22:30:00.000Z');
  assert.equal(report.pairs['ZAR/JPY'].frames.m15.status,'ok','Read-time validation must not mutate its input.');
  const old=assessReportFreshness(report,Date.parse('2026-12-04T01:10:00Z'));
  assert.equal(old.needsRefresh,true);
  assert.equal(old.pairs['USD/JPY'].h1.status,'stale');
  assert.equal(old.pairs['USD/JPY'].d1.status,'stale');
});

test('missing, future-dated, and quick-check reports require refresh',()=>{
  const now=Date.parse('2026-12-03T22:18:00Z');
  assert.equal(assessReportFreshness(null,now).needsRefresh,true);
  assert.equal(assessReportFreshness({generatedUTC:'invalid'},now).needsRefresh,true);
  assert.equal(assessReportFreshness({generatedUTC:iso(now+6000)},now).needsRefresh,true);
  assert.equal(assessReportFreshness({generatedUTC:iso(now),quickCheck:true},now).needsRefresh,true);
});

test('a report generated immediately before Monday opening requires refresh after opening',()=>{
  const report=reportFixture('2026-11-29T21:59:00.000Z',{
    m15:'2026-11-27T21:00:00.000Z',h1:'2026-11-27T21:00:00.000Z',
    h4:'2026-11-28T00:00:00.000Z',d1:'2026-11-28T00:00:00.000Z',w1:'2026-11-23T00:00:00.000Z'
  },'CLOSED');
  for(const pair of Object.values(report.pairs)) for(const frame of Object.values(pair.frames)) frame.status='market_closed';
  const before=assessReportFreshness(report,Date.parse('2026-11-29T21:59:30Z'));
  assert.equal(before.needsRefresh,false);
  const after=assessReportFreshness(report,Date.parse('2026-11-29T22:03:00Z'));
  assert.equal(after.ageSeconds,240);
  assert.equal(after.needsRefresh,true,'A recent CLOSED snapshot cannot establish the newly opened market status.');
  assert.equal(report.pairs['ZAR/JPY'].marketStatus,'CLOSED','Read-time validation must not invent a live market status.');
});

test('schema 3 refreshes expired live quotes even while all five confirmed bars remain current',()=>{
  const report=reportFixture('2026-12-03T22:46:00.000Z',{
    m15:'2026-12-03T22:45:00.000Z',h1:'2026-12-03T22:00:00.000Z',
    h4:'2026-12-03T20:00:00.000Z',d1:'2026-12-03T00:00:00.000Z',w1:'2026-11-30T00:00:00.000Z'
  });
  report.schemaVersion=3;
  // Same shape as the live GMO public-feed snapshot; these are reference quotes.
  for(const [symbol,pair] of Object.entries(report.pairs)) pair.ticker={
    symbol:symbol.replace('/','_'),bid:symbol==='ZAR/JPY'?9.25:160.886,ask:symbol==='ZAR/JPY'?9.259:160.917,
    timestamp:'2026-12-03T22:46:00.000Z',fetchedUTC:report.generatedUTC,status:'OPEN',
    priceSource:'GMO Coin Forex Public API',accountQuotes:false,ageSeconds:0,quality:'ok',spreadBasis:'reference_provider_only'
  };
  assert.equal(assessReportFreshness(report,Date.parse('2026-12-03T22:47:00Z')).needsRefresh,false);
  const now=Date.parse('2026-12-03T22:59:00Z'),expired=assessReportFreshness(report,now);
  assert.equal(expired.ageSeconds,13*60);
  assert.equal(expired.needsRefresh,true);
  for(const symbol of Object.keys(report.pairs)){
    assert.ok(Object.values(expired.pairs[symbol]).every(frame=>frame.status==='ok'));
    assert.equal(expired.quotes[symbol].quality,'stale');
    assert.equal(expired.quotes[symbol].ageSeconds,13*60);
    assert.equal(report.pairs[symbol].ticker.quality,'ok','Read-time validation must not mutate the saved snapshot.');
  }
  const current=structuredClone(report);current.generatedUTC=iso(now);
  for(const pair of Object.values(current.pairs)) pair.ticker.timestamp=iso(now-1000);
  const fresh=assessReportFreshness(current,now);
  assert.equal(fresh.needsRefresh,false);
  assert.equal(fresh.quotes['ZAR/JPY'].quality,'ok');
  assert.equal(fresh.quotes['USD/JPY'].quality,'ok');
  const missing=structuredClone(current);delete missing.pairs['ZAR/JPY'].ticker;
  assert.equal(assessReportFreshness(missing,now).needsRefresh,true);
  assert.equal(assessReportFreshness(missing,now).quotes['ZAR/JPY'].quality,'unavailable');
  const invalid=structuredClone(current);invalid.pairs['USD/JPY'].ticker.ask=1;
  assert.equal(assessReportFreshness(invalid,now).needsRefresh,true);
  assert.equal(assessReportFreshness(invalid,now).quotes['USD/JPY'].quality,'unavailable');
});

test('schema 3 does not require a live quote during scheduled or provider-confirmed closures',()=>{
  const report=reportFixture('2026-11-29T07:06:00.000Z',{
    m15:'2026-11-27T21:00:00.000Z',h1:'2026-11-27T21:00:00.000Z',
    h4:'2026-11-28T00:00:00.000Z',d1:'2026-11-28T00:00:00.000Z',w1:'2026-11-23T00:00:00.000Z'
  });
  report.schemaVersion=3;
  const closed=assessReportFreshness(report,Date.parse('2026-11-29T07:07:00Z'));
  assert.equal(closed.needsRefresh,false);
  assert.equal(closed.quotes['ZAR/JPY'].quality,'market_closed');
  report.generatedUTC='2026-11-30T00:06:00.000Z';
  for(const pair of Object.values(report.pairs))pair.marketStatus='CLOSED';
  const providerClosed=assessReportFreshness(report,Date.parse('2026-11-30T00:07:00Z'));
  assert.equal(providerClosed.needsRefresh,false);
  assert.equal(providerClosed.quotes['USD/JPY'].quality,'market_closed');
});
