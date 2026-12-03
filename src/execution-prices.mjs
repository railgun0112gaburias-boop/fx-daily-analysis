// Conditional price scenarios only. This module never places orders, sizes
// positions, estimates liquidation levels, or assumes future spreads.
const pow10=n=>10n**BigInt(n);
function precision(n){if(!Number.isInteger(n)||n<0||n>12)throw Error('Precision must be an integer from 0 to 12');}
function finite(n,name){if(typeof n!=='number'||!Number.isFinite(n))throw Error(name+' must be a finite number');}
function positive(n,name){finite(n,name);if(n<=0)throw Error(name+' must be positive');}
function decimal(n){
  const [mantissa,exponent='0']=Math.abs(n).toString().toLowerCase().split('e');
  const [whole,fraction='']=mantissa.split('.');
  let coefficient=BigInt(whole+fraction),scale=fraction.length-Number(exponent);
  if(scale<0){coefficient*=pow10(-scale);scale=0;}
  return {coefficient:n<0?-coefficient:coefficient,scale};
}
function roundedUnits(d,places){
  if(d.scale<=places)return d.coefficient*pow10(places-d.scale);
  const divisor=pow10(d.scale-places),sign=d.coefficient<0n?-1n:1n,n=d.coefficient*sign;
  return sign*(n/divisor+(2n*(n%divisor)>=divisor?1n:0n));
}
function add(a,b){
  const x=decimal(a),y=decimal(b),scale=Math.max(x.scale,y.scale);
  return {coefficient:x.coefficient*pow10(scale-x.scale)+y.coefficient*pow10(scale-y.scale),scale};
}
export function roundHalfUp(value,places=3){
  finite(value,'value');precision(places);
  const units=roundedUnits(decimal(value),places),result=Number(units)/10**places;
  if(!Number.isFinite(result))throw Error('Rounded value exceeds finite range');
  return Object.is(result,-0)?0:result;
}
function checkedUnits(d,places,name){
  const units=roundedUnits(d,places);
  if(units<=0n)throw Error(name+' must remain positive at the requested precision');
  if(units>BigInt(Number.MAX_SAFE_INTEGER))throw Error(name+' exceeds safe price precision');
  return units;
}
function validateSource(source){
  if(!source||typeof source!=='object'||!['broker','reference'].includes(source.kind))throw Error('source.kind must be broker or reference');
  if(typeof source.provider!=='string'||source.provider.trim()==='')throw Error('source.provider is required');
  if(source.kind==='reference'&&source.verified!==true)throw Error('Reference prices require verified: true');
  if(source.observedUTC!==undefined&&(typeof source.observedUTC!=='string'||!Number.isFinite(Date.parse(source.observedUTC))))throw Error('Invalid source.observedUTC');
  return {...source,provider:source.provider.trim()};
}
function quote(input,name,source,places){
  if(input===null||input===undefined)return null;
  if(typeof input!=='object'||Array.isArray(input))throw Error(name+' must be a Bid/Ask quote');
  if(input.source!==undefined){
    const s=validateSource(input.source);
    if(s.kind!==source.kind||s.provider!==source.provider)throw Error('Cannot mix quote providers or broker/reference sources');
  }
  if(input.provider!==undefined&&input.provider!==source.provider)throw Error('Cannot mix quote providers');
  for(const key of ['bid','ask'])if(input[key]!==undefined&&input[key]!==null)positive(input[key],name+'.'+key);
  const hasBid=input.bid!==undefined&&input.bid!==null,hasAsk=input.ask!==undefined&&input.ask!==null;
  if(hasBid&&hasAsk&&input.ask<input.bid)throw Error(name+' Ask must be greater than or equal to Bid');
  let bid=hasBid?checkedUnits(decimal(input.bid),places,name+'.bid'):null;
  let ask=hasAsk?checkedUnits(decimal(input.ask),places,name+'.ask'):null;
  let suppliedSpread=false;
  if(input.spread!==undefined&&input.spread!==null){
    finite(input.spread,name+'.spread');if(input.spread<0)throw Error(name+'.spread must be nonnegative');
    suppliedSpread=true;
    if(!hasBid)throw Error(name+'.spread requires Bid');
    const derived=checkedUnits(add(input.bid,input.spread),places,name+'.ask');
    if(ask!==null&&ask!==derived)throw Error(name+' supplied spread disagrees with Bid/Ask');
    if(ask===null)ask=derived;
  }
  if(bid!==null&&ask!==null&&ask<bid)throw Error(name+' rounded Ask must not be below Bid');
  return {bid,ask,suppliedSpread};
}
function publicQuote(q,places){
  if(!q)return null;
  const number=n=>n===null?null:Number(n)/10**places;
  return {bid:number(q.bid),ask:number(q.ask),spread:q.bid!==null&&q.ask!==null?number(q.ask-q.bid):null,
    spreadProvidedForThisLeg:q.suppliedSpread};
}

