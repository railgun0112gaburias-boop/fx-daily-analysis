import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createGmoClient} from './gmo-public.mjs';
import {createOhlcCache} from './ohlc-cache.mjs';
import {normalizeCandles,closedOnly,weeksFromDaily,summarize,WINDOWS} from './indicators.mjs';
import {renderAnnotatedChart} from './charts.mjs';
import {markFreshness} from './freshness.mjs';
import {assessQuote} from './quotes.mjs';

export const PAIRS=[
 {symbol:'ZAR/JPY',apiSymbol:'ZAR_JPY',instrument:'zarjpy',account:'みんなのFX'},
 {symbol:'USD/JPY',apiSymbol:'USD_JPY',instrument:'usdjpy',account:'GMOクリック証券'}
];
const FRAMES=['m15','h1','h4','d1','w1'];
const SOURCE='GMO Coin Forex Public API (BID OHLC + reference BID/ASK)';
const combine=(a=[],b=[])=>normalizeCandles([...new Map([...a,...b].map(c=>[c.timestamp,c])).values()]);

export function buildPairReport(pair,fetched,rawQuote,now){
 if(!PAIRS.some(p=>p.symbol===pair.symbol&&p.apiSymbol===pair.apiSymbol&&p.account===pair.account))throw Error('Currency/account mismatch');
 const quoteMatches=rawQuote?.symbol===pair.apiSymbol;
 const marketStatus=(quoteMatches?rawQuote.status:null)??fetched.metadata?.marketStatus??'UNKNOWN';
 const ticker=assessQuote(quoteMatches?rawQuote:null,{now,marketStatus});
 if(!quoteMatches){ticker.quality='unavailable';ticker.reason='未更新/判定不可（配信通貨ペアの不一致または未取得）';ticker.symbol=pair.apiSymbol;}
 const frames={},formingFrames={},candleSets={},errors=[],all={};
 for(const tf of ['m15','h1','h4','d1']){
  try{
   if(fetched.errors?.[tf])throw Error(fetched.errors[tf]);
   all[tf]=combine(fetched.candles?.[tf],fetched.forming?.[tf]);
   candleSets[tf]=closedOnly(all[tf],tf,now);
   formingFrames[tf]={status:'unconfirmed',sourceFetchedUTC:fetched.metadata?.fetchedUTC??null,candles:all[tf].filter(c=>c.timestamp<=now&&c.timestamp+WINDOWS[tf]+120000>now)};
   const options=ticker.quality==='ok'?{latestBid:ticker.bid,quoteTimestampUTC:ticker.timestamp}:{};
   frames[tf]={...markFreshness(summarize(candleSets[tf],tf,now,options),tf,marketStatus,now),source:SOURCE,priceType:'BID',rawCount:fetched.metadata?.rawCounts?.[tf]??all[tf].length,rawCountBasis:fetched.metadata?.rawCountBasis?.[tf]??'native OHLC',confirmedCount:candleSets[tf].length};
  }catch(error){frames[tf]={status:'unavailable',error:error.message};formingFrames[tf]={status:'unavailable',candles:[]};errors.push(`${tf}: ${error.message}`);}
 }
 if(all.d1?.length&&!fetched.errors?.d1){
  const weeks=weeksFromDaily(all.d1,now-120000);candleSets.w1=weeks.closed;
  formingFrames.w1={status:'unconfirmed',sourceFetchedUTC:fetched.metadata?.fetchedUTC??null,candles:weeks.forming?[weeks.forming]:[]};
  frames.w1={...markFreshness(summarize(weeks.closed,'w1',now,ticker.quality==='ok'?{latestBid:ticker.bid,quoteTimestampUTC:ticker.timestamp}:{}),'w1',marketStatus,now),source:SOURCE,priceType:'BID',confirmedCount:weeks.closed.length};
 }else{frames.w1={status:'unavailable',error:'daily candles were not retrieved'};formingFrames.w1={status:'unavailable',candles:[]};errors.push('w1: daily candles missing');}
 if(!['ok','market_closed'].includes(ticker.quality))errors.push('ticker: '+ticker.reason);
 return {account:pair.account,source:SOURCE,priceType:'BID',marketStatus,fetch:fetched.metadata,ticker,frames,formingFrames,charts:{},errors,
  executionPrices:{analysisBasis:'BID',entry:{buy:'ASK',sell:'BID'},exit:{long:'BID',short:'ASK'},accountQuotesAvailable:false,broker:pair.account,rr:null,rrStatus:'実口座の入口・損切り・利確のBid/Ask未取得。Bidだけの値幅比を実約定RRとして扱いません。'},_candleSets:candleSets};
}

