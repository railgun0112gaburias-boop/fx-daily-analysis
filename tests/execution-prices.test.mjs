import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateExecutionScenario,roundHalfUp} from '../src/execution-prices.mjs';

const reference={kind:'reference',provider:'GMOコイン',verified:true,observedUTC:'2026-12-03T23:10:00Z'};
const broker={kind:'broker',provider:'GMOクリック証券',observedUTC:'2026-12-03T23:10:00Z'};
test('long entry uses Ask and both exits use Bid, including spread in risk/reward',()=>{
  const s=calculateExecutionScenario({side:'buy',source:broker,accountBroker:'GMOクリック証券',entry:{bid:159.2,ask:159.205},stopLoss:{bid:159.15,ask:159.155},takeProfit:{bid:159.3,ask:159.305}});
  assert.equal(s.status,'calculated');assert.equal(s.entryPrice,159.205);assert.equal(s.stopLossPrice,159.15);assert.equal(s.takeProfitPrice,159.3);
  assert.equal(s.riskPerUnit,.055);assert.equal(s.rewardPerUnit,.095);assert.equal(s.rr,1.73);
  assert.deepEqual(s.executionSides,{entry:'ask',stopLoss:'bid',takeProfit:'bid'});
});
test('short entry uses Bid and both exits use Ask, with independently supplied exit spreads',()=>{
  const s=calculateExecutionScenario({side:'sell',source:reference,accountBroker:'GMOクリック証券',entry:{bid:159.2,ask:159.205},stopLoss:{bid:159.25,spread:.01},takeProfit:{bid:159.1,spread:.02}});
  assert.equal(s.status,'calculated');assert.equal(s.entryPrice,159.2);assert.equal(s.stopLossPrice,159.26);assert.equal(s.takeProfitPrice,159.12);
  assert.equal(s.riskPerUnit,.06);assert.equal(s.rewardPerUnit,.08);assert.equal(s.rr,1.33);
  assert.equal(s.accountQuotes,false);assert.equal(s.referenceOnly,true);assert.equal(s.automaticOrder,false);
  assert.equal(s.spreadAssumptions.length,2);assert.equal(s.futureSpreadsGuaranteed,false);
  assert.deepEqual(s.executionSides,{entry:'bid',stopLoss:'ask',takeProfit:'ask'});
});
test('entry spread is never reused to fabricate missing future Ask',()=>{
  const s=calculateExecutionScenario({side:'sell',source:reference,entry:{bid:159.2,ask:159.205},stopLoss:{bid:159.25},takeProfit:{bid:159.1}});
  assert.equal(s.status,'incomplete');assert.equal(s.rr,null);
  assert.deepEqual(s.missing,['stopLoss.ask','takeProfit.ask']);
  assert.equal(s.stopLoss.ask,null);assert.equal(s.takeProfit.ask,null);
});
test('optional order levels and required entry Ask are reported as unavailable, not guessed',()=>{
  const empty=calculateExecutionScenario({side:'buy'});assert.equal(empty.status,'not_provided');assert.equal(empty.rr,null);
  const partial=calculateExecutionScenario({side:'buy',source:reference,entry:{bid:9.1,ask:9.109}});
  assert.equal(partial.status,'not_provided');assert.equal(partial.rr,null);assert.deepEqual(partial.missing,['stopLoss','takeProfit']);
  const missing=calculateExecutionScenario({side:'buy',source:reference,entry:{bid:9.1},stopLoss:{bid:9.05},takeProfit:{bid:9.2}});
  assert.equal(missing.status,'incomplete');assert.equal(missing.entryPrice,null);assert.equal(missing.rr,null);
});
test('reference provenance and account broker cannot be silently conflated',()=>{
  const args={side:'sell',entry:{bid:159.2},stopLoss:{ask:159.3},takeProfit:{ask:159.1}};
  assert.throws(()=>calculateExecutionScenario({...args,source:{kind:'reference',provider:'GMOコイン'}}));
  assert.throws(()=>calculateExecutionScenario({...args,source:{...reference,provider:''}}));
  assert.throws(()=>calculateExecutionScenario({...args,source:{kind:'broker',provider:'GMOコイン'},accountBroker:'GMOクリック証券'}));
  assert.throws(()=>calculateExecutionScenario({...args,source:reference,stopLoss:{ask:159.3,source:broker}}));
  assert.throws(()=>calculateExecutionScenario({...args,source:reference,takeProfit:{ask:159.1,provider:'別業者'}}));
  assert.equal(calculateExecutionScenario(args).status,'incomplete');
});
test('non-finite/non-positive prices and negative/inconsistent spreads are rejected',()=>{
  for(const value of [NaN,Infinity,-Infinity,0,-1,'159.2'])assert.throws(()=>calculateExecutionScenario({side:'buy',source:reference,entry:{ask:value}}));
  assert.throws(()=>calculateExecutionScenario({side:'buy',source:reference,entry:{bid:159.2,ask:159.1}}));
  assert.throws(()=>calculateExecutionScenario({side:'buy',source:reference,entry:{bid:159.2,spread:-.01}}));
  assert.throws(()=>calculateExecutionScenario({side:'buy',source:reference,entry:{bid:159.2,ask:159.205,spread:.01}}));
  assert.throws(()=>calculateExecutionScenario({side:'buy',source:reference,entry:{ask:.0001},priceDecimals:3}));
});
test('invalid stop/target geometry is not made profitable with absolute values',()=>{
  const a=calculateExecutionScenario({side:'buy',source:reference,entry:{ask:159.205},stopLoss:{bid:159.15},takeProfit:{bid:159.2}});
  assert.equal(a.status,'invalid_geometry');assert.equal(a.reason,'target_not_profitable_after_bid_ask');assert.equal(a.rewardPerUnit,-.005);assert.equal(a.rr,null);
  const b=calculateExecutionScenario({side:'sell',source:reference,entry:{bid:159.2},stopLoss:{ask:159.1},takeProfit:{ask:159.05}});
  assert.equal(b.status,'invalid_geometry');assert.equal(b.rr,null);
});
test('decimal ties use half-up rather than binary float/toFixed rounding',()=>{
  assert.equal(roundHalfUp(1.005,2),1.01);assert.equal(roundHalfUp(2.675,2),2.68);assert.equal(roundHalfUp(9.0855,3),9.086);
  assert.equal(roundHalfUp(-1.005,2),-1.01);assert.equal(roundHalfUp(9.9995,3),10);assert.equal(roundHalfUp(1e-7,6),0);
  const s=calculateExecutionScenario({side:'buy',source:reference,entry:{ask:100},stopLoss:{bid:99.6},takeProfit:{bid:101.07}});
  assert.equal(s.rr,2.68);
});
