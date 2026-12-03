// Publish only the current attempt's report. A failed fetch must never leave an
// older success report or SVG looking current.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {renderChartPng} from './png-charts.mjs';
import {markFreshness} from './freshness.mjs';
import {assessQuote} from './quotes.mjs';

const frames = ['m15','h1','h4','d1','w1'];
const pairs = [
  {symbol:'ZAR/JPY',account:'みんなのFX',instrument:'zarjpy'},
  {symbol:'USD/JPY',account:'GMOクリック証券',instrument:'usdjpy'}
];
const source = 'GMOコイン FX Public API (BID OHLC)';
const frameNames = {m15:'15分足',h1:'1時間足',h4:'4時間足',d1:'日足',w1:'週足'};
const price = (value,symbol) => Number.isFinite(value) ? value.toFixed(symbol==='ZAR/JPY'?4:3) : '未取得';
const escapeCell = value => String(value??'').replaceAll('|','\\|').replaceAll('\n',' ');
const decodeXml = value => value.replace(/&(quot|apos|lt|gt|amp);/g,(_,name)=>({quot:'"',apos:"'",lt:'<',gt:'>',amp:'&'}[name]));

function unavailableReport({now,runStartedUTC,runId,runAttempt,reason}) {
  return {
    generatedUTC:new Date(now).toISOString(),runStartedUTC,runId,runAttempt,
    source,quickCheck:false,marketDataOnly:true,accountsNotConnected:true,
    pairs:Object.fromEntries(pairs.map(pair=>[pair.symbol,{
      account:pair.account,
      frames:Object.fromEntries(frames.map(frame=>[frame,{status:'unavailable',error:reason}])),
      charts:{},errors:[reason]
    }]))
  };
}

function reportProblem(report,{runStartedUTC,runId,runAttempt,now}) {
  const generated=Date.parse(report?.generatedUTC),started=Date.parse(runStartedUTC);
  if(!Number.isFinite(started)) return '今回の実行開始時刻が確認できません。';
  if(!Number.isFinite(generated)||generated<started||generated>now+120000) return '今回の実行で生成されたレポートを確認できません（旧データまたは不正な生成日時）。';
  if(report.quickCheck) return '接続確認用の短期データは本番レポートとして公開できません。';
  if(runId&&String(report.runId)!==String(runId)) return 'レポートの実行IDが今回のGitHub Actions実行と一致しません。';
  if(runAttempt&&String(report.runAttempt)!==String(runAttempt)) return 'レポートの試行番号が今回のGitHub Actions実行と一致しません。';
  if(report.schemaVersion>=3&&report.runStartedUTC!==runStartedUTC)return 'レポートの実行開始日時が今回と一致しません。';
  for(const pair of pairs) {
    const entry=report.pairs?.[pair.symbol];
    if(entry?.account!==pair.account||frames.some(frame=>!entry.frames?.[frame])) return '通貨ペア・口座・時間足の構成が不正です。';
    if(entry.errors!==undefined&&!Array.isArray(entry.errors)) return '取得エラー情報の形式が不正です。';
    if(report.schemaVersion>=3&&(entry.priceType!=='BID'||entry.executionPrices?.broker!==pair.account||entry.ticker?.accountQuotes!==false))return 'Bid基準・分析対象口座・参照配信の区別が不正です。';
  }
  return null;
}

async function chartProblem(file,expected) {
  let svg;
  try { svg=await fs.readFile(file,'utf8'); }
  catch { return '今回のチャートファイルがありません。'; }
  if(!/^\s*<svg\b/.test(svg)||!svg.trimEnd().endsWith('</svg>')) return 'チャートのSVG形式が不正です。';
  const metadata=svg.match(/<metadata(?:\s[^>]*)?>([\s\S]*?)<\/metadata>/);
  if(!metadata) return 'チャートの生成・確定日時を照合できません。';
  try {
    const actual=JSON.parse(decodeXml(metadata[1]));
    if(Object.entries(expected).some(([key,value])=>typeof value==='object'?JSON.stringify(actual[key])!==JSON.stringify(value):actual[key]!==value)) return 'チャートの通貨ペア・時間足・生成日時・確定日時・配信値がJSONと一致しません。';
  } catch { return 'チャートの日時メタデータが不正です。'; }
  return null;
}

