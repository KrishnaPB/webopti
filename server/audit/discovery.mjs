import * as cheerio from 'cheerio';
import robotsParser from 'robots-parser';
import {gunzipSync} from 'node:zlib';
import {absolute} from './common.mjs';
import {observe,permitted} from './network.mjs';
// Follow at most 16 distinct same-origin sitemaps, including cyclic indexes. Counts
// refer to each individual sitemap, not the truncated set of candidate crawl URLs.
export async function discover(root,request=observe){
  const origin=new URL(root).origin;
  const read=async(url,limit)=>{try{return await request(url,{localOrigin:origin,limit});}catch{return null;}};
  const robotsUrl=new URL('/robots.txt',root).href;
  const r=await read(robotsUrl,512*1024);const robotsStatus=r?.status??0;
  const robotsText=robotsStatus===200?r.body.toString('utf8'):'';
  const robots=robotsParser(robotsUrl,robotsText);
  const queue=[...robots.getSitemaps(),new URL('/sitemap.xml',root).href];
  const sub=new URL(root).pathname.replace(/\/$/,''); if(sub)queue.push(origin+sub+'/sitemap.xml');
  const seen=new Set(), urls=new Set(), maps=[];let complete=true;
  for(let i=0;i<queue.length && seen.size<16;i++){
    const sm=absolute(queue[i],root);if(!sm||seen.has(sm)||new URL(sm).origin!==origin||!permitted(robots,sm))continue;
    seen.add(sm);const f=await read(sm,8*1024*1024);if(f?.status!==200)continue;
    let buf=f.body; if(buf[0]===31&&buf[1]===139){try{buf=gunzipSync(buf,{maxOutputLength:8*1024*1024});}catch{complete=false;continue;}}
    const $=cheerio.load(buf.toString('utf8'),{xmlMode:true}); if($('sitemapindex').length){for(const l of $('sitemapindex > sitemap > loc').toArray().slice(0,32))queue.push($(l).text().trim());continue;}
    if(!$('urlset').length)continue;
    const entries=$('urlset > url');let dated=0,first=null,uniform=true,future=null;
    entries.each((_,el)=>{const loc=absolute($(el).children('loc').text().trim(),sm);if(loc && new URL(loc).origin===origin){if(urls.size<20000)urls.add(loc);else complete=false;}
      const date=$(el).children('lastmod').text().trim();if(date){dated++;first??=date;uniform &&= date===first;if(Date.parse(date)>Date.now()+86400e3)future=date;}});
    maps.push({url:sm,count:entries.length,uniform:entries.length>=2 && dated===entries.length && uniform,future});
  }
  if(seen.size===16)complete=false;
  return {robotsText,robotsStatus,urls:[...urls],maps,complete};
}
