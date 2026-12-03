import test from 'node:test';
import assert from 'node:assert/strict';
import {createGmoClient, gmoTradingDate, utcDailyFromFourHour} from '../src/gmo-public.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-25T16:02:00Z');
const response = (data, status = 200, headers = {}) => ({ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => ({status: 0, data, responsetime: '2026-11-25T16:02:00Z'})});
const apiCandle = (time, open = 150, high = 152, low = 149, close = 151) => ({openTime: String(time), open: String(open), high: String(high), low: String(low), close: String(close)});
const candle = (time, open = 150, high = 152, low = 149, close = 151) => ({timestamp: time, open, high, low, close});
function client(fetchImpl, options = {}) {
  return createGmoClient({fetchImpl, requestGapMs: 0, sleepImpl: async () => {}, clock: () => NOW, ...options});
}

test('GMO date flips at 06:00 JST, including year rollover', () => {
  assert.equal(gmoTradingDate(Date.parse('2026-11-25T20:59:59Z')), '20261125');
  assert.equal(gmoTradingDate(Date.parse('2026-11-25T21:00:00Z')), '20261126');
  assert.equal(gmoTradingDate(Date.parse('2026-12-31T21:00:00Z')), '20270101');
});

test('UTC daily OHLC keeps market gaps and excludes initial and final partial days', () => {
  const monday = Date.parse('2026-11-23T00:00:00Z');
  const rows = [
    candle(monday - DAY + 20 * HOUR, 140, 151, 138, 150),
    candle(monday + 20 * HOUR, 151, 155, 150, 154),
    candle(monday, 150, 153, 149, 152),
    candle(monday + 2 * DAY, 154, 156, 153, 155),
  ];
  assert.deepEqual(utcDailyFromFourHour(rows, {from: monday, now: monday + 2 * DAY + 5 * HOUR}), [candle(monday, 150, 155, 149, 154)]);
  assert.deepEqual(utcDailyFromFourHour(rows, {from: monday + HOUR, now: monday + 2 * DAY + 5 * HOUR}), []);
  assert.throws(() => utcDailyFromFourHour([candle(monday + HOUR)], {now: NOW}), /UTC-aligned/);
});

test('confirmed-only frames, 06 JST date partitions, and shared market status', async () => {
  const calls = [];
  const now = Date.parse('2026-11-25T21:01:00Z');
  const source = client(async rawUrl => {
    const url = new URL(rawUrl);
    calls.push(url);
    if (url.pathname.endsWith('/status')) return response({status: 'OPEN'});
    if (url.searchParams.get('interval') === '15min' && url.searchParams.get('date') === '20261125') {
      return response([apiCandle(Date.parse('2026-11-25T20:30:00Z')), apiCandle(Date.parse('2026-11-25T20:45:00Z'))]);
    }
    if (url.searchParams.get('interval') === '4hour') return response([apiCandle(Date.parse('2026-11-25T16:00:00Z')), apiCandle(Date.parse('2026-11-25T20:00:00Z'))]);
    return response([]);
  });
  const result = await source.fetchPairCandles({symbol: 'USD_JPY', now, quick: true});
  assert.deepEqual(result.candles.m15.map(row => row.timestamp), [Date.parse('2026-11-25T20:30:00Z')]);
  assert.deepEqual(result.candles.h4.map(row => row.timestamp), [Date.parse('2026-11-25T16:00:00Z')]);
  assert.deepEqual(result.metadata.requestedPartitions.m15, ['20261124', '20261125', '20261126']);
  assert.equal(result.metadata.marketStatus, 'OPEN');
  assert.equal(result.metadata.priceType, 'BID');
  assert.equal(result.metadata.closedOnly, true);
  await source.fetchPairCandles({symbol: 'ZAR_JPY', now, quick: true});
  assert.equal(calls.filter(url => url.pathname.endsWith('/status')).length, 1);
  assert.equal(calls.filter(url => url.searchParams.get('interval') === '4hour').length, 2, 'h4/d1 share one request per pair/year');
});

test('403 fails without retry, and a partial intraday history is never published', async () => {
  const calls = [];
  const source = client(async rawUrl => {
    const url = new URL(rawUrl);
    calls.push(url);
    if (url.pathname.endsWith('/status')) return response({status: 'OPEN'});
    if (url.searchParams.get('interval') === '15min') {
      if (url.searchParams.get('date') === '20261124') return response(null, 403);
      return response([apiCandle(Date.parse('2026-11-23T16:00:00Z'))]);
    }
    if (url.searchParams.get('interval') === '1hour' && url.searchParams.get('date') === '20261125') return response([apiCandle(Date.parse('2026-11-25T15:00:00Z'))]);
    return response([]);
  });
  const result = await source.fetchPairCandles({symbol: 'ZAR_JPY', now: NOW, quick: true});
  assert.match(result.errors.m15, /HTTP 403/);
  assert.deepEqual(result.candles.m15, []);
  assert.equal(result.candles.h1.length, 1);
  assert.equal(result.errors.h1, undefined);
  assert.equal(calls.filter(url => url.searchParams.get('interval') === '15min' && url.searchParams.get('date') === '20261124').length, 1);
  assert.equal(calls.filter(url => url.searchParams.get('interval') === '15min' && url.searchParams.get('date') === '20261125').length, 0);
});