function markdown(report,status) {
  const lines=[
    '# FX 5時間足 データ確認',
    '',
    `生成日時（UTC）：${report.generatedUTC} ／ 実行状態：**${status.status}**`,
    `取得元：${report.source}。`,
    report.sourceNotice??'GMOコインの公開市場データであり、みんなのFX・GMOクリック証券の口座価格ではありません。',
    '口座情報は未連携です。売買量・口座残高・建玉・証拠金維持率・強制ロスカット水準は取得していません。',
    report.boundaryNotes??(report.boundaries?`時間足境界：${Object.entries(report.boundaries).map(([frame,boundary])=>`${frameNames[frame]??frame}=${boundary}`).join(' ／ ')}。取引業者のチャートとは一致しない場合があります。`:'各時間足の区切りはJSONのデータ仕様を確認してください。取引業者のチャートとは一致しない場合があります。'),
    report.requestedCutoffUTC?`確定足の判定基準（UTC）：${report.requestedCutoffUTC}`:'',
    report.snapshotNotStreaming?'画像は生成時点のスナップショットです。現在値へ連続追従しません。読取時刻で鮮度を再確認してください。':'',
    status.runUrl?`[GitHub Actions実行記録](${status.runUrl})`:'',
    ''
  ];
  if(status.status!=='success') lines.push('**未更新／判定不可の時間足があります。取得できなかった足・旧チャートを現在の発注根拠として利用しないでください。**','');
  for(const pair of pairs) {
    const entry=report.pairs[pair.symbol];
    lines.push(`## ${pair.symbol}（${pair.account}）`,'');
    if(entry.ticker){
      const q=entry.ticker;
      lines.push(q.quality==='ok'?`参照配信 ${q.timestamp}：**Bid ${price(q.bid,pair.symbol)} / Ask ${price(q.ask,pair.symbol)}**。価格提供元はGMOコインで、${pair.account}の約定価格ではありません。`:`参照レート：未更新／判定不可（${escapeCell(q.reason??q.quality)}）。`,'');
    }
    if(entry.pngCharts.h4) lines.push(`![${pair.symbol} 注釈付き4時間足](./${entry.pngCharts.h4})`,'');
    else if(entry.charts.h4) lines.push(`4時間足PNG：未生成。 [確認済みSVGを開く](./${entry.charts.h4})`,'');
    else lines.push('4時間足チャート：未生成／未更新。旧画像は掲載していません。','');
    const links=frames.filter(frame=>entry.charts[frame]).map(frame=>entry.pngCharts[frame]?`[${frameNames[frame]} PNG](./${entry.pngCharts[frame]}) / [SVG](./${entry.charts[frame]})`:`[${frameNames[frame]} SVG](./${entry.charts[frame]})`);
    if(links.length) lines.push(links.join(' / '),'');
    lines.push('| 足 | 状態・最新確定UTC | 終値 | 確定スイングのダウ | RSI14 | MACD / Signal / Hist |','|---|---|---|---|---|---|');
    for(const frame of frames) {
      const item=entry.frames[frame];
      if(item.status!=='ok') {
        const reason=escapeCell(item.error??item.reason??item.status);
        const last=item.latestCloseUTC?`（最終取得確定UTC：${escapeCell(item.latestCloseUTC)}）`:'';
        lines.push(`| ${frameNames[frame]} | 未更新／判定不可：${reason}${last} | — | — | — | — |`);
        continue;
      }
      const indicator=value=>Number.isFinite(value)?value.toFixed(5):'未取得';
      lines.push(`| ${frameNames[frame]} | ${item.latestCloseUTC} | ${price(item.close,pair.symbol)} | ${escapeCell(item.trend)} | ${Number.isFinite(item.rsi14)?item.rsi14.toFixed(1):'未取得'} | ${indicator(item.macd12269?.macd)} / ${indicator(item.macd12269?.signal)} / ${indicator(item.macd12269?.histogram)} |`);
    }
    lines.push('');
    for(const frame of frames) {
      const item=entry.frames[frame];
      if(item.status!=='ok') continue;
      const levels=key=>(item[key]??[]).map(point=>price(point.price,pair.symbol)).join(' / ')||'候補なし';
      lines.push(`- ${frameNames[frame]}：確定高値 ${levels('importantHighs')}、確定安値 ${levels('importantLows')}、支持候補 ${levels('supports')}、抵抗候補 ${levels('resistances')}。`);
      if(item.structuralState)lines.push(`  ${escapeCell(item.structuralState.confirmedClose?.label)}。${escapeCell(item.structuralState.latestBid?.label??'現在Bidは未更新／判定不可')}。`);
      if(item.chartError) lines.push(`  チャート未生成：${escapeCell(item.chartError)}`);
    }
    if(entry.errors?.length) lines.push('',...entry.errors.map(error=>`- 取得・生成エラー：${escapeCell(error)}`));
    if(entry.executionPrices)lines.push('','分析水準はBid。ロング新規とショート決済はAsk、ショート新規とロング決済はBidです。ショート解除のBid観察水準を、そのままAskの決済注文値として流用しません。',entry.executionPrices.rrStatus,'形成中・確定待ちの足は指標計算に含めていません。');
    lines.push('');
  }
  lines.push('チャートの観察点は条件未確認の候補です。実際の各業者のBid/Ask・スプレッドと新しい確定足を確認してください。','');
  return lines.filter(line=>line!==undefined).join('\n');
}

