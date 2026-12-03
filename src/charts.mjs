// Price annotations come from verified OHLC. Forming bars and quotes are display-only.
import {WINDOWS} from './indicators.mjs';

const tfLabels={m15:'15分足',h1:'1時間足',h4:'4時間足',d1:'日足',w1:'週足'};
const periods={m15:96,h1:100,h4:100,d1:120,w1:80};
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
  const cs=[...candles.slice(-periods[timeframe]),...forming],formingTimes=new Set(forming.map(c=>c.timestamp));
  const W=1280,H=820,L=84,R=360,T=214,B=236,X=W-R,plotW=X-L,plotH=H-T-B;
  const range=[...cs.flatMap(c=>[c.low,c.high]),...(hasLiveQuote?[quote.bid,quote.ask]:[])];
  let lo=Math.min(...range),hi=Math.max(...range);
  const pad=Math.max((hi-lo)*.085,symbol==='ZAR/JPY'?.002:.018);lo-=pad;hi+=pad;
  const y=p=>T+(hi-p)/(hi-lo)*plotH,step=plotW/cs.length,x=i=>L+(i+.5)*step,candleW=Math.max(2,Math.min(8,step*.62));
  const metadata={symbol,timeframe,generatedUTC,latestCloseUTC:summary.latestCloseUTC,source,account,priceType:'BID',width:W,height:H,quoteUTC:quote.timestamp,bid:quote.bid,ask:quote.ask,liveQuoteStatus:quote.status,hasLiveQuote,formingOpenUTC:forming.map(c=>new Date(c.timestamp).toISOString()),formingCount:forming.length};
  const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(symbol+' '+tfLabels[timeframe]+' 注釈付きローソク足チャート')}">`,`<metadata>${esc(JSON.stringify(metadata))}</metadata>`,`<rect width="${W}" height="${H}" fill="#101b2b"/>`,`<rect x="${L}" y="${T}" width="${plotW}" height="${plotH}" fill="#132235" rx="4"/>`];
  out.push(text(L,34,`${symbol}　${tfLabels[timeframe]}　|　${account}（分析対象）`,{fill:'#f2f7ff',size:23,weight:700}));
  out.push(text(L,58,`データ生成 ${jst(generatedUTC)} JST　/　${utc(generatedUTC)} UTC`,{fill:'#a8b8cd'}));
  out.push(text(L,82,`最新確定足終了 ${jst(confirmedMs)} JST　/　${utc(confirmedMs)} UTC`,{fill:'#a8b8cd'}));
  out.push(text(L,110,hasLiveQuote?`配信値 Bid ${fmt(quote.bid,symbol)} / Ask ${fmt(quote.ask,symbol)}　${jst(quote.timestamp)} JST　/　${utc(quote.timestamp)} UTC`:`配信値：未更新/判定不可（${quote.reason}）`,{fill:hasLiveQuote?'#85e5ae':'#ffc391',size:15,weight:700}));
  const indicator=v=>finite(v)?v.toFixed(4):'未取得';
  out.push(text(L,137,`確定足の指標：ダウ（確定スイング）${summary.trend}　RSI14 ${finite(summary.rsi14)?summary.rsi14.toFixed(1):'未取得'}　MACD ${indicator(summary.macd12269?.macd)} / Signal ${indicator(summary.macd12269?.signal)} / Hist ${indicator(summary.macd12269?.histogram)}`,{fill:'#bdc9d7'}));
  const structure=summary.structuralState,confirmedState=structure?.confirmedClose,liveState=structure?.latestBid;
  const concise=label=>label.replace('現在Bid（未確定）','配信Bid（終値未確定）').replace('確定終値で従来トレンドの維持条件が崩れています','確定終値で従来トレンドの維持条件崩れ');
  const confirmedLabel=confirmedState?.price===summary.close&&typeof confirmedState.label==='string'?concise(confirmedState.label):'確定足終値：構造状態未取得';
  const liveMatches=hasLiveQuote&&liveState?.price===quote.bid&&Date.parse(liveState.timestampUTC)===Date.parse(quote.timestamp);
  const liveLabel=!hasLiveQuote?'配信Bidの構造：未更新/判定不可':liveMatches&&typeof liveState.label==='string'?concise(liveState.label):'配信Bidの構造：照合未取得（終値未確定）';
  out.push(text(L,157,confirmedLabel,{fill:confirmedState?.confirmedTrendInvalidated?'#ffc391':'#c4cedb',size:12}));
  out.push(text(L,177,liveLabel,{fill:liveMatches&&liveState.violatesConfirmedTrend?'#ffc391':'#a7bad0',size:12}));
  out.push(text(L,197,forming.length?'白枠・半透明の足は未確定（形成中・確定待ち）です。配信値で足のOHLCを書き換えていません。':'未確定足：未取得。表示は確定足のみです。',{fill:'#a7bad0',size:12}));
  for(let i=0;i<=6;i++){
    const yy=T+i*plotH/6,price=hi-(hi-lo)*i/6;
    out.push(line(L,yy,X,yy,'#2a3c51',.8,'3,6'),text(L-9,yy+4,fmt(price,symbol),{fill:'#99abc0',size:12,anchor:'end'}));
  }
  for(let i=0;i<=5;i++){
    const ci=Math.min(cs.length-1,Math.floor(i*(cs.length-1)/5)),xx=x(ci);
    out.push(line(xx,T,xx,T+plotH,'#23364a',.7,'3,8'),text(xx,609,jst(cs[ci].timestamp,true),{fill:'#99abc0',size:12,anchor:'middle'}));
  }
  cs.forEach((c,i)=>{
    const xx=x(i),color=c.close>=c.open?'#2aceb7':'#ff7d7d',isForming=formingTimes.has(c.timestamp);
    if(isForming)out.push('<g opacity="0.55" data-candle-state="forming">');
    out.push(line(xx,y(c.high),xx,y(c.low),color,1.2));
    out.push(`<rect x="${(xx-candleW/2).toFixed(2)}" y="${Math.min(y(c.open),y(c.close)).toFixed(2)}" width="${candleW.toFixed(2)}" height="${Math.max(1.2,Math.abs(y(c.open)-y(c.close))).toFixed(2)}" fill="${color}"${isForming?' stroke="#ffffff" stroke-width="1.3" stroke-dasharray="3,2"':''} rx=".5"/>`);
    if(isForming)out.push('</g>',line(xx,T,xx,T+plotH,'#ffffff',.7,'2,5'),text(xx,T+15,'未確定',{fill:'#e8edf5',size:11,anchor:'end'}));
  });
  const marks=[];
  for(const [arr,prefix,color] of [[supports,'S','#42bece'],[resistances,'R','#fe9d86']])arr.forEach((p,i)=>{if(p.price>=lo&&p.price<=hi)marks.push({price:p.price,label:prefix+(i+1),color,kind:role(prefix,i,p.price)});});
  marks.push({price:summary.close,label:'C',color:'#f3c66a',kind:'最新確定終値（配信値とは別）'});
  if(hasLiveQuote)marks.push({price:quote.bid,label:'Bid',color:'#85e5ae',kind:'配信時点の価格'},{price:quote.ask,label:'Ask',color:'#c2a5ff',kind:'配信時点の価格'});
  for(const mark of marks)out.push(line(L,y(mark.price),X,y(mark.price),mark.color,mark.label==='C'?1.6:1.2,'5,6'));
  const swingLabelBoxes=[];
  for(const [list,prefix,color] of [[highs,'H','#ffa4a4'],[lows,'L','#74def1']])list.forEach((p,i)=>{
    const idx=cs.findIndex(c=>c.timestamp===p.timestamp);if(idx<0||p.price<lo||p.price>hi)return;
    const xx=x(idx),yy=y(p.price),anchor=xx>X-100?'end':'start';
    const label=prefix+(i+1)+' '+fmt(p.price,symbol),labelWidth=label.length*7.4;
    const tx=anchor==='end'?Math.max(L+labelWidth+6,Math.min(X-6,xx-10)):Math.max(L+6,Math.min(X-labelWidth-6,xx+10));
    const baseY=yy+(prefix==='H'?-12:21),direction=prefix==='H'?-1:1;
    const candidates=[0,1,-1,2,-2,3,-3,4,-4].map(step=>{
      const baseline=Math.max(T+16,Math.min(T+plotH-6,baseY+step*24*direction));
      return {baseline,left:anchor==='end'?tx-labelWidth:tx,right:anchor==='end'?tx:tx+labelWidth,top:baseline-14,bottom:baseline+4};
    });
    const box=candidates.find(a=>!swingLabelBoxes.some(b=>a.left<b.right+5&&a.right+5>b.left&&a.top<b.bottom+3&&a.bottom+3>b.top))??candidates[0];
    swingLabelBoxes.push(box);
    if(Math.abs(box.baseline-baseY)>1)out.push(line(xx,yy,tx,box.baseline+(prefix==='H'?4:-13),color,.8,'2,3'));
    out.push(`<circle cx="${xx.toFixed(2)}" cy="${yy.toFixed(2)}" r="5" fill="${color}" stroke="#0c1725" stroke-width="1.5"/>`,text(tx,box.baseline,label,{fill:color,size:12,weight:600,anchor}));
  });
  marks.sort((a,b)=>y(a.price)-y(b.price));
  const minGap=24,lowY=T+16,maxY=T+plotH-13,slots=marks.map(m=>Math.max(lowY,Math.min(maxY,y(m.price)-2)));
  for(let i=1;i<slots.length;i++)slots[i]=Math.max(slots[i],slots[i-1]+minGap);
  if(slots.length&&slots.at(-1)>maxY){slots[slots.length-1]=maxY;for(let i=slots.length-2;i>=0;i--)slots[i]=Math.min(slots[i],slots[i+1]-minGap);}
  marks.forEach((m,i)=>{const yy=y(m.price),ly=slots[i];out.push(line(X,yy,X+16,ly,m.color,1.2),`<rect x="${X+18}" y="${ly-13}" width="${R-32}" height="20" fill="#23334a" rx="4"/>`,text(X+25,ly+2,`${m.label} ${fmt(m.price,symbol)}　${m.kind}`,{fill:m.color,size:11,weight:600}));});
  const describe=(arr,prefix,n)=>Array.from({length:n},(_,i)=>prefix+(i+1)+' '+(arr[i]?fmt(arr[i].price,symbol):'候補なし')).join(' / ');
  out.push(text(L,640,'● H = 確定スイング高値　● L = 確定スイング安値　C = 確定終値　S/R = 当該時間足の支持候補・抵抗候補',{fill:'#a7bad0',size:12}));
  const observations=symbol==='ZAR/JPY'?'開始・解除①②は当該時間足の構造候補です。実際の開始・解除は短期足の反応を別途確認してください。':'戻り売り/上抜けと押し目/下抜けを区別します。配信値の突破と当該時間足終値の確定は別です。';
  out.push(text(L,664,observations,{fill:'#c4cedb',size:12}));
  out.push(text(L,688,describe(supports,'S',3),{fill:'#74d2dc',size:13}),text(L,712,describe(resistances,'R',3),{fill:'#f5aa97',size:13}));
  out.push(text(L,736,describe(highs,'H',2)+'　｜　'+describe(lows,'L',2),{fill:'#c8d4e2',size:12}));
  out.push(text(L,760,'価格参照：'+source+'（取引口座の配信価格とは異なります）',{fill:'#a7bad0',size:12}));
  out.push(text(L,784,'分析対象口座：'+account+'　｜　UTC区切り / 週足 月曜UTC　｜　配信時点の静止画像です',{fill:'#a7bad0',size:12}));
  const limit=hasLiveQuote?(nextR<0?' / 配信値より上の抵抗候補なし':'')+(nextS.length===0?' / 配信値より下の支持候補なし':''):'';
  out.push(text(L,806,'観察候補：条件未確認なら発注しない'+limit,{fill:'#e7c58a',size:12}));
  out.push('</svg>');return out.join('\n');
}
