import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCandles,closedOnly,ema,rsi,macd,dow,levels,structuralState,weeksFromDaily,summarize} from '../src/indicators.mjs';
function fixture(n=90,step=900000){return Array.from({length:n},(_,i)=>{const p=9+i*.005+.01*Math.sin(i*.6);return {timestamp:Date.UTC(2026,0,1)+i*step,open:p,high:p+.02,low:p-.02,close:p+.003};});}
test('OHLC validity, order and duplicates',()=>{const d=fixture(3);assert.deepEqual(normalizeCandles([d[2],d[0],d[1],d[1]]).map(x=>x.timestamp),d.map(x=>x.timestamp));assert.throws(()=>normalizeCandles([{timestamp:1,open:1,high:0,low:0,close:1}]));});
test('incomplete candle and 2-minute confirmation',()=>{const d=fixture(2);assert.equal(closedOnly(d,'m15',d[1].timestamp+900000).length,1);assert.equal(closedOnly(d,'m15',d[1].timestamp+1020000).length,2);});
test('EMA RSI MACD and Dow calculations',()=>{const d=fixture();assert.equal(ema(d.map(x=>x.close),20).length,d.length);assert.ok(Number.isFinite(rsi(d.map(x=>x.close))));assert.ok(Number.isFinite(macd(d.map(x=>x.close)).histogram));assert.ok(dow(d).trend);assert.equal(summarize(d,'m15',Date.UTC(2026,2,1)).status,'ok');});
test('weekly UTC aggregation excludes incomplete week',()=>{const d=[{timestamp:Date.UTC(2026,10,2),open:1,high:1.2,low:.9,close:1.1},{timestamp:Date.UTC(2026,10,3),open:1.1,high:1.4,low:1,close:1.3},{timestamp:Date.UTC(2026,10,9),open:1.3,high:1.5,low:1.2,close:1.4}];const w=weeksFromDaily(d,Date.UTC(2026,10,11));assert.equal(w.closed.length,1);assert.equal(w.closed[0].high,1.4);assert.equal(w.forming.close,1.4);});