export async function finalizeRun({reportsDir='reports',runStartedUTC,runId=null,runAttempt=null,runUrl=null,analysisOutcome='unknown',now=Date.now(),quickCheck=false}={}) {
  if(quickCheck) return {status:'quick_check',publishable:false,failed:analysisOutcome!=='success'};
  await fs.mkdir(reportsDir,{recursive:true});
  let report,problem;
  try { report=JSON.parse(await fs.readFile(path.join(reportsDir,'latest.json'),'utf8')); }
  catch { problem='今回の分析結果を読み込めません（分析未実行・JSON未生成・破損）。'; }
  if(!problem) problem=reportProblem(report,{runStartedUTC,runId,runAttempt,now});
  const reasons=[];
  if(problem) {
    reasons.push(problem);
    report=unavailableReport({now,runStartedUTC,runId,runAttempt,reason:problem});
  }
  if(analysisOutcome!=='success') reasons.push(`分析ステップの結果：${analysisOutcome}。実行ログを確認してください。`);
  const keep=new Set();
  let ok=0,closed=0,chartCount=0,pngChartCount=0;
  for(const pair of pairs) {
    const entry=report.pairs[pair.symbol];
    entry.charts??={};entry.errors??=[];
    if(report.schemaVersion>=3){
      const checked=assessQuote(entry.ticker,{now:Date.parse(report.generatedUTC),marketStatus:entry.marketStatus});
      if(entry.ticker?.quality==='ok'&&checked.quality!=='ok'){entry.ticker={...checked};entry.errors.push('配信レートの鮮度・整合性を最終検証で確認できません。');}
      if(!['ok','market_closed'].includes(entry.ticker?.quality)&&!entry.errors.some(e=>/ticker|配信レート/.test(e)))entry.errors.push('配信レートは未更新／判定不可です。');
    }
    // These are regenerated solely from this attempt's verified SVG files.
    entry.pngCharts={};entry.chartArtifacts={};
    for(const frame of frames) {
      let item=entry.frames[frame];
      if(report.schemaVersion>=3&&item.status==='ok'){
        item=markFreshness(item,frame,entry.marketStatus,Date.parse(report.requestedCutoffUTC??report.generatedUTC));entry.frames[frame]=item;
        if(!Number.isFinite(item.rsi14)||item.rsi14<0||item.rsi14>100||!['macd','signal','histogram'].every(k=>Number.isFinite(item.macd12269?.[k]))){item.status='unavailable';item.error='RSI/MACDの値が不正です。';entry.errors.push(`${frame}: ${item.error}`);}
      }
      if(item.status==='market_closed') closed++;
      if(item.status!=='ok') { delete entry.charts[frame];continue; }
      if(!Number.isFinite(item.close)||!Number.isFinite(Date.parse(item.latestCloseUTC))||Date.parse(item.latestCloseUTC)>Date.parse(report.generatedUTC)) {
        item.status='unavailable';item.error='確定終値・確定日時が不正です。';
        entry.errors.push(`${frame}: ${item.error}`);delete entry.charts[frame];continue;
      }
      ok++;
      const relative=`charts/${pair.instrument}_${frame}.svg`;
      const extra=report.schemaVersion>=3?{account:pair.account,priceType:'BID',quoteUTC:entry.ticker?.timestamp??null,bid:entry.ticker?.bid??null,ask:entry.ticker?.ask??null,hasLiveQuote:entry.ticker?.quality==='ok',formingOpenUTC:(entry.formingFrames?.[frame]?.candles??[]).map(c=>new Date(c.timestamp).toISOString())}:{};
      const error=entry.charts[frame]!==relative ? 'チャートの参照先が不正または未生成です。' : await chartProblem(path.join(reportsDir,relative),{
        symbol:pair.symbol,timeframe:frame,generatedUTC:report.generatedUTC,latestCloseUTC:item.latestCloseUTC,...extra
      });
      if(error) {
        item.chartError=error;delete entry.charts[frame];
        entry.errors.push(`${frame}: ${error}`);
      } else {
        keep.add(path.basename(relative));chartCount++;delete item.chartError;
        const pngRelative=relative.replace(/\.svg$/,'.png');
        try {
          const artifact=await renderChartPng(path.join(reportsDir,relative),path.join(reportsDir,pngRelative),{
            symbol:pair.symbol,timeframe:frame,generatedUTC:report.generatedUTC,latestCloseUTC:item.latestCloseUTC,
            svg:relative,png:pngRelative,...(report.schemaVersion>=3?{quoteUTC:entry.ticker?.timestamp??null}: {})
          });
          entry.pngCharts[frame]=pngRelative;entry.chartArtifacts[frame]=artifact;
          keep.add(path.basename(pngRelative));pngChartCount++;
        } catch(error) {
          item.chartError='PNG生成失敗：'+error.message;
          entry.errors.push(`${frame}: ${item.chartError}`);
        }
      }
    }
    // Unknown references are not permitted, even if no renderer used them.
    entry.charts=Object.fromEntries(frames.filter(frame=>entry.charts[frame]).map(frame=>[frame,entry.charts[frame]]));
  }
  const chartDir=path.join(reportsDir,'charts');
  await fs.mkdir(chartDir,{recursive:true});
  for(const file of await fs.readdir(chartDir)) if(!keep.has(file)) await fs.rm(path.join(chartDir,file),{recursive:true,force:true});
  const complete=ok+closed===pairs.length*frames.length&&chartCount===ok&&pngChartCount===ok;
  const hasErrors=Object.values(report.pairs).some(entry=>entry.errors.length>0);
  const healthy=complete&&!hasErrors&&analysisOutcome==='success'&&!problem;
  const status={
    generatedUTC:new Date(now).toISOString(),runStartedUTC,runId,runAttempt,runUrl,
    status:healthy?(closed?'market_closed':'success'):(ok?'partial':'failed'),
    analysisOutcome,reportGeneratedUTC:report.generatedUTC,sourceCommit:report.sourceCommit??null,refreshRequest:report.refreshRequest??null,availableFrames:ok,closedFrames:closed,chartCount,pngChartCount,
    errors:[...reasons,...pairs.flatMap(pair=>report.pairs[pair.symbol].errors.map(error=>`${pair.symbol}: ${error}`))]
  };
  report.runStatus=status.status;report.runUrl=runUrl;
  // Write temp siblings then rename, so an interrupted finalizer cannot advertise
  // a publishable run until all three files have been written successfully.
  const outputs={'latest.json':JSON.stringify(report,null,2)+'\n','latest.md':markdown(report,status),'status.json':JSON.stringify(status,null,2)+'\n'};
  for(const [file,content] of Object.entries(outputs)) {
    await fs.writeFile(path.join(reportsDir,file+'.tmp'),content,'utf8');
    await fs.rename(path.join(reportsDir,file+'.tmp'),path.join(reportsDir,file));
  }
  return {...status,publishable:true,failed:!healthy};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const env=process.env;
  try {
    const result=await finalizeRun({
      reportsDir:env.FX_REPORTS_DIR??'reports',runStartedUTC:env.FX_RUN_STARTED_UTC,
      runId:env.GITHUB_RUN_ID??null,runAttempt:env.GITHUB_RUN_ATTEMPT??null,
      runUrl:env.GITHUB_RUN_ID&&env.GITHUB_REPOSITORY?`${env.GITHUB_SERVER_URL??'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`:null,
      analysisOutcome:env.FX_ANALYSIS_OUTCOME??'unknown',quickCheck:env.FX_QUICK_CHECK==='1'
    });
    if(env.GITHUB_OUTPUT) await fs.appendFile(env.GITHUB_OUTPUT,`publishable=${result.publishable}\nstatus=${result.status}\n`);
    console.log(JSON.stringify(result,null,2));
    if(result.failed) process.exitCode=1;
  } catch(error) {
    console.error('Report finalization failed:',error.message);
    process.exitCode=1;
  }
}
