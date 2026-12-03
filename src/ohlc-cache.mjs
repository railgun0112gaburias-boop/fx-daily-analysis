import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Only closed date/year partitions are eligible. The client always bypasses
// this cache for current partitions, market status and live quotes.
export function createOhlcCache({directory='.cache/gmo',maxAgeMs=7*86400000,clock=Date.now}={}){
 const filename=url=>path.join(directory,createHash('sha256').update(url).digest('hex')+'.json');
 const memory=new Map();
 return {
  async read(url){
   try{
    let item=memory.get(url);if(!item)item=JSON.parse(await fs.readFile(filename(url),'utf8'));
    const age=clock()-Date.parse(item.fetchedUTC);
    if(item.schemaVersion!==1||item.url!==url||item.source!=='GMO Coin Forex Public API'||!Array.isArray(item.data)||!Number.isFinite(age)||age<0||age>maxAgeMs)return null;
    const interval=new URL(url).searchParams.get('interval'),window={ '15min':900000,'1hour':3600000,'4hour':14400000 }[interval];
    if(!window||!item.data.every(r=>{
      const a=['openTime','open','high','low','close'].map(k=>r?.[k]);
      if(a.some(v=>!['string','number'].includes(typeof v)||String(v).trim()===''||!Number.isFinite(Number(v))))return false;
      const [t,o,h,l,c]=a.map(Number);return Number.isSafeInteger(t)&&t%window===0&&Math.min(o,h,l,c)>0&&h>=Math.max(o,l,c)&&l<=Math.min(o,h,c);
    }))return null;
    memory.set(url,item);return item;
   }catch{return null;}
  },
  async write(url,data,fetchedUTC){
   const item={schemaVersion:1,source:'GMO Coin Forex Public API',url,fetchedUTC,data};memory.set(url,item);
   await fs.mkdir(directory,{recursive:true});
   const target=filename(url);await fs.writeFile(target+'.tmp',JSON.stringify(item));await fs.rename(target+'.tmp',target);
  }
 };
}
