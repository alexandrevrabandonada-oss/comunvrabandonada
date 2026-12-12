import test from 'node:test';
import assert from 'node:assert/strict';
import {servePublicMap, PUBLIC_MAP_PATH} from '../../lib/r1-public-map.ts';
const bytes=Buffer.from(Array.from({length:512},(_,i)=>i%251));
const meta={size:bytes.length,etag:'abc',httpEtag:'"abc"',uploaded:new Date('2026-12-12T00:00:00Z')};
const origin='http://127.0.0.1:3017';
const setup=(options={})=>{
  const calls=[];let cancelled=0;
  const bucket={async head(k){calls.push(['head',k]);if(options.throwHead)throw Error('provider');return options.missing?null:meta;}};
  bucket.get=async(k,o)=>{calls.push(['get',k,o]);assert.equal(o.onlyIf.etagMatches,meta.etag);if(options.throwGet)throw Error('provider');if(options.missingBody)return meta;if(options.missingGet)return null;const range=options.wrongRange?{offset:0,length:bytes.length}:o.range??{offset:0,length:bytes.length};let sent=false;const body=new ReadableStream({pull(c){if(!sent){c.enqueue(bytes.subarray(range.offset,range.offset+range.length));sent=true;}else c.close()},cancel(){cancelled++}});return {...meta,range,body,...(options.drift?{httpEtag:'"other"'}:{})};};
  const go=(headers={},method='GET')=>servePublicMap(new Request(origin+PUBLIC_MAP_PATH,{headers,method}),bucket);
  return {calls,go,cancelled:()=>cancelled};
};
const b=async r=>Buffer.from(await r.arrayBuffer());
test('GET HEAD and 206 share the R2 validator; body bytes exact',async()=>{const {go,calls}=setup();const g=await go(),h=await go({},'HEAD'),r=await go({Range:'bytes=0-126'});assert.equal(g.status,200);assert.equal(h.status,200);assert.equal(r.status,206);for(const x of [g,h,r]){assert.equal(x.headers.get('etag'),meta.httpEtag);assert.equal(x.headers.get('x-robots-tag'),'noindex, noarchive');assert.equal(x.headers.get('accept-ranges'),'bytes')}assert.deepEqual(await b(g),bytes);assert.equal((await b(h)).length,0);assert.equal(h.headers.get('content-length'),'512');assert.deepEqual(await b(r),bytes.subarray(0,127));assert.equal(r.headers.get('content-range'),'bytes 0-126/512');assert.equal(calls.length,5)});
for(const [name,range,start,end] of [['interior','bytes=128-255',128,256],['open end','bytes=384-',384,512],['suffix','bytes=-128',384,512],['clipped','bytes=502-522',502,512],['large suffix','bytes=-999999999999999999999999999999',0,512],['complete range','bytes=0-511',0,512]])test(name,async()=>{const r=await setup().go({Range:range});assert.equal(r.status,206);assert.equal(r.headers.get('content-length'),String(end-start));assert.deepEqual(await b(r),bytes.subarray(start,end))});
for(const range of ['bytes=512-','bytes=-0','bytes=100-99','bytes=99999999999999999999999-'])test('416 '+range,async()=>{const {go,calls}=setup();const r=await go({Range:range});assert.equal(r.status,416);assert.equal(r.headers.get('content-range'),'bytes */512');assert.equal((await b(r)).length,0);assert.equal(calls.length,1)});
for(const v of ['"different"','W/"abc"',meta.uploaded.toUTCString()])test('If-Range fallback '+v,async()=>{const r=await setup().go({Range:'bytes=0-126','If-Range':v});assert.equal(r.status,200);assert.equal(r.headers.get('etag'),meta.httpEtag);assert.equal(r.headers.get('content-range'),null);assert.deepEqual(await b(r),bytes)});
test('If-Range exact strong tag',async()=>{const r=await setup().go({Range:'bytes=0-126','If-Range':meta.httpEtag});assert.equal(r.status,206);assert.deepEqual(await b(r),bytes.subarray(0,127))});
for(const v of ['"abc"','W/"abc"','"a,b", W/"abc"','*'])test('If-None-Match '+v,async()=>{const {go,calls}=setup();const r=await go({'If-None-Match':v,Range:'bytes=0-126'});assert.equal(r.status,304);assert.equal(r.headers.get('etag'),meta.httpEtag);assert.equal((await b(r)).length,0);assert.equal(calls.length,1)});
for(const v of ['"different"','W/"abc"','invalid'])test('If-Match rejects '+v,async()=>{const r=await setup().go({'If-Match':v});assert.equal(r.status,412);assert.equal((await b(r)).length,0)});
test('If-Match exact works',async()=>{const r=await setup().go({'If-Match':'"abc"'});assert.equal(r.status,200);assert.deepEqual(await b(r),bytes)});
test('Last-Modified conditional',async()=>{const r=await setup().go({'If-Modified-Since':meta.uploaded.toUTCString()});assert.equal(r.status,304)});
test('If-None-Match precedence over date',async()=>{const r=await setup().go({'If-None-Match':'"other"','If-Modified-Since':meta.uploaded.toUTCString()});assert.equal(r.status,200);assert.deepEqual(await b(r),bytes)});
test('If-Unmodified-Since failed precondition',async()=>{const r=await setup().go({'If-Unmodified-Since':'Fri, 11 Dec 2026 00:00:00 GMT'});assert.equal(r.status,412)});
for(const range of ['bytes=0-1,4-5','garbage','items=1-4'])test('unsupported range returns full '+range,async()=>{const r=await setup().go({Range:range});assert.equal(r.status,200);assert.deepEqual(await b(r),bytes)});
for(const flag of ['missing','missingGet','missingBody','wrongRange','drift','throwHead','throwGet'])test('no fallback on '+flag,async()=>{const r=await setup({[flag]:true}).go({Range:'bytes=0-126'});assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('etag'),null);assert.equal((await b(r)).length,0)});
test('HEAD ignores Range',async()=>{const {go,calls}=setup();const r=await go({Range:'bytes=0-126'},'HEAD');assert.equal(r.status,200);assert.equal(r.headers.get('content-length'),'512');assert.equal((await b(r)).length,0);assert.equal(calls.length,1)});
test('other method cannot reach R2',async()=>{const {go,calls}=setup();const r=await go({},'POST');assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'GET, HEAD');assert.equal(calls.length,0)});

