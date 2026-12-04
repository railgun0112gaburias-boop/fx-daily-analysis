// Price annotations come from verified OHLC. Forming bars and quotes are display-only.
import {WINDOWS} from './indicators.mjs';

const tfLabels={m15:'15分足',h1:'1時間足',h4:'4時間足',d1:'日足',w1:'週足'};
const periods={m15:80,h1:72,h4:64,d1:80,w1:64};
const accounts={'ZAR/JPY':'みんなのFX','USD/JPY':'GMOクリック証券'};
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmt=(value,symbol)=>Number(value).toFixed(symbol==='ZAR/JPY'?4:3);
const jst=(value,short=false)=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',...(short?{}:{year:'numeric'}),month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',...(short?{}:{second:'2-digit'}),hour12:false}).format(new Date(value));
const utc=value=>new Date(value).toISOString().replace('T',' ').replace(/\.000Z$/,'').replace(/Z$/,'');
const line=(x1,y1,x2,y2,color,width=1,dash='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"${dash?` stroke-dasharray="${dash}"`:''}/>`;
const text=(x,y,value,{fill='#c8d4e2',size=13,weight=400,anchor='start'}={})=>`<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" font-family="Noto Sans CJK JP, Noto Sans JP, sans-serif">${esc(value)}</text>`;
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const numeric=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value));

function quoteState(ticker,marketStatus,generatedMs){
  if(!ticker)return {status:'unavailable',reason:'配信値未取得',timestamp:null,bid:null,ask:null};
  const bid=Number(ticker.bid),ask=Number(ticker.ask),quoteMs=Date.parse(ticker.timestamp);
  const state=String(marketStatus??ticker.marketStatus??ticker.status??'UNKNOWN').toUpperCase();
  const quote={timestamp:typeof ticker.timestamp==='string'?ticker.timestamp:null,bid:Number.isFinite(bid)?bid:null,ask:Number.isFinite(ask)?ask:null};
  if(Object.hasOwn(ticker,'quality')&&ticker.quality!=='ok'){
    const status=['stale','market_closed'].includes(ticker.quality)?ticker.quality:'unavailable';
    return {...quote,status,reason:status==='stale'?'配信値が未更新':status==='market_closed'?'取得元休場':'配信値の検証で利用不可'};
  }
  if(['CLOSE','CLOSED','PREOPEN'].includes(state))return {...quote,status:'market_closed',reason:'取得元休場'};
  if(state!=='OPEN')return {...quote,status:'unavailable',reason:state==='MAINTENANCE'?'取得元メンテナンス':'取得元状態未確認'};
  if(typeof ticker.timestamp!=='string'||!Number.isFinite(quoteMs)||!numeric(ticker.bid)||!numeric(ticker.ask)||bid<=0||ask<bid)return {...quote,status:'unavailable',reason:'価格・配信時刻が不正'};
  if(quoteMs>generatedMs+5000)return {...quote,status:'unavailable',reason:'配信時刻が生成時刻より未来'};
  if(generatedMs-quoteMs>120000)return {...quote,status:'stale',reason:'配信値が120秒を超えて未更新'};
  return {...quote,status:'ok',reason:null};
}
function validateCandles(rows){
  for(let i=0;i<rows.length;i++){
    const c=rows[i];
    if(!c||!['timestamp','open','high','low','close'].every(k=>finite(c[k]))||Math.min(c.open,c.high,c.low,c.close)<=0||c.high<Math.max(c.open,c.low,c.close)||c.low>Math.min(c.open,c.high,c.close))throw Error('Invalid chart OHLC');
    if(i&&rows[i-1].timestamp>=c.timestamp)throw Error('Chart candles must have unique increasing timestamps');
  }
}
function points(input){
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.some(p=>!p||!finite(p.price)||p.price<=0))throw Error('Invalid support/resistance or swing point');
  return input.slice(0,3);
}

