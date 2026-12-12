// Read-only proof against local workerd (no remote endpoint supported here).
import {readFileSync} from 'node:fs';import {resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
const MAP='/maps/volta-redonda/volta-redonda.pmtiles';
const fail=(s)=>{throw new Error(`COMUN_R1_MAP_${s}`)};
export function localOrigin(origin){if(typeof origin!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin))fail('LOOPBACK_REQUIRED');const u=new URL(origin);if(+u.port<1||+u.port>65535)fail('PORT');return u.origin;}
export async function verifyMap({origin,bytes,expectedSha,fetcher=fetch}){
  const root=localOrigin(origin);if(!Buffer.isBuffer(bytes)||bytes.length<512||!/^[a-f0-9]{64}$/.test(expectedSha??'')||createHash('sha256').update(bytes).digest('hex')!==expectedSha)fail('MANIFEST_MISMATCH');
  const size=bytes.length, cases=[['prefix','bytes=0-126',0,126],['interior','bytes=128-255',128,255],['open_end',`bytes=${size-128}-`,size-128,size-1],['suffix','bytes=-128',size-128,size-1],['clipped',`bytes=${size-10}-${size+10}`,size-10,size-1]];
  const results=[];let etag;
  for(const [name,range,start,end] of cases){
    try{
      const r=await fetcher(root+MAP,{headers:{Range:range,'Accept-Encoding':'identity'},redirect:'error',signal:AbortSignal.timeout(10000)});
      if(r.status!==206||r.headers.get('content-range')!==`bytes ${start}-${end}/${size}`||r.headers.get('content-length')!==String(end-start+1)||r.headers.get('accept-ranges')?.toLowerCase()!=='bytes'){await r.body?.cancel();results.push({name,status:r.status,state:'FAIL_HEADERS'});continue;}
      const tag=r.headers.get('etag');if(!tag||(etag&&tag!==etag)){await r.body?.cancel();results.push({name,status:r.status,state:'FAIL_ETAG'});continue;}
      etag=tag;const reader=r.body?.getReader();let length=0;const chunks=[];let tooLarge=false;
      if(reader){try{for(;;){const x=await reader.read();if(x.done)break;length+=x.value.byteLength;if(length>end-start+1){tooLarge=true;await reader.cancel();break;}chunks.push(Buffer.from(x.value));}}finally{reader.releaseLock()}}
      const ok=!tooLarge&&Buffer.concat(chunks).equals(bytes.subarray(start,end+1));results.push({name,status:r.status,state:ok?'PASS':'FAIL_BYTES'});
    }catch{results.push({name,state:'FAIL_TRANSPORT'});}
  }
  try{const r=await fetcher(root+MAP,{headers:{Range:`bytes=${size}-`,'Accept-Encoding':'identity'},redirect:'error',signal:AbortSignal.timeout(10000)});const ok=r.status===416&&r.headers.get('content-range')===`bytes */${size}`;await r.body?.cancel();results.push({name:'unsatisfiable',status:r.status,state:ok?'PASS':'FAIL_HEADERS'});}catch{results.push({name:'unsatisfiable',state:'FAIL_TRANSPORT'});}
  return {state:results.every(x=>x.state==='PASS')?'PASS':'FAIL',source:'local-loopback',mapSha256:expectedSha,sizeBytes:size,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{const [origin,file,manifest]=process.argv.slice(2);const m=JSON.parse(readFileSync(manifest,'utf8')).output;const bytes=readFileSync(file);if(m.sizeBytes!==bytes.length)fail('SIZE_MISMATCH');const r=await verifyMap({origin,bytes,expectedSha:m.sha256});console.log(JSON.stringify(r,null,2));if(r.state!=='PASS')process.exitCode=2;}catch(e){console.error(/^COMUN_R1_MAP_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_MAP_INPUT_ERROR');process.exitCode=1;}}
