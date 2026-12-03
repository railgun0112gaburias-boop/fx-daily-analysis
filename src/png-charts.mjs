// Rasterize the already verified SVG; do not recalculate or redraw price data.
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';

const japaneseFonts=[
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
];
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function renderChartPng(svgFile,pngFile,metadata) {
  // Keep failure-report publication working even if npm installation failed.
  const {Resvg}=await import('@resvg/resvg-js');
  // Explicit Japanese fonts prevent successful-but-unreadable exports on CI.
  await Promise.all(japaneseFonts.map(file=>fs.access(file)));
  const svg=await fs.readFile(svgFile);
  const raw=svg.toString('utf8'),embedded=raw.match(/<metadata>([\s\S]*?)<\/metadata>/);
  if(!embedded)throw Error('SVG chart metadata is missing');
  const decode=value=>value.replace(/&(quot|apos|lt|gt|amp);/g,(_,name)=>({quot:'"',apos:"'",lt:'<',gt:'>',amp:'&'}[name]));
  const actual=JSON.parse(decode(embedded[1]));
  for(const key of ['symbol','timeframe','generatedUTC','latestCloseUTC','quoteUTC']){
    if(Object.hasOwn(metadata,key)&&metadata[key]!==actual[key])throw Error('SVG/PNG metadata mismatch: '+key);
  }
  const png=new Resvg(svg,{
    fitTo:{mode:'zoom',value:2},
    font:{fontFiles:japaneseFonts,loadSystemFonts:false,
      defaultFontFamily:'Noto Sans CJK JP',sansSerifFamily:'Noto Sans CJK JP'}
  }).render().asPng();
  if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('PNG rasterization failed');
  const width=png.readUInt32BE(16),height=png.readUInt32BE(20);
  if(!width||!height)throw Error('PNG has no dimensions');
  if(actual.width&&actual.height&&(width!==actual.width*2||height!==actual.height*2))throw Error('PNG size does not match SVG metadata');
  await fs.writeFile(pngFile,png);
  return {...actual,...metadata,width,height,sourceSvgSha256:sha256(svg),pngSha256:sha256(png)};
}
