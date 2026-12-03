// Quote validity is independent of confirmed candle freshness.
export function assessQuote(quote,{now=Date.now(),marketStatus,maxAgeMs=120000,futureToleranceMs=5000}={}){
  const numeric=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value));
  const bid=Number(quote?.bid),ask=Number(quote?.ask),time=Date.parse(quote?.timestamp);
  const state=String(marketStatus??quote?.status??'UNKNOWN').toUpperCase();
  const out={...quote,bid:Number.isFinite(bid)?bid:null,ask:Number.isFinite(ask)?ask:null,priceSource:'GMO Coin Forex Public API',accountQuotes:false,ageSeconds:Number.isFinite(time)?(now-time)/1000:null};
  if(['CLOSE','CLOSED','PREOPEN'].includes(state))return {...out,quality:'market_closed',reason:'未更新/判定不可（参照市場休場）'};
  if(state!=='OPEN')return {...out,quality:'unavailable',reason:'未更新/判定不可（市場状態不明またはメンテナンス）'};
  if(!Number.isFinite(now)||typeof quote?.timestamp!=='string'||!Number.isFinite(time)||!numeric(quote?.bid)||!numeric(quote?.ask)||bid<=0||ask<bid)return {...out,quality:'unavailable',reason:'未更新/判定不可（Bid/Askまたは配信時刻が不正）'};
  if(time>now+futureToleranceMs)return {...out,quality:'unavailable',reason:'未更新/判定不可（配信時刻が未来）'};
  if(now-time>maxAgeMs)return {...out,quality:'stale',reason:'未更新/判定不可（参照レートが120秒超未更新）'};
  return {...out,status:'OPEN',quality:'ok',spread:Number((ask-bid).toFixed(8)),spreadBasis:'reference_provider_only'};
}
