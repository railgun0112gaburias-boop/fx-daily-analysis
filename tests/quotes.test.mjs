import test from 'node:test';
import assert from 'node:assert/strict';
import {assessQuote} from '../src/quotes.mjs';

const NOW=Date.parse('2026-12-03T23:00:00.000Z');
const quote=patch=>({symbol:'ZAR_JPY',bid:'9.132',ask:'9.141',timestamp:new Date(NOW-1000).toISOString(),status:'OPEN',...patch});

test('current spread is calculated only as the reference provider spread, never an account quote',()=>{
  const result=assessQuote(quote({accountQuotes:true,priceSource:'GMOクリック証券'}),{now:NOW});
  assert.equal(result.quality,'ok');assert.equal(result.bid,9.132);assert.equal(result.ask,9.141);
  assert.equal(result.spread,0.009);assert.equal(result.spreadBasis,'reference_provider_only');
  assert.equal(result.accountQuotes,false);assert.equal(result.priceSource,'GMO Coin Forex Public API');
  assert.equal(result.ageSeconds,1);
});

test('quote age and future tolerance have exact boundaries independent of candle timestamps',()=>{
  assert.equal(assessQuote(quote({timestamp:new Date(NOW-120000).toISOString()}),{now:NOW}).quality,'ok');
  assert.equal(assessQuote(quote({timestamp:new Date(NOW-120001).toISOString()}),{now:NOW}).quality,'stale');
  assert.equal(assessQuote(quote({timestamp:new Date(NOW+5000).toISOString()}),{now:NOW}).quality,'ok');
  assert.equal(assessQuote(quote({timestamp:new Date(NOW+5001).toISOString()}),{now:NOW}).quality,'unavailable');
});

test('invalid numbers, boolean prices, crossed spread, missing timestamp and invalid clock are rejected',()=>{
  for(const patch of [{bid:true,ask:2},{bid:' '},{bid:null},{ask:null},{bid:undefined},{ask:NaN},{bid:Infinity},{bid:0},{ask:'9.131'},{timestamp:'invalid'},{timestamp:undefined},{timestamp:[new Date(NOW).toISOString()]}]){
    const result=assessQuote(quote(patch),{now:NOW});
    assert.equal(result.quality,'unavailable',JSON.stringify(patch));assert.notEqual(result.spreadBasis,'reference_provider_only');
  }
  assert.equal(assessQuote(undefined,{now:NOW,marketStatus:'OPEN'}).quality,'unavailable');
  assert.equal(assessQuote(quote(),{now:NaN}).quality,'unavailable');
});

test('unknown and closed markets cannot become actionable fresh quotes and explicit market status takes priority',()=>{
  for(const state of ['UNKNOWN',undefined,'MAINTENANCE'])assert.equal(assessQuote(quote({status:state}),{now:NOW}).quality,'unavailable');
  for(const state of ['CLOSE','CLOSED','PREOPEN'])assert.equal(assessQuote(quote(),{now:NOW,marketStatus:state}).quality,'market_closed');
  assert.equal(assessQuote(quote({status:'UNKNOWN'}),{now:NOW,marketStatus:'OPEN'}).quality,'ok');
});