export async function analyze({quick=process.env.FX_QUICK_CHECK==='1',reportsDir=process.env.FX_REPORTS_DIR??(quick?'.cache/quick-report':'reports'),client=null,clock=Date.now}={}){
 const started=clock(),env=process.env;
 client??=createGmoClient({cache:createOhlcCache({directory:env.FX_CACHE_DIR??'.cache/gmo',clock}),clock});
 const inputs={};
 for(const pair of PAIRS){
  console.log('Fetching '+pair.symbol+' (provider GMO Coin; account '+pair.account+')');
  inputs[pair.symbol]=await client.fetchPairCandles({symbol:pair.apiSymbol,now:clock(),quick});
 }
 // Cold history is followed by one short refresh of current partitions. The
 // completed historical partitions now come from the validated cache.
 const networkCount=Object.values(inputs).reduce((n,p)=>n+(p.metadata?.networkRequests??0),0);
 if(!quick&&(clock()-started>30000||networkCount>16)){
  console.log('Refreshing current partitions after historical warm-up');
  for(const pair of PAIRS)inputs[pair.symbol]=await client.fetchPairCandles({symbol:pair.apiSymbol,now:clock(),quick});
 }
 let quotes={},quoteError=null;
 try{quotes=(await client.fetchTicker()).quotes;}catch(error){quoteError=error.message;}
 const asOf=clock(),generatedUTC=new Date(asOf).toISOString();
 let request=null;try{request=JSON.parse(await fs.readFile('requests/refresh.json','utf8'));}catch{}
 const report={schemaVersion:3,generatedUTC,requestedCutoffUTC:generatedUTC,source:SOURCE,priceType:'BID',sourceURL:'https://api.coin.z.com/fxdocs/',
  sourceNotice:'GMOコインの公開参照価格です。ZAR/JPYはみんなのFX、USD/JPYはGMOクリック証券の分析対象ですが、実口座の配信・スプレッドではありません。確定足による指標と形成中の足・取得時点Bid/Askを分離しています。',
  boundaries:{m15:'UTC 00/15/30/45 minutes',h1:'UTC hour',h4:'UTC 00/04/08/12/16/20',d1:'UTC 00:00 (aggregated from native 4-hour candles)',w1:'Monday 00:00 UTC (aggregated from UTC daily candles)'},
  session:{provider:'GMO Coin',timezone:'Asia/Tokyo',opens:'Monday 07:00',closesExclusive:'Saturday 06:00',dst:false,specialClosures:'API market status takes precedence; missing holiday candles are not invented'},
  freshnessPolicy:{confirmationGraceSeconds:120,quoteMaxAgeSeconds:120,futureQuoteToleranceSeconds:5,recheckAtReadTime:true,maxReportAgeSecondsWhenOpen:1200},
  snapshotNotStreaming:true,runId:env.GITHUB_RUN_ID??null,runAttempt:env.GITHUB_RUN_ATTEMPT??null,runStartedUTC:env.FX_RUN_STARTED_UTC??new Date(started).toISOString(),sourceCommit:env.GITHUB_SHA??null,
  execution:{mode:env.GITHUB_RUN_ID?'github_actions':'on_demand_local',event:env.GITHUB_EVENT_NAME??null},refreshRequest:request,
  quickCheck:quick,marketDataOnly:true,accountsNotConnected:true,pairs:{}};
 await fs.rm(path.join(reportsDir,'charts'),{recursive:true,force:true});await fs.mkdir(path.join(reportsDir,'charts'),{recursive:true});
 for(const pair of PAIRS){
  const p=buildPairReport(pair,inputs[pair.symbol],quotes[pair.apiSymbol],asOf);
  if(quoteError)p.errors.push('ticker fetch: '+quoteError);
  for(const tf of FRAMES){
   if(p.frames[tf].status!=='ok'||!p._candleSets[tf]?.length)continue;
   const file=`charts/${pair.instrument}_${tf}.svg`;
   try{
    const svg=renderAnnotatedChart({symbol:pair.symbol,timeframe:tf,candles:p._candleSets[tf],summary:p.frames[tf],generatedUTC,source:'GMOコイン公開参考価格',account:pair.account,ticker:p.ticker,forming:p.formingFrames[tf].candles,marketStatus:p.marketStatus});
    await fs.writeFile(path.join(reportsDir,file),svg);p.charts[tf]=file;
   }catch(error){p.errors.push(`chart ${tf}: ${error.message}`);}
  }
  delete p._candleSets;report.pairs[pair.symbol]=p;
 }
 // Finalizer writes the authoritative Markdown/PNG/status after consistency
 // checks. Never leave an old Markdown beside newly generated JSON.
 await fs.writeFile(path.join(reportsDir,'latest.json'),JSON.stringify(report,null,2)+'\n');
 await fs.writeFile(path.join(reportsDir,'latest.md'),`# FXレポート生成中\n\n生成UTC: ${generatedUTC}\n\n画像・整合性の最終検証前です。src/finalize-run.mjsの完了結果を確認してください。\n`);
 const failed=Object.values(report.pairs).some(p=>p.errors.length||Object.values(p.frames).some(f=>!['ok','market_closed'].includes(f.status)));
 console.log(JSON.stringify({generatedUTC,failed,pairs:Object.fromEntries(Object.entries(report.pairs).map(([s,p])=>[s,{quote:p.ticker,frames:Object.fromEntries(Object.entries(p.frames).map(([tf,f])=>[tf,{status:f.status,latestCloseUTC:f.latestCloseUTC}])),errors:p.errors}]))}));
 return {report,failed};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const result=await analyze();if(result.failed)process.exitCode=1;}catch(error){console.error('Analysis failed:',error.stack??error.message);process.exitCode=1;}
}