/**
 * Source identifies where the prices came from, not the user's account.
 * Reference prices require {kind:'reference',provider:'...',verified:true}.
 * Every leg may provide Bid, Ask, or Bid plus an explicitly supplied spread.
 * An entry spread is NEVER reused for an unspecified stop/target Ask.
 * SL/TP quotes and any spread supplied for them are hypothetical scenarios;
 * they are not guarantees of future executable prices or spreads.
 */
export function calculateExecutionScenario({side,source=null,accountBroker=null,entry=null,stopLoss=null,takeProfit=null,priceDecimals=3,rrDecimals=2}={}){
  if(!['buy','sell'].includes(side))throw Error('side must be buy or sell');
  precision(priceDecimals);precision(rrDecimals);
  if(accountBroker!==null&&(typeof accountBroker!=='string'||accountBroker.trim()===''))throw Error('Invalid accountBroker');
  const s=source===null?null:validateSource(source);
  if(s?.kind==='broker'&&accountBroker!==null&&s.provider!==accountBroker.trim())throw Error('Broker quote provider must match accountBroker');
  const entrySide=side==='buy'?'ask':'bid',exitSide=side==='buy'?'bid':'ask';
  const result={status:'not_provided',reason:null,side,source:s,accountBroker,
    accountQuotes:s?.kind==='broker',referenceOnly:s?.kind==='reference',conditional:true,
    automaticOrder:false,futureSpreadsGuaranteed:false,
    executionSides:{entry:entrySide,stopLoss:exitSide,takeProfit:exitSide},
    priceDecimals,rrDecimals,entry:null,stopLoss:null,takeProfit:null,
    entryPrice:null,stopLossPrice:null,takeProfitPrice:null,riskPerUnit:null,rewardPerUnit:null,rr:null,
    missing:[],spreadAssumptions:[],excludedCosts:['slippage','commission','swap']};
  if(entry===null){result.reason='entry_not_provided';result.missing=['entry'];return result;}
  if(s===null){result.status='incomplete';result.reason='quote_source_not_provided';result.missing=['source'];return result;}
  const qs={entry:quote(entry,'entry',s,priceDecimals),stopLoss:quote(stopLoss,'stopLoss',s,priceDecimals),takeProfit:quote(takeProfit,'takeProfit',s,priceDecimals)};
  for(const [name,q]of Object.entries(qs)){
    result[name]=publicQuote(q,priceDecimals);
    if(q?.suppliedSpread&&name!=='entry')result.spreadAssumptions.push({leg:name,spread:result[name].spread,provider:s.provider,explicitlyProvided:true});
  }
  const ep=qs.entry[entrySide],sp=qs.stopLoss?.[exitSide]??null,tp=qs.takeProfit?.[exitSide]??null;
  for(const [name,sideName,value]of [['entry',entrySide,ep],['stopLoss',exitSide,sp],['takeProfit',exitSide,tp]]){
    if(value!==null)result[name+'Price']=Number(value)/10**priceDecimals;
    else result.missing.push(qs[name]===null?name:name+'.'+sideName);
  }
  if(result.missing.length){
    result.status=result.missing.some(k=>k.includes('.'))?'incomplete':'not_provided';
    result.reason=result.status==='incomplete'?'required_execution_quote_missing':'stop_or_target_not_provided';
    return result;
  }
  const risk=side==='buy'?ep-sp:sp-ep,reward=side==='buy'?tp-ep:ep-tp;
  result.riskPerUnit=Number(risk)/10**priceDecimals;result.rewardPerUnit=Number(reward)/10**priceDecimals;
  if(risk<=0n||reward<=0n){result.status='invalid_geometry';result.reason=risk<=0n?'stop_loss_not_on_loss_side':'target_not_profitable_after_bid_ask';return result;}
  const numerator=reward*pow10(rrDecimals),rrUnits=numerator/risk+(2n*(numerator%risk)>=risk?1n:0n);
  result.rr=Number(rrUnits)/10**rrDecimals;
  result.status='calculated';return result;
}