const candlesFrom=values=>values.map((close,i)=>({timestamp:Date.UTC(2026,10,27)+i*900000,open:close,high:close+.2,low:close-.2,close}));
const risingThenBreak=()=>candlesFrom([10,11,12,11,10,11,12,13,12,11,12,13,14,13,12,13,15,11.6]);
test('confirmed low break is visible while lagging swing Dow still says up',()=>{
  const rows=risingThenBreak(),s=structuralState(rows);
  assert.equal(dow(rows).trend,'上昇');
  assert.equal(s.confirmedClose.state,'below_last_swing_low');
  assert.equal(s.confirmedLowBreak.level,11.8);
  assert.equal(s.confirmedTrendInvalidated,true);
  assert.equal(s.confirmedClose.isConfirmed,true);
  assert.equal(s.latestBid,null);
  assert.equal(s.breakoutDoesNotConfirmTrendReversal,true);
});
test('confirmed high break also invalidates a lagging downtrend without declaring a new uptrend',()=>{
  const rows=risingThenBreak().map(c=>({timestamp:c.timestamp,open:30-c.open,high:30-c.low,low:30-c.high,close:30-c.close}));
  const s=structuralState(rows);
  assert.equal(s.confirmedDow,'下落');assert.equal(s.confirmedClose.breakoutDirection,'up');
  assert.equal(s.confirmedTrendInvalidated,true);assert.equal(s.breakoutDoesNotConfirmTrendReversal,true);
});
test('reclaim does not erase a prior confirmed break of the still-referenced low',()=>{
  const rows=[...risingThenBreak(),{...risingThenBreak().at(-1),timestamp:Date.UTC(2026,10,27)+18*900000,open:12.4,high:12.6,low:12.2,close:12.4}];
  const s=structuralState(rows);
  assert.equal(s.confirmedDow,'上昇');
  assert.equal(s.confirmedClose.state,'inside_last_swing_range');
  assert.equal(s.confirmedTrendInvalidated,true);
  assert.equal(s.confirmedLowBreak.close,11.6);
});
test('live low break cannot alter confirmed Dow, confirmed low, or indicator inputs',()=>{
  const rows=risingThenBreak().slice(0,-1),before=JSON.stringify(rows);
  const s=structuralState(rows,{latestBid:11.6,quoteTimestampUTC:'2026-11-27T05:00:00Z'});
  assert.equal(s.confirmedDow,'上昇');
  assert.equal(s.confirmedTrendInvalidated,false);
  assert.equal(s.latestBid.belowLastSwingLow,true);
  assert.equal(s.latestBid.violatesConfirmedTrend,true);
  assert.equal(s.latestBid.isConfirmed,false);
  assert.equal(s.confirmedLowBreak,null);
  assert.equal(JSON.stringify(rows),before);
});
test('latest Bid above old resistance marks an unconfirmed retest candidate, not support',()=>{
  const rows=candlesFrom([10,11,12,11,10,11,12,13,12,11,12,13,14,13,12,13]);
  const prior=levels(rows),s=structuralState(rows,{latestBid:14.5,quoteTimestampUTC:'2026-11-27T05:00:00Z'});
  assert.ok(prior.resistances.some(p=>p.price===14.2));
  assert.equal(s.latestBid.breakoutDirection,'up');
  assert.ok(s.latestBid.brokenResistanceCandidates.some(p=>p.price===14.2));
  assert.ok(s.latestBid.supportRetestCandidates.some(p=>p.price===14.2));
  assert.equal(s.latestBid.remainingSupports.some(p=>p.price===14.2),false);
  assert.deepEqual(levels(rows),prior);
});
test('equal-price swings produce unique support/resistance with latest occurrence',()=>{
  const rows=candlesFrom([10,11,12,11,10,11,12,11,10,11,12,11,10,11]);
  const {supports,resistances}=levels(rows);
  assert.equal(supports.length,1);assert.equal(resistances.length,1);
  assert.equal(supports[0].price,9.8);assert.equal(resistances[0].price,12.2);
  assert.equal(supports[0].timestamp,rows[8].timestamp);
  assert.equal(resistances[0].timestamp,rows[10].timestamp);
});
test('Wilder RSI has correct seeding, warmup and flat-series edge case',()=>{
  const a=Array.from({length:15},(_,i)=>i%2===0?10:11);
  assert.equal(rsi(a.slice(0,14)),null);assert.equal(rsi(a),50);
  assert.ok(Math.abs(rsi([...a,11])-53.57142857142857)<1e-12);
  assert.equal(rsi(Array(20).fill(10)),50);
  assert.equal(rsi(Array.from({length:20},(_,i)=>i+1)),100);
  assert.equal(rsi(Array.from({length:20},(_,i)=>20-i)),0);
});
test('MACD 12/26/9 uses nine MACD observations for the SMA-seeded signal',()=>{
  assert.equal(macd(Array(33).fill(100)),null);
  const m=macd([...Array(33).fill(100),101]),difference=2/13-2/27;
  assert.ok(Math.abs(m.macd-difference)<1e-12);
  assert.ok(Math.abs(m.signal-difference/9)<1e-12);
  assert.ok(Math.abs(m.histogram-difference*8/9)<1e-12);
  const linear=macd(Array.from({length:40},(_,i)=>i+1));
  assert.ok(Math.abs(linear.macd-7)<1e-12);assert.ok(Math.abs(linear.signal-7)<1e-12);assert.ok(Math.abs(linear.histogram)<1e-12);
});
test('indicator inputs reject invalid prices/periods instead of returning NaN',()=>{
  for(const bad of [null,'',false,NaN,Infinity])assert.throws(()=>normalizeCandles([{timestamp:1,open:bad,high:2,low:1,close:1}]));
  assert.throws(()=>normalizeCandles([{timestamp:1,open:0,high:2,low:0,close:1}]));
  assert.throws(()=>ema([1,2,NaN],2));assert.throws(()=>rsi([1,2,3],0));assert.throws(()=>macd([1,2,3],26,12,9));
  assert.throws(()=>structuralState(fixture(),{latestBid:0,quoteTimestampUTC:'2026-11-27T00:00:00Z'}));
  assert.throws(()=>structuralState(fixture(),{latestBid:9}));
});
test('summary remains compatible while reporting full indicator settings and structural state',()=>{
  const rows=fixture(),plain=summarize(rows,'m15',Date.UTC(2026,2,1));
  const live=summarize(rows,'m15',Date.UTC(2026,2,1),{latestBid:10,quoteTimestampUTC:'2026-03-01T00:00:00Z'});
  assert.equal(plain.trend,live.trend);assert.equal(plain.rsi14,live.rsi14);assert.deepEqual(plain.macd12269,live.macd12269);
  assert.equal(live.structuralState.confirmedClose.timestampUTC,live.latestCloseUTC);
  assert.deepEqual(live.indicatorSettings.macd,{fast:12,slow:26,signal:9,emaSeed:'SMA',minimumCloses:34});
});
