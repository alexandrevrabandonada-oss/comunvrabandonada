// Validate the one public map representation over loopback only. No secrets.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {localOrigin,verifyMap} from './map-range-proof.mjs';
const path='/maps/volta-redonda/volta-redonda.pmtiles';
async function equalBytes(response,expected){
  const reader=response.body?.getReader(); if(!reader)return expected.length===0;
  let offset=0;
  try{for(;;){const {done,value}=await reader.read();if(done)return offset===expected.length;
    if(offset+value.byteLength>expected.length||!Buffer.from(value).equals(expected.subarray(offset,offset+value.byteLength))){await reader.cancel();return false;}offset+=value.byteLength;
  }}finally{reader.releaseLock()}
}
export async function verifyValidators({origin,bytes,expectedSha,fetcher=fetch}){
  const url=localOrigin(origin)+path;
  if(!Buffer.isBuffer(bytes)||bytes.length<512||createHash('sha256').update(bytes).digest('hex')!==expectedSha)throw Error('COMUN_R1_MAP_MANIFEST_MISMATCH');
  const request=(headers={},method='GET')=>fetcher(url,{method,headers:{'Accept-Encoding':'identity',...headers},redirect:'error',signal:AbortSignal.timeout(20000)});
  const cases=[];
  let etag;
  const head=await request({},'HEAD'); etag=head.headers.get('etag');
  const common=r=>r.headers.get('etag')===etag&&r.headers.get('accept-ranges')==='bytes'&&/\bnoindex\b/i.test(r.headers.get('x-robots-tag')??'');
  cases.push({name:'head',status:head.status,pass:head.status===200&&/^"[^"\r\n]+"$/.test(etag??'')&&head.headers.get('content-length')===String(bytes.length)&&common(head)&&await equalBytes(head,Buffer.alloc(0))});
  // Never run a request with an absent or malformed validator.
  if(!cases[0].pass){await head.body?.cancel().catch(()=>{});return {state:'FAIL',cases};}
  const other=etag==='"comun-other-validator"'?'"comun-alternative-validator"':'"comun-other-validator"';
  for(const [name,headers,status,body,contentRange] of [
    ['get',{},200,bytes,null],
    ['range',{Range:'bytes=0-126'},206,bytes.subarray(0,127),`bytes 0-126/${bytes.length}`],
    ['if-range-match',{Range:'bytes=0-126','If-Range':etag},206,bytes.subarray(0,127),`bytes 0-126/${bytes.length}`],
    ['if-range-other',{Range:'bytes=0-126','If-Range':other},200,bytes,null],
    ['if-range-weak',{Range:'bytes=0-126','If-Range':`W/${etag}`},200,bytes,null],
    ['if-none-match',{'If-None-Match':etag},304,Buffer.alloc(0),null],
    ['if-match-other',{'If-Match':other},412,Buffer.alloc(0),null],
    ['unsatisfiable',{Range:`bytes=${bytes.length}-`},416,Buffer.alloc(0),`bytes */${bytes.length}`],
  ]){
    try{const r=await request(headers);const ok=r.status===status&&common(r)&&r.headers.get('content-range')===contentRange&&([200,206].includes(status)?r.headers.get('content-length')===String(body.length):true);const exact=await equalBytes(r,body);cases.push({name,status:r.status,pass:ok&&exact});}catch{cases.push({name,pass:false});}
  }
  return {state:cases.every(x=>x.pass)?'PASS':'FAIL',source:'local-loopback',mapSha256:expectedSha,checked:cases.length,cases};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const [origin,file,manifest]=process.argv.slice(2);const m=JSON.parse(readFileSync(manifest,'utf8')).output;const bytes=readFileSync(file);if(m.sizeBytes!==bytes.length)throw Error('size');const ranges=await verifyMap({origin,bytes,expectedSha:m.sha256});const validators=await verifyValidators({origin,bytes,expectedSha:m.sha256});console.log(JSON.stringify({ranges,validators},null,2));if(ranges.state!=='PASS'||validators.state!=='PASS')process.exitCode=2;}catch{console.error('COMUN_R1_MAP_VALIDATOR_PROOF_FAILED');process.exitCode=1;}
}