test('old-year failure only invalidates dependent daily history; native h4 stays valid', async () => {
  let historicalAttempts = 0;
  const source = client(async rawUrl => {
    const url = new URL(rawUrl);
    if (url.pathname.endsWith('/status')) return response(null, 403);
    if (url.searchParams.get('interval') === '4hour') {
      if (url.searchParams.get('date') === '2025') {
        historicalAttempts++;
        return response(null, 503);
      }
      return response([apiCandle(Date.parse('2026-11-25T12:00:00Z'))]);
    }
    return response([]);
  });
  const result = await source.fetchPairCandles({symbol: 'USD_JPY', now: NOW});
  assert.equal(result.metadata.marketStatus, 'unknown');
  assert.match(result.metadata.marketStatusError, /403/);
  assert.equal(result.candles.h4.length, 1);
  assert.equal(result.errors.h4, undefined);
  assert.deepEqual(result.candles.d1, []);
  assert.match(result.errors.d1, /HTTP 503/);
  assert.equal(historicalAttempts, 3);
});

test('an unaligned row outside the requested window invalidates native h4 and daily', async () => {
  const source = client(async rawUrl => {
    const url = new URL(rawUrl);
    if (url.pathname.endsWith('/status')) return response({status: 'OPEN'});
    if (url.searchParams.get('interval') === '4hour') return response([
      apiCandle(Date.parse('2026-01-01T01:00:00Z')),
      apiCandle(Date.parse('2026-11-25T12:00:00Z')),
    ]);
    return response([]);
  });
  const result = await source.fetchPairCandles({symbol: 'USD_JPY', now: NOW, quick: true});
  assert.match(result.errors.h4, /not aligned/);
  assert.match(result.errors.d1, /not aligned/);
  assert.deepEqual(result.candles.h4, []);
  assert.deepEqual(result.candles.d1, []);
});

test('forming bars and the partial UTC day are separate from all confirmed series', async () => {
  const today=Date.parse('2026-11-25T00:00:00Z');
  const source=client(async raw=>{
    const url=new URL(raw),interval=url.searchParams.get('interval'),date=url.searchParams.get('date');
    if(url.pathname.endsWith('/status'))return response({status:'OPEN'});
    if(interval==='15min'&&date==='20261125')return response([
      apiCandle(today+15*HOUR+45*60_000),apiCandle(today+16*HOUR,151,170,148,165),apiCandle(today+16*HOUR+15*60_000,165,999,160,998)
    ]);
    if(interval==='1hour'&&date==='20261125')return response([
      apiCandle(today+15*HOUR),apiCandle(today+16*HOUR,151,170,148,165),apiCandle(today+17*HOUR,165,999,160,998)
    ]);
    if(interval==='4hour')return response([
      ...Array.from({length:6},(_,i)=>apiCandle(today-DAY+i*4*HOUR)),
      ...Array.from({length:4},(_,i)=>apiCandle(today+i*4*HOUR)),
      apiCandle(today+16*HOUR,151,170,148,165),apiCandle(today+20*HOUR,165,999,160,998)
    ]);
    return response([]);
  });
  const result=await source.fetchPairCandles({symbol:'USD_JPY',now:NOW,quick:true});
  assert.deepEqual(result.errors,{});
  for(const frame of ['m15','h1','h4']){
    assert.equal(result.forming[frame].length,1);
    assert.equal(result.forming[frame][0].timestamp,today+16*HOUR);
    assert.equal(result.forming[frame][0].close,165);
    assert.ok(result.candles[frame].every(row=>row.close===151));
    assert.ok(result.candles[frame].every(row=>!result.forming[frame].some(live=>live.timestamp===row.timestamp)));
  }
  assert.deepEqual(result.candles.d1,[candle(today-DAY)]);
  assert.deepEqual(result.forming.d1,[candle(today,150,170,148,165)]);
  assert.equal(result.metadata.closedOnly,true);
});

