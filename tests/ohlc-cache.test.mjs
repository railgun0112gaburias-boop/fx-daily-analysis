import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createOhlcCache} from '../src/ohlc-cache.mjs';
import {createGmoClient} from '../src/gmo-public.mjs';

const DAY=86400000,NOW=Date.parse('2026-12-03T23:00:00Z');
const URL='https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=15min&date=20261202';
const rows=[{openTime:String(Date.parse('2026-12-02T15:00:00Z')),open:'9.130',high:'9.140',low:'9.120',close:'9.132'}];
async function fixture(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'fx-ohlc-cache-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 return {directory,newCache:(clock=()=>NOW)=>createOhlcCache({directory,clock})};
}

test('historical OHLC cache retains original retrieval time and expires after seven days, including memory hits',async t=>{
 const {newCache}=await fixture(t);let clock=NOW;
 const cache=newCache(()=>clock),fetchedUTC=new Date(NOW).toISOString();await cache.write(URL,rows,fetchedUTC);
 clock=NOW+7*DAY;const atBoundary=await cache.read(URL);
 assert.deepEqual(atBoundary.data,rows);assert.equal(atBoundary.fetchedUTC,fetchedUTC);
 clock++;assert.equal(await cache.read(URL),null);
 assert.equal(await newCache(()=>NOW-1).read(URL),null,'future-dated caches are rejected');
});

test('corrupt JSON, wrong identity, malformed OHLC and unaligned timestamps are cache misses',async t=>{
 const {directory,newCache}=await fixture(t),cache=newCache();await cache.write(URL,rows,new Date(NOW).toISOString());
 const file=path.join(directory,(await fs.readdir(directory))[0]);
 const valid=JSON.parse(await fs.readFile(file,'utf8'));
 for(const value of [
   '{broken', {...valid,schemaVersion:2}, {...valid,url:URL+'&wrong=1'}, {...valid,source:'another provider'},
   {...valid,data:{}},{...valid,fetchedUTC:'invalid'},{...valid,data:[{...rows[0],high:'9.100'}]},
   {...valid,data:[{...rows[0],open:true}]},{...valid,data:[{...rows[0],close:null}]},
   {...valid,data:[{...rows[0],openTime:String(Number(rows[0].openTime)+1)}]}
 ]){
   await fs.writeFile(file,typeof value==='string'?value:JSON.stringify(value));
   assert.equal(await newCache().read(URL),null,JSON.stringify(value));
 }
});

test('a corrupt historical cache is skipped and repaired from fresh network data',async t=>{
 const {newCache}=await fixture(t),cache=newCache();
 await cache.write(URL,[{...rows[0],close:'not-a-price'}],new Date(NOW).toISOString());
 let fetched=0;
 const source=createGmoClient({requestGapMs:0,clock:()=>NOW,cache,sleepImpl:async()=>{},fetchImpl:async raw=>{
   const url=new globalThis.URL(raw);let data=[];
   if(url.pathname.endsWith('/status'))data={status:'OPEN'};
   else if(raw===URL){fetched++;data=rows;}
   return {ok:true,status:200,headers:new Headers(),json:async()=>({status:0,data})};
 }});
 const result=await source.fetchPairCandles({symbol:'ZAR_JPY',now:NOW,quick:true});
 assert.equal(fetched,1);assert.deepEqual(result.errors,{});assert.equal(result.candles.m15.length,1);
 assert.deepEqual((await cache.read(URL)).data,rows);
});
