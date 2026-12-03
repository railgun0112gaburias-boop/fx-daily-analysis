// Calculate indicators from verified OHLC only; do not synthesize price data.
export const WINDOWS={m15:900000,h1:3600000,h4:14400000,d1:86400000,w1:604800000};
function finiteSeries(a){
  if(!Array.isArray(a)||!a.every(v=>typeof v==='number'&&Number.isFinite(v)))throw Error('Indicator input must be finite numbers');
}
function period(n){if(!Number.isInteger(n)||n<1)throw Error('Indicator period must be a positive integer');}
function numeric(v){return (typeof v==='number'||(typeof v==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim())))&&Number.isFinite(Number(v));}
export function normalizeCandles(rows){
  if(!Array.isArray(rows))throw Error('Expected array of OHLC candles');
  const out=rows.map(r=>{
    const v=Array.isArray(r)?{timestamp:r[0],open:r[1],high:r[2],low:r[3],close:r[4]}:r;
    if(!v||!['timestamp','open','high','low','close'].every(k=>numeric(v[k])))throw Error('Non-numeric OHLC');
    const c={timestamp:+v.timestamp,open:+v.open,high:+v.high,low:+v.low,close:+v.close};
    if(!Object.values(c).every(Number.isFinite))throw Error('Non-numeric OHLC');
    if(!Number.isSafeInteger(c.timestamp)||c.timestamp<0)throw Error('Invalid candle timestamp');
    if(!['open','high','low','close'].every(k=>c[k]>0))throw Error('OHLC prices must be positive');
    if(c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high))throw Error('Invalid high/low');
    return c;
  }).sort((a,b)=>a.timestamp-b.timestamp);
  const seen=new Set();return out.filter(c=>{if(seen.has(c.timestamp))return false;seen.add(c.timestamp);return true});
}
export function closedOnly(rows,tf,now=Date.now(),graceMs=120000){
  if(!WINDOWS[tf])throw Error('Unknown timeframe: '+tf);
  return rows.filter(c=>c.timestamp+WINDOWS[tf]+graceMs<=now);
}
export function ema(a,n){
  finiteSeries(a);period(n);
  const out=Array(a.length).fill(null);if(a.length<n)return out;
  let p=a.slice(0,n).reduce((x,y)=>x+y,0)/n;out[n-1]=p;const alpha=2/(n+1);
  for(let i=n;i<a.length;i++){p=alpha*a[i]+(1-alpha)*p;out[i]=p;}
  return out;
}
export function rsi(a,n=14){
  finiteSeries(a);period(n);
  if(a.length<=n)return null;let up=0,dn=0;
  for(let i=1;i<=n;i++){const d=a[i]-a[i-1];up+=Math.max(d,0);dn+=Math.max(-d,0);}
  let u=up/n,v=dn/n;
  for(let i=n+1;i<a.length;i++){const d=a[i]-a[i-1];u=(u*(n-1)+Math.max(d,0))/n;v=(v*(n-1)+Math.max(-d,0))/n;}
  return v===0?(u===0?50:100):100-100/(1+u/v);
}
export function macd(a,fast=12,slow=26,signal=9){
  finiteSeries(a);[fast,slow,signal].forEach(period);
  if(fast>=slow)throw Error('MACD fast period must be smaller than slow period');
  const f=ema(a,fast),s=ema(a,slow),diff=[];
  for(let i=0;i<a.length;i++)if(f[i]!==null&&s[i]!==null)diff.push(f[i]-s[i]);
  if(diff.length<signal)return null;
  const last=diff.at(-1),sig=ema(diff,signal).at(-1);
  return {macd:last,signal:sig,histogram:last-sig};
}
export function swings(cs,left=2,right=2){
  const highs=[],lows=[];
  for(let i=left;i<cs.length-right;i++){
    let h=true,l=true;
    for(let j=i-left;j<=i+right;j++)if(j!==i){if(cs[j].high>=cs[i].high)h=false;if(cs[j].low<=cs[i].low)l=false;}
    if(h)highs.push({timestamp:cs[i].timestamp,price:cs[i].high});
    if(l)lows.push({timestamp:cs[i].timestamp,price:cs[i].low});
  }
  return {highs,lows};
}
export function dow(cs){
  const {highs,lows}=swings(cs);const h=highs.slice(-2),l=lows.slice(-2);
  if(h.length<2||l.length<2)return {trend:'判定保留（確定高安値不足）',highs:h,lows:l};
  const ups=h[1].price>h[0].price&&l[1].price>l[0].price;
  const downs=h[1].price<h[0].price&&l[1].price<l[0].price;
  return {trend:ups?'上昇':downs?'下落':'混在・転換・レンジ',highs:h,lows:l};
}
export function levels(cs){
  const price=cs.at(-1)?.close;if(price===undefined)return {supports:[],resistances:[]};
  const s=swings(cs);
  // Keep the existing 14-swing lookback. Equal prices are one candidate;
  // retain their most recent confirmation rather than inventing extra levels.
  const unique=points=>[...new Map(points.map(p=>[p.price,p])).values()];
  return {supports:unique(s.lows.filter(p=>p.price<price).slice(-14)).sort((a,b)=>b.price-a.price).slice(0,3),
    resistances:unique(s.highs.filter(p=>p.price>price).slice(-14)).sort((a,b)=>a.price-b.price).slice(0,3)};
}
// The input must contain confirmed candles only. Live quotes are compared
// separately and never become candles or right-hand swing confirmations.
export function structuralState(cs,{latestBid=null,quoteTimestampUTC=null,confirmedCloseUTC=null}={}){
  const d=dow(cs),last=cs.at(-1),high=d.highs.at(-1)??null,low=d.lows.at(-1)??null,l=levels(cs);
  if(latestBid!==null&&(typeof latestBid!=='number'||!Number.isFinite(latestBid)||latestBid<=0))throw Error('latestBid must be a finite positive number');
  if(quoteTimestampUTC!==null&&(typeof quoteTimestampUTC!=='string'||!Number.isFinite(Date.parse(quoteTimestampUTC))))throw Error('Invalid quote timestamp');
  if(latestBid!==null&&quoteTimestampUTC===null)throw Error('latestBid requires quoteTimestampUTC');
  const breach=(s,direction)=>{
    if(!s)return null;
    const c=cs.findLast(c=>c.timestamp>s.timestamp&&(direction==='up'?c.close>s.price:c.close<s.price));
    return c?{candleOpenUTC:new Date(c.timestamp).toISOString(),close:c.close,level:s.price}:null;
  };
  const confirmedHighBreak=breach(high,'up'),confirmedLowBreak=breach(low,'down');
  const confirmedTrendInvalidated=(d.trend==='上昇'&&confirmedLowBreak!==null)||(d.trend==='下落'&&confirmedHighBreak!==null);
  const compare=(price,timestampUTC,isConfirmed)=>{
    if(price===undefined)return null;
    const above=high!==null&&price>high.price,below=low!==null&&price<low.price;
    const state=!high||!low?'insufficient_swings':high.price<=low.price?'overlapping_swing_levels':above?'above_last_swing_high':below?'below_last_swing_low':price===high.price?'at_last_swing_high':price===low.price?'at_last_swing_low':'inside_last_swing_range';
    const direction=above&&!below?'up':below&&!above?'down':null;
    const violatesConfirmedTrend=(d.trend==='上昇'&&below)||(d.trend==='下落'&&above);
    const subject=isConfirmed?'確定足終値':'現在Bid（未確定）';
    const observation=above&&below?'高安値の範囲重複':above?'直近確定高値を上抜け':below?'直近確定安値を下抜け':state==='insufficient_swings'?'確定高安値不足':'直近確定高安値の範囲内';
    return {price,timestampUTC,isConfirmed,state,breakoutDirection:direction,
      aboveLastSwingHigh:above,belowLastSwingLow:below,violatesConfirmedTrend,confirmedTrendInvalidated,
      label:subject+'：'+observation+(confirmedTrendInvalidated?'／確定終値で従来トレンドの維持条件が崩れています':violatesConfirmedTrend&&!isConfirmed?'／従来トレンドに反する動き・終値確認前':''),
      levelBasisClose:last?.close??null,
      brokenResistanceCandidates:l.resistances.filter(p=>price>p.price),
      brokenSupportCandidates:l.supports.filter(p=>price<p.price),
      // A broken resistance is only a retest candidate, not proven support.
      supportRetestCandidates:l.resistances.filter(p=>price>p.price),
      resistanceRetestCandidates:l.supports.filter(p=>price<p.price),
      remainingSupports:l.supports.filter(p=>p.price<price),remainingResistances:l.resistances.filter(p=>p.price>price)};
  };
  return {confirmedDow:d.trend,lastSwingHigh:high,lastSwingLow:low,
    swingConfirmation:{left:2,right:2,confirmedCandlesOnly:true},
    confirmedHighBreak,confirmedLowBreak,confirmedTrendInvalidated,
    breakoutDoesNotConfirmTrendReversal:true,
    confirmedClose:compare(last?.close,confirmedCloseUTC,true),
    latestBid:latestBid===null?null:compare(latestBid,quoteTimestampUTC,false)};
}
export function weeksFromDaily(daily,now=Date.now()){
  const m=new Map();
  for(const c of daily){
    const d=new Date(c.timestamp);
    const start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-((d.getUTCDay()+6)%7)*86400000;
    if(!m.has(start))m.set(start,{timestamp:start,open:c.open,high:c.high,low:c.low,close:c.close});
    else {const w=m.get(start);w.high=Math.max(w.high,c.high);w.low=Math.min(w.low,c.low);w.close=c.close;}
  }
  const rows=[...m.values()].sort((a,b)=>a.timestamp-b.timestamp);
  return {closed:rows.filter(c=>c.timestamp+WINDOWS.w1<=now),forming:rows.findLast(c=>c.timestamp+WINDOWS.w1>now)??null};
}
export function summarize(cs,tf,now=Date.now(),options={}){
  if(!WINDOWS[tf])throw Error('Unknown timeframe: '+tf);
  if(cs.length<40)return {status:'insufficient',count:cs.length,reason:'40本未満の確定足'};
  const d=dow(cs),l=levels(cs),a=cs.map(c=>c.close),last=cs.at(-1);
  const latestCloseUTC=new Date(last.timestamp+WINDOWS[tf]).toISOString();
  return {status:'ok',count:cs.length,latestCloseUTC,
    ageHours:+((now-last.timestamp-WINDOWS[tf])/3600000).toFixed(2),
    close:last.close,trend:d.trend,importantHighs:d.highs,importantLows:d.lows,
    supports:l.supports,resistances:l.resistances,rsi14:rsi(a),macd12269:macd(a),
    indicatorSettings:{rsi:{period:14,smoothing:'Wilder',minimumCloses:15},macd:{fast:12,slow:26,signal:9,emaSeed:'SMA',minimumCloses:34}},
    structuralState:structuralState(cs,{...options,confirmedCloseUTC:latestCloseUTC})};
}