test('historical cache is reused while current dates, current year, status and each ticker stay on the network',async()=>{
  const records=new Map(),reads=[],writes=[],network=[];
  const cache={
    read:async url=>{reads.push(new URL(url));return records.get(url)??null;},
    write:async(url,data,fetchedUTC)=>{writes.push(new URL(url));records.set(url,{data,fetchedUTC});}
  };
  let tickerCount=0;
  const fetchImpl=async raw=>{
    const url=new URL(raw);network.push(url);
    if(url.pathname.endsWith('/status'))return response({status:'OPEN'});
    if(url.pathname.endsWith('/ticker'))return response([{symbol:'USD_JPY',bid:String(159+(++tickerCount)/100),ask:String(159.01+tickerCount/100),timestamp:new Date(NOW).toISOString(),status:'OPEN'}]);
    return response([]);
  };
  const first=client(fetchImpl,{cache});
  const a=await first.fetchPairCandles({symbol:'USD_JPY',now:NOW});
  const second=client(fetchImpl,{cache});
  const b=await second.fetchPairCandles({symbol:'USD_JPY',now:NOW});
  const tickerA=await second.fetchTicker(),tickerB=await second.fetchTicker();
  assert.equal(a.metadata.cacheHits,0);assert.ok(b.metadata.cacheHits>0);
  assert.ok(b.metadata.networkRequests<a.metadata.networkRequests);
  assert.notEqual(tickerA.quotes.USD_JPY.bid,tickerB.quotes.USD_JPY.bid);
  for(const url of [...reads,...writes]){
    assert.ok(url.pathname.endsWith('/klines'));
    assert.notEqual(url.searchParams.get('date'),'20261125');
    assert.notEqual(url.searchParams.get('date'),'2026');
  }
  assert.ok(writes.some(url=>url.searchParams.get('date')==='2025'));
  assert.equal(network.filter(url=>url.pathname.endsWith('/status')).length,2);
  assert.equal(network.filter(url=>url.pathname.endsWith('/ticker')).length,2);
  assert.equal(network.filter(url=>url.searchParams.get('interval')==='4hour'&&url.searchParams.get('date')==='2026').length,2);
  assert.equal(tickerA.quotes.ZAR_JPY.symbol,'ZAR_JPY');
  assert.equal(tickerA.quotes.ZAR_JPY.bid,undefined,'missing pair is not replaced with the other pair');
});

test('newly historical date and year partitions bypass cache until the final candle confirmation grace ends',async()=>{
  for(const [base,target,interval] of [
    ['2026-11-25T21:00:00Z','20261125','15min'],
    ['2027-01-01T00:00:00Z','2026','4hour']
  ]){
    for(const seconds of [60,120]){
      const now=Date.parse(base)+seconds*1000,reads=[],writes=[];
      const cache={read:async raw=>{reads.push(new URL(raw));return null;},write:async raw=>{writes.push(new URL(raw));}};
      const source=client(async raw=>response(new URL(raw).pathname.endsWith('/status')?{status:'OPEN'}:[]),{cache,clock:()=>now});
      await source.fetchPairCandles({symbol:'USD_JPY',now,quick:true});
      const matches=urls=>urls.some(url=>url.searchParams.get('date')===target&&url.searchParams.get('interval')===interval);
      assert.equal(matches(reads),seconds===120,`${target} read at ${seconds}s`);
      assert.equal(matches(writes),seconds===120,`${target} write at ${seconds}s`);
    }
  }
});

test('cache read and write failures are warnings and do not replace successful network OHLC',async()=>{
  const source=client(async raw=>{
    const url=new URL(raw);
    if(url.pathname.endsWith('/status'))return response({status:'OPEN'});
    if(url.searchParams.get('interval')==='15min'&&url.searchParams.get('date')==='20261124')return response([apiCandle(Date.parse('2026-11-24T15:00:00Z'))]);
    return response([]);
  },{cache:{read:async()=>{throw Error('cache unreadable');},write:async()=>{throw Error('disk full');}}});
  const result=await source.fetchPairCandles({symbol:'ZAR_JPY',now:NOW,quick:true});
  assert.deepEqual(result.errors,{});assert.equal(result.candles.m15.length,1);
  assert.ok(result.metadata.requestLog.some(entry=>/cache unreadable/.test(entry.cacheReadWarning??'')));
  assert.ok(result.metadata.requestLog.some(entry=>/disk full/.test(entry.cacheWriteWarning??'')));
});

test('ticker shape errors are explicit and cannot be replaced with candles or cache data',async()=>{
  let cacheCalls=0;
  const source=client(async()=>response({USD_JPY:{bid:'159',ask:'160'}}),{cache:{read:async()=>{cacheCalls++;return {data:[]};},write:async()=>{cacheCalls++;}}});
  await assert.rejects(source.fetchTicker(),/ticker is not an array/);assert.equal(cacheCalls,0);
});