import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {verifyMap} from './map-range-proof.mjs';
import {verifyValidators} from './map-validator-proof.mjs';
async function withHTTP(fn,change){const {go}=setup();const server=createServer(async(req,res)=>{try{const r=await go(req.headers,req.method);const h=Object.fromEntries(r.headers);if(change)change(req,h,r);res.writeHead(r.status,h);if(r.body)Readable.fromWeb(r.body).pipe(res);else res.end();}catch{res.writeHead(500);res.end();}});await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});try{return await fn({origin:`http://127.0.0.1:${server.address().port}`,bytes,expectedSha:createHash('sha256').update(bytes).digest('hex')});}finally{await new Promise(ok=>server.close(ok));}}
test('real loopback: old six ranges plus nine new validator checks',()=>withHTTP(async input=>{const a=await verifyMap(input);const b=await verifyValidators(input);assert.equal(a.state,'PASS',JSON.stringify(a));assert.equal(b.state,'PASS',JSON.stringify(b));assert.equal(b.checked,9)}));
test('real loopback: reject different validator on full GET',()=>withHTTP(async input=>{const r=await verifyValidators(input);assert.equal(r.state,'FAIL');assert.equal(r.cases.find(c=>c.name==='get').pass,false)},(req,h)=>{if(req.method==='GET'&&!req.headers.range&&!req.headers['if-none-match']&&!req.headers['if-match'])h.etag='"other"'}));
