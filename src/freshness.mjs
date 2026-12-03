import {assessQuote} from './quotes.mjs';

const MINUTE=60_000;
const DAY=24*60*MINUTE;
const PERIODS={m15:15*MINUTE,h1:60*MINUTE,h4:4*60*MINUTE,d1:DAY,w1:7*DAY};
const CONFIRMATION_GRACE=2*MINUTE;
const MONDAY_UTC=Date.UTC(1970,0,5);
const WEEK=7*DAY;

// GMO Coin's published FX session: Monday 07:00 to Saturday 05:59 JST,
// with no DST adjustment. Special closures still require the API market status.
// https://support.coin.z.com/hc/ja/articles/17887547134361
export function overlapsGmoSession(start,end){
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return false;
  const anchor=MONDAY_UTC-2*60*MINUTE; // Sunday 22:00 UTC = Monday 07:00 JST.
  const sessionLength=4*DAY+23*60*MINUTE; // Friday 21:00 UTC is exclusive.
  const week=Math.floor((start-anchor)/WEEK);
  for(let offset=0;offset<=1;offset++){
    const open=anchor+(week+offset)*WEEK,close=open+sessionLength;
    if(Math.max(start,open)<Math.min(end,close))return true;
  }
  return false;
}

export function expectedCandleClose(tf,now=Date.now()){
  const period=PERIODS[tf];
  if(!period||!Number.isFinite(now))throw new RangeError('Invalid timeframe or freshness cutoff');
  const anchor=tf==='w1'?MONDAY_UTC:0;
  let expected=anchor+Math.floor((now-CONFIRMATION_GRACE-anchor)/period)*period;
  // A UTC H4/day bucket can contain only part of a trading session. Keep that
  // real partial-session bar, but never demand an entirely closed weekend bar.
  for(let n=0;n<400;n++,expected-=period){
    if(overlapsGmoSession(expected-period,expected))return expected;
  }
  throw new RangeError('No scheduled trading candle found');
}

// Match closedOnly's two-minute grace and the provider's documented session.
export function markFreshness(summary,tf,marketStatus,now=Date.now()){
  if(summary.status!=='ok')return summary;
  const expectedClose=expectedCandleClose(tf,now);
  const expectedCloseUTC=new Date(expectedClose).toISOString();
  const result={...summary,expectedCloseUTC};
  const state=String(marketStatus??'UNKNOWN').toUpperCase();
  if(['CLOSE','CLOSED','PREOPEN'].includes(state)||!overlapsGmoSession(now,now+1)){
    return {...result,status:'market_closed',reason:'未更新/判定不可（取得元市場休場。指標値は最終確定足の参考値）'};
  }
  if(state==='MAINTENANCE'){
    return {...result,status:'unavailable',reason:'未更新/判定不可（取得元市場メンテナンス）'};
  }
  if(state!=='OPEN')return {...result,status:'unavailable',reason:'未更新/判定不可（取得元市場状態を確認できません）'};
  const latestClose=Date.parse(summary.latestCloseUTC);
  if(!Number.isFinite(latestClose)){
    return {...result,status:'unavailable',reason:'未更新/判定不可（最新確定足時刻を確認できません）'};
  }
  if(latestClose<expectedClose){
    return {...result,status:'stale',reason:'未更新/判定不可（期待する最新確定足 '+expectedCloseUTC+' に未到達）'};
  }
  if(latestClose>expectedClose){
    return {...result,status:'unavailable',reason:'未更新/判定不可（足の時刻が確定猶予後のUTC区切りと一致しません）'};
  }
  return result;
}

// Consumers must re-check against their read time, not trust yesterday's
// generated-time status:'ok'. This is also the morning refresh trigger gate.
export function assessReportFreshness(report,now=Date.now()){
  const generated=Date.parse(report?.generatedUTC),scheduledOpen=overlapsGmoSession(now,now+1),result={checkedUTC:new Date(now).toISOString(),generatedUTC:report?.generatedUTC??null,ageSeconds:Number.isFinite(generated)?(now-generated)/1000:null,needsRefresh:false,pairs:{},quotes:{}};
  if(!Number.isFinite(generated)||generated>now+5000||report?.quickCheck){result.needsRefresh=true;result.reason='Invalid report generation time or quick-check report';}
  for(const symbol of ['ZAR/JPY','USD/JPY']){
    const p=report?.pairs?.[symbol],rows={};
    for(const tf of Object.keys(PERIODS)){
      const f=p?.frames?.[tf];
      rows[tf]=f?markFreshness({...f,status:f.status==='market_closed'?'ok':f.status},tf,p.marketStatus,now):{status:'unavailable'};
      if(!['ok','market_closed'].includes(rows[tf].status))result.needsRefresh=true;
    }
    result.pairs[symbol]=rows;
    if(report?.schemaVersion>=3){
      // Confirmed candles can remain current long after a live quote expires.
      // Recompute quote quality at read time; saved quality/age are not evidence.
      const quote=assessQuote(p?.ticker,{now,marketStatus:scheduledOpen?p?.marketStatus:'CLOSED'});
      result.quotes[symbol]=quote;
      if(scheduledOpen&&!['ok','market_closed'].includes(quote.quality))result.needsRefresh=true;
    }
  }
  if(result.ageSeconds>20*60&&scheduledOpen)result.needsRefresh=true;
  if(Number.isFinite(generated)&&!overlapsGmoSession(generated,generated+1)&&scheduledOpen)result.needsRefresh=true;
  return result;
}