export function renderAnnotatedChart({symbol,timeframe,candles,summary,generatedUTC,source='市場参照Bid OHLC',account='',ticker=null,forming=[],marketStatus=null}){
  if(!Object.hasOwn(tfLabels,timeframe))throw Error('Unsupported chart timeframe '+timeframe);
  if(!Array.isArray(candles)||candles.length<4)throw Error('Not enough confirmed candles to chart');
  if(!summary||summary.status!=='ok')throw Error('No verified technical summary');
  if(accounts[symbol]&&account&&account!==accounts[symbol])throw Error('Currency pair and target brokerage do not match');
  account=account||accounts[symbol]||'';
  const generatedMs=Date.parse(generatedUTC),confirmedMs=Date.parse(summary.latestCloseUTC),last=candles.at(-1);
  if(!Number.isFinite(generatedMs)||!Number.isFinite(confirmedMs)||confirmedMs>generatedMs||!finite(summary.close))throw Error('Invalid chart generation or confirmed-candle timestamp');
  validateCandles(candles);
  if(last.timestamp+WINDOWS[timeframe]!==confirmedMs||last.close!==summary.close)throw Error('Confirmed chart close does not match its summary');
  if(!Array.isArray(forming))throw Error('Forming candles must be an array');
  validateCandles(forming);
  if(forming.some(c=>c.timestamp<confirmedMs||c.timestamp>generatedMs||c.timestamp+WINDOWS[timeframe]+120000<=generatedMs))throw Error('Forming candle overlaps confirmed history or is not current');
  const quote=quoteState(ticker,marketStatus,generatedMs),hasLiveQuote=quote.status==='ok';
  const supports=points(summary.supports),resistances=points(summary.resistances);
  const highs=points(summary.importantHighs).slice(0,2),lows=points(summary.importantLows).slice(0,2);
  const anchor=hasLiveQuote?quote.bid:summary.close;
  const nextR=resistances.map((p,i)=>({p,i})).filter(v=>v.p.price>anchor).sort((a,b)=>a.p.price-b.p.price)[0]?.i??-1;
  const nextS=supports.map((p,i)=>({p,i})).filter(v=>v.p.price<anchor).sort((a,b)=>b.p.price-a.p.price).map(v=>v.i);
  const role=(prefix,i,price)=>{
    if(hasLiveQuote&&prefix==='R'&&quote.bid>price)return '旧抵抗・Bid上抜け中';
    if(hasLiveQuote&&prefix==='S'&&quote.bid<price)return '旧支持・Bid下抜け中';
    if(hasLiveQuote&&quote.bid===price)return prefix==='R'?'抵抗到達・反応未確認':'支持到達・反応未確認';
    if(!hasLiveQuote)return prefix==='R'?'構造抵抗候補':'構造支持候補';
    if(symbol==='ZAR/JPY'){
      if(prefix==='R'&&i===nextR)return '次のショート開始観察';
      if(prefix==='S'&&i===nextS[0])return 'ショート解除①観察（当足支持）';
      if(prefix==='S'&&i===nextS[1])return 'ショート解除②観察（当足支持）';
    }
    if(symbol==='USD/JPY'){
      if(prefix==='R'&&i===nextR)return '戻り売り/上抜け観察';
      if(prefix==='S'&&i===nextS[0])return '押し目/下抜け観察';
    }
    return prefix==='S'?'支持候補':'抵抗候補';
  };
  const visible=candles.slice(-periods[timeframe]),cs=[...visible,...forming],formingTimes=new Set(forming.map(c=>c.timestamp));
  const W=1440,H=1080,L=76,X=924,T=252,plotH=438,plotW=X-L,panelX=1008,panelW=396;
  const selected=[];
  if(nextR>=0)selected.push({p:resistances[nextR],label:'R'+(nextR+1),color:'#ffb28f'});
  for(const i of nextS.slice(0,2))selected.push({p:supports[i],label:'S'+(i+1),color:'#69d4e6'});
  if(hasLiveQuote)for(const [arr,prefix,color] of [[resistances,'R','#ffb28f'],[supports,'S','#69d4e6']])arr.forEach((p,i)=>{
    if(p.price===quote.bid&&!selected.some(v=>v.label===prefix+(i+1)))selected.push({p,label:prefix+(i+1),color});
  });
  const range=[...cs.flatMap(c=>[c.low,c.high]),summary.close,...(hasLiveQuote?[quote.bid]:[])];
  let lo=Math.min(...range),hi=Math.max(...range);
  const pad=Math.max((hi-lo)*.10,symbol==='ZAR/JPY'?.002:.018);lo-=pad;hi+=pad;
  const y=p=>T+(hi-p)/(hi-lo)*plotH,step=plotW/cs.length,x=i=>L+(i+.5)*step,candleW=Math.max(3,Math.min(11,step*.64));
  const metadata={symbol,timeframe,generatedUTC,latestCloseUTC:summary.latestCloseUTC,source,account,priceType:'BID',width:W,height:H,quoteUTC:quote.timestamp,bid:quote.bid,ask:quote.ask,liveQuoteStatus:quote.status,hasLiveQuote,formingOpenUTC:forming.map(c=>new Date(c.timestamp).toISOString()),formingCount:forming.length,layoutVersion:'clarity-v1',visibleConfirmedCount:visible.length};
  const rect=(xx,yy,width,height,fill,stroke='none',radius=12)=>`<rect x="${xx}" y="${yy}" width="${width}" height="${height}" fill="${fill}" stroke="${stroke}" rx="${radius}"/>`;
  const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(symbol+' '+tfLabels[timeframe]+' 注釈付きローソク足チャート')}">`,`<metadata>${esc(JSON.stringify(metadata))}</metadata>`,rect(0,0,W,H,'#0d1726','none',0)];
  out.push(text(36,39,`${symbol}　${tfLabels[timeframe]}`,{fill:'#f3f7ff',size:29,weight:700}),text(W-36,37,`分析対象：${account}`,{fill:'#d4dfed',size:19,weight:600,anchor:'end'}));
  out.push(text(36,62,'① いまの価格　→　② 直近の値動き　→　③ 条件を確認',{fill:'#98adc5',size:14}));
  const metric=(xx,width,label,value,color,caption)=>{
    out.push(rect(xx,77,width,109,'#17283b'),text(xx+18,101,label,{fill:'#b7c8da',size:15,weight:600}),text(xx+18,143,value,{fill:color,size:36,weight:700}),text(xx+18,170,caption,{fill:'#a8bdd3',size:13}));
  };
  metric(36,436,'現在 Bid｜GMOコイン参考・分析用',hasLiveQuote?fmt(quote.bid,symbol):'未更新/判定不可',hasLiveQuote?'#82e4b0':'#f4bb91',hasLiveQuote?`配信 ${jst(quote.timestamp)} JST`:'配信値の検証を通過していません');
  metric(490,436,'現在 Ask｜GMOコイン参考・買い/解除用',hasLiveQuote?fmt(quote.ask,symbol):'未更新/判定不可',hasLiveQuote?'#c6b5ff':'#f4bb91','実際の発注価格は取引口座で確認');
  metric(944,460,'C｜最新確定終値（配信値とは別）',fmt(summary.close,symbol),'#f5cc75',`足の終了 ${jst(confirmedMs)} JST`);
  const touches=[],brokenR=[],brokenS=[];
  if(hasLiveQuote){
    resistances.forEach((p,i)=>{if(quote.bid===p.price)touches.push('R'+(i+1));else if(quote.bid>p.price)brokenR.push('R'+(i+1));});
    supports.forEach((p,i)=>{if(quote.bid===p.price)touches.push('S'+(i+1));else if(quote.bid<p.price)brokenS.push('S'+(i+1));});
  }
  const position=[];
  if(touches.length)position.push(touches.join('/')+'到達・反応未確認');
  if(brokenR.length)position.push(brokenR.join('/')+' 旧抵抗・上抜け中（支持転換は未確認）');
  if(brokenS.length)position.push(brokenS.join('/')+' 旧支持・下抜け中（抵抗転換は未確認）');
  out.push(text(36,212,hasLiveQuote?'現在位置：'+(position.join('　｜　')||'支持・抵抗の間。到達後の反応を観察します。'):`配信値：未更新/判定不可（${quote.reason}）`,{fill:touches.length||brokenR.length||brokenS.length?'#ffd39d':'#b8ccdf',size:16,weight:600}));
  out.push(text(L,237,`② 値動き｜直近${visible.length}本の確定足${forming.length?'＋未確定足':'のみ'}`,{fill:'#e1eaf5',size:16,weight:700}),text(panelX,237,'③ 条件の観察｜まだ発注条件は未確認',{fill:'#e1eaf5',size:16,weight:700}));
  out.push(rect(L,T,plotW,plotH,'#142438','#263b53',8));
  for(let i=0;i<=5;i++){
    const yy=T+i*plotH/5,price=hi-(hi-lo)*i/5;
    out.push(line(L,yy,X,yy,'#30445b',.8,'3,7'),text(L-10,yy+5,fmt(price,symbol),{fill:'#a4b7cb',size:13,anchor:'end'}));
  }
  for(let i=0;i<=4;i++){
    const ci=Math.min(cs.length-1,Math.floor(i*(cs.length-1)/4)),xx=x(ci);
    out.push(line(xx,T,xx,T+plotH,'#263b53',.7,'3,9'),text(xx,714,jst(cs[ci].timestamp,true),{fill:'#9eb4ca',size:13,anchor:'middle'}));
  }
  selected.forEach((m,i)=>{
    if(m.p.price<lo||m.p.price>hi)return;
    const yy=y(m.p.price),tx=L+10+(i%4)*48;
    out.push(line(L,yy,X,yy,m.color,1.1,'4,8'),rect(tx-3,yy-12,35,23,'#15263a','none',4),text(tx+3,yy+5,m.label,{fill:m.color,size:15,weight:700}));
  });
  cs.forEach((c,i)=>{
    const xx=x(i),color=c.close>=c.open?'#32d3bb':'#ff8387',isForming=formingTimes.has(c.timestamp);
    if(isForming)out.push('<g opacity="0.55" data-candle-state="forming">');
    out.push(line(xx,y(c.high),xx,y(c.low),color,1.5));
    out.push(`<rect x="${(xx-candleW/2).toFixed(2)}" y="${Math.min(y(c.open),y(c.close)).toFixed(2)}" width="${candleW.toFixed(2)}" height="${Math.max(1.7,Math.abs(y(c.open)-y(c.close))).toFixed(2)}" fill="${color}"${isForming?' stroke="#ffffff" stroke-width="1.5" stroke-dasharray="3,2"':''} rx="1"/>`);
    if(isForming)out.push('</g>',line(xx,T,xx,T+plotH,'#ffffff',.7,'2,6'),text(xx-2,T+18,'未確定',{fill:'#e8edf5',size:12,anchor:'end'}));
  });
  out.push(line(L,y(summary.close),X,y(summary.close),'#f5cc75',1.4,'3,7'),rect(X+7,y(summary.close)-12,28,23,'#3c3526','none',4),text(X+21,y(summary.close)+5,'C',{fill:'#f5cc75',size:15,weight:700,anchor:'middle'}));
  if(hasLiveQuote)out.push(line(L,y(quote.bid),X,y(quote.bid),'#82e4b0',1.8,'7,5'),rect(X+40,y(quote.bid)-12,39,23,'#1b3d35','none',4),text(X+59,y(quote.bid)+5,'Bid',{fill:'#82e4b0',size:14,weight:700,anchor:'middle'}));
  const swingLabelBoxes=[];
  for(const [list,prefix,color] of [[highs,'H','#ffb0b0'],[lows,'L','#75ddec']])list.forEach((p,i)=>{
    const idx=cs.findIndex(c=>c.timestamp===p.timestamp);if(idx<0||p.price<lo||p.price>hi)return;
    const xx=x(idx),yy=y(p.price),anchor=xx>X-120?'end':'start';
    const label=prefix+(i+1)+' '+fmt(p.price,symbol),labelWidth=label.length*8;
    const tx=anchor==='end'?Math.max(L+labelWidth+6,Math.min(X-6,xx-11)):Math.max(L+6,Math.min(X-labelWidth-6,xx+11));
    const baseY=yy+(prefix==='H'?-14:23),direction=prefix==='H'?-1:1;
    const candidates=[0,1,-1,2,-2,3,-3,4,-4].map(shift=>{
      const baseline=Math.max(T+18,Math.min(T+plotH-6,baseY+shift*26*direction));
      return {baseline,left:anchor==='end'?tx-labelWidth:tx,right:anchor==='end'?tx:tx+labelWidth,top:baseline-15,bottom:baseline+4};
    });
    const box=candidates.find(a=>!swingLabelBoxes.some(b=>a.left<b.right+5&&a.right+5>b.left&&a.top<b.bottom+3&&a.bottom+3>b.top))??candidates[0];
    swingLabelBoxes.push(box);
    if(Math.abs(box.baseline-baseY)>1)out.push(line(xx,yy,tx,box.baseline+(prefix==='H'?4:-14),color,.8,'2,3'));
    out.push(`<circle cx="${xx.toFixed(2)}" cy="${yy.toFixed(2)}" r="5" fill="${color}" stroke="#0c1725" stroke-width="1.5"/>`,rect(box.left-3,box.top-1,labelWidth+6,21,'#142438','none',3),text(tx,box.baseline,label,{fill:color,size:13,weight:700,anchor}));
  });
  const card=(yy,height,title,level,color,rows)=>{
    out.push(`<g data-scenario-conditional="true">`,rect(panelX,yy,panelW,height,'#18293d',color),text(panelX+18,yy+27,title,{fill:color,size:18,weight:700}));
    out.push(text(panelX+18,yy+59,!hasLiveQuote?'未更新/判定不可':level?`${level.label}  ${fmt(level.p.price,symbol)}`:'該当する候補なし',{fill:'#f0f5fc',size:27,weight:700}));
    if(hasLiveQuote&&level&&(level.p.price<lo||level.p.price>hi))out.push(text(panelX+panelW-18,yy+59,'主図の範囲外',{fill:'#9fb5cb',size:12,anchor:'end'}));
    if(!hasLiveQuote||!level)out.push(text(panelX+18,yy+92,!hasLiveQuote?'最新配信値を確認してから再判定':'価格根拠がある次の候補を待ちます',{fill:'#aabdd2',size:14}));
    else rows.forEach((row,i)=>{
      const rowY=yy+86+i*22;
      if(row.arrow){out.push(line(panelX+20,rowY-5,panelX+34,rowY-5,color,1.2,'2,3'),`<path d="M ${panelX+30} ${rowY-9} L ${panelX+35} ${rowY-5} L ${panelX+30} ${rowY-1}" fill="none" stroke="${color}" stroke-width="1.2"/>`);}
      out.push(text(panelX+(row.arrow?43:18),rowY,row.text,{fill:row.emphasis?color:'#c1d0e1',size:row.small?13:15,weight:row.emphasis?700:400}));
    });
    out.push('</g>');
  };
  const r=nextR>=0?{p:resistances[nextR],label:'R'+(nextR+1)}:null;
  const support=n=>nextS[n]===undefined?null:{p:supports[nextS[n]],label:'S'+(nextS[n]+1)};
  if(symbol==='ZAR/JPY'){
    card(252,142,'上へ：ショート開始観察',r,'#ffb28f',[
      {text:'短期足で反落を確認した場合'},{text:'ショート開始を検討',arrow:true,emphasis:true},{text:'上抜け定着なら見送り',small:true}]);
    card(406,142,'下へ：ショート解除①観察',support(0),'#69d4e6',[
      {text:'下げ止まり・反発を確認した場合'},{text:'ショート解除①を検討',arrow:true,emphasis:true},{text:'下抜け継続なら次の支持も確認',small:true}]);
    card(560,142,'さらに下へ：ショート解除②観察',support(1),'#69d4e6',[
      {text:'下げ止まり・反発を確認した場合'},{text:'ショート解除②を検討',arrow:true,emphasis:true},{text:'当該時間足の支持候補です',small:true}]);
  }else{
    card(252,216,'上側：戻り売り / 上抜け観察',r,'#ffb28f',[
      {text:'反落を確認した場合'},{text:'戻り売りを観察',arrow:true,emphasis:true},{text:''},{text:'上抜け＋再支持を確認した場合'},{text:'買いを観察',arrow:true,emphasis:true},{text:'反応・定着の確認が必要です',small:true}]);
    card(484,218,'下側：押し目 / 下抜け観察',support(0),'#69d4e6',[
      {text:'反発を確認した場合'},{text:'押し目買いを観察',arrow:true,emphasis:true},{text:''},{text:'下抜け＋戻り失敗を確認した場合'},{text:'売りを観察',arrow:true,emphasis:true},{text:'反応・定着の確認が必要です',small:true}]);
  }
  out.push(text(L,739,'● H/L＝確定スイング高安値　白枠＝未確定（形成中・確定待ち）　指標は全取得確定足で算出',{fill:'#a7bdd2',size:13}),text(panelX,735,'観察候補：条件未確認なら発注しない',{fill:'#f5cc75',size:15,weight:700}));
  const indicator=v=>finite(v)?v.toFixed(4):'未取得';
  out.push(rect(36,759,1368,42,'#18293d'),text(52,786,`確定足の指標｜ダウ（確定スイング）${summary.trend}　RSI14 ${finite(summary.rsi14)?summary.rsi14.toFixed(1):'未取得'}　MACD ${indicator(summary.macd12269?.macd)} / Signal ${indicator(summary.macd12269?.signal)} / Hist ${indicator(summary.macd12269?.histogram)}`,{fill:'#cad8e7',size:15}));
  const structure=summary.structuralState,confirmedState=structure?.confirmedClose,liveState=structure?.latestBid;
  const concise=label=>label.replace('現在Bid（未確定）','配信Bid（終値未確定）').replace('確定終値で従来トレンドの維持条件が崩れています','確定終値で従来トレンドの維持条件崩れ');
  const confirmedLabel=confirmedState?.price===summary.close&&typeof confirmedState.label==='string'?concise(confirmedState.label):'確定足終値：構造状態未取得';
  const liveMatches=hasLiveQuote&&liveState?.price===quote.bid&&Date.parse(liveState.timestampUTC)===Date.parse(quote.timestamp);
  const liveLabel=!hasLiveQuote?'配信Bidの構造：未更新/判定不可':liveMatches&&typeof liveState.label==='string'?concise(liveState.label):'配信Bidの構造：照合未取得（終値未確定）';
  out.push(text(36,824,confirmedLabel,{fill:confirmedState?.confirmedTrendInvalidated?'#ffc391':'#c5d4e4',size:14}),text(36,847,liveLabel,{fill:liveMatches&&liveState.violatesConfirmedTrend?'#ffc391':'#aabed3',size:14}));
  const inventory=(xx,title,color)=>out.push(rect(xx,861,444,132,'#142438'),text(xx+16,885,title,{fill:color,size:16,weight:700}));
  inventory(36,'支持候補 S1–S3','#69d4e6');inventory(498,'抵抗候補 R1–R3','#ffb28f');inventory(960,'確定スイング H/L｜時刻はJST','#ccd8e7');
  for(const [arr,prefix,xx,color] of [[supports,'S',36,'#69d4e6'],[resistances,'R',498,'#ffb28f']])for(let i=0;i<3;i++){
    const p=arr[i],label=prefix+(i+1)+' '+(p?fmt(p.price,symbol):'候補なし');
    out.push(text(xx+16,910+i*25,label,{fill:color,size:16,weight:600}));
    if(p)out.push(text(xx+146,910+i*25,role(prefix,i,p.price),{fill:'#aebfd2',size:12}));
  }
  out.push(text(52,982,'S/Rは当該時間足の構造候補です',{fill:'#91aac3',size:12}),text(514,982,'突破だけで支持・抵抗の転換は確定しません',{fill:'#91aac3',size:12}));
  const swingRows=[...highs.map((p,i)=>({p,label:'H'+(i+1)})),...lows.map((p,i)=>({p,label:'L'+(i+1)}))];
  while(swingRows.length<4)swingRows.push(null);
  swingRows.slice(0,4).forEach((v,i)=>{
    const date=v&&finite(v.p.timestamp)?jst(v.p.timestamp,true):'時刻未取得';
    const outside=v&&!visible.some(c=>c.timestamp===v.p.timestamp)?' 表示期間外':'';
    out.push(text(976,908+i*22,v?`${v.label} ${fmt(v.p.price,symbol)}　${date}${outside}`:'— 候補なし',{fill:v?.label.startsWith('H')?'#ffb0b0':'#75ddec',size:13}));
  });
  out.push(text(36,1015,`生成 ${jst(generatedUTC)} JST / ${utc(generatedUTC)} UTC`,{fill:'#93adc6',size:12}),text(1404,1015,'UTC区切り｜週足は月曜UTC｜配信時点の静止画像',{fill:'#93adc6',size:12,anchor:'end'}));
  const quoteClock=quote.timestamp&&Number.isFinite(Date.parse(quote.timestamp))?utc(quote.timestamp):'未取得';
  out.push(text(36,1035,`足の確定 ${utc(confirmedMs)} UTC　｜　配信 ${quoteClock} UTC`,{fill:'#93adc6',size:12}));
  out.push(text(36,1055,`価格参照：${source}｜取引口座の配信価格とは異なります`,{fill:'#93adc6',size:12}));
  out.push(text(36,1076,'買い・ショート解除はAsk、売り・ロング決済はBidを各口座で確認してください。',{fill:'#c1d0e1',size:13}));
  out.push('</svg>');return out.join('\n');
}
