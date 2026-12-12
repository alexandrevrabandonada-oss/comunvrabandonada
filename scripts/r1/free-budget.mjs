// R1: local inventory and conservative feasibility assessment. No network or cloud writes.
import { readdirSync, lstatSync, realpathSync, readFileSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
export const LIMITS=Object.freeze({workerBytes:64*1024**2,assets:20000,assetBytes:25*1024**2,requestsDay:100000,cpuMs:10,subrequests:50,memoryBytes:128*1024**2,startupMs:1000,r2GBMonth:10,r2A:1000000,r2B:10000000,imagesUnique:5000});
// Proposed engineering margin, not a Cloudflare plan rule.
export const MARGIN=0.8;
const fail=(s)=>{throw new Error(`COMUN_R1_FREE_${s}`)};
const num=(v)=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function inventory(root){
  const base=resolve(root);
  if(!lstatSync(base).isDirectory()||realpathSync(base)!==base)fail('DIRECTORY_REQUIRED');
  let count=0,bytes=0,maxBytes=0; const large=[];
  const hash=createHash('sha256');
  function visit(dir){
    for(const e of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
      const p=join(dir,e.name),s=lstatSync(p);
      if(s.isSymbolicLink())fail('SYMLINK_REFUSED');
      if(s.isDirectory()){visit(p);continue;}
      if(!s.isFile())fail('NONREGULAR_FILE');
      count++; bytes+=s.size; maxBytes=Math.max(maxBytes,s.size);
      const name=relative(base,p).split(sep).join('/');
      if(/(^|\/)(\.env(?:\.|$)|\.dev\.vars(?:\.|$)|\.git(?:\/|$)|.*\.pem$|.*\.key$)/i.test(name))fail('SENSITIVE_FILENAME');
      // Content is hashed, never emitted. Includes all files, not just JS.
      hash.update(JSON.stringify([name,s.size,createHash('sha256').update(readFileSync(p)).digest('hex')])+'\n');
      if(s.size>LIMITS.assetBytes)large.push({path:name,bytes:s.size});
    }
  }
  visit(base);if(!count)fail('EMPTY_DIRECTORY');
  return {count,bytes,maxBytes,large,manifestSha256:hash.digest('hex')};
}
// Missing evidence is NOT zero. Observed and forecast are distinct.
export function assess(input){
  if(!input||typeof input!=='object'||!/^[a-f0-9]{40}$/.test(input.sha??''))fail('SHA_REQUIRED');
  const checks=[];
  function check(key,value,limit,kind,margin=true){
    const state=!num(value)?'PENDING':value>limit?'EXCEEDS_LIMIT':margin&&value>limit*MARGIN?'MARGIN_LOW':'WITHIN_LIMIT';
    checks.push({key,value:num(value)?value:null,limit,kind,state});
  }
  const i=input.inventory??{},m=input.measurements??{},f=input.forecast??{},a=input.account??{};
  check('bundleBytes',i.workerBytes,LIMITS.workerBytes,'LOCAL_INVENTORY',false);
  check('assetCount',i.assets,LIMITS.assets,'LOCAL_INVENTORY',false);
  check('largestAssetBytes',i.assetBytes,LIMITS.assetBytes,'LOCAL_INVENTORY',false);
  // These measurements must be attributed to the same deployed SHA, not inferred from HTTP wall time.
  const real=m.source==='cloudflare-runtime'&&m.sha===input.sha&&typeof m.evidenceId==='string'&&m.evidenceId.length>0;
  const obs=(k)=>real?m[k]:undefined;
  check('observedCpuMaxMs',obs('cpuMsMax'),LIMITS.cpuMs,'PROVIDER_SAMPLE');
  check('observedSubrequestsMax',obs('subrequestsMax'),LIMITS.subrequests,'PROVIDER_SAMPLE');
  check('observedMemoryMaxBytes',obs('memoryBytesMax'),LIMITS.memoryBytes,'PROVIDER_SAMPLE');
  check('observedStartupMs',obs('startupMs'),LIMITS.startupMs,'PROVIDER_SAMPLE');
  const acct=a.source==='cloudflare-account'&&typeof a.evidenceId==='string'&&a.evidenceId.length>0&&a.workersPlan==='free';
  // All forecasts include other projects' consumption or remain pending.
  for(const [key,limit] of [['requestsDay',LIMITS.requestsDay],['r2GBMonth',LIMITS.r2GBMonth],['r2A',LIMITS.r2A],['r2B',LIMITS.r2B],['imagesUnique',LIMITS.imagesUnique]]){
    const projected=acct&&num(a[key])&&num(f[key])?a[key]+f[key]:undefined;
    check(key+'TotalProjected',projected,limit,'ACCOUNT_PLUS_FORECAST');
  }
  const quality=['map','cache','image','seo'].map(key=>({key,state:input.parity?.[key]==='PASS'?'PASS':input.parity?.[key]==='FAIL'?'FAIL':'PENDING'}));
  const sampled=real&&Number.isSafeInteger(m.samples)&&m.samples>0&&m.resourceErrors===0;
  const verdict=checks.some(c=>c.state==='EXCEEDS_LIMIT')||quality.some(c=>c.state==='FAIL')||(real&&num(m.resourceErrors)&&m.resourceErrors>0)?'NO_GO':checks.some(c=>c.state==='PENDING')||quality.some(c=>c.state==='PENDING')||!sampled?'PENDING':checks.some(c=>c.state==='MARGIN_LOW')?'REVIEW_MARGIN':'CANDIDATE_WITHIN_SAMPLED_BUDGET';
  return {sha:input.sha,verdict,checks,quality,providerSample:sampled,notes:['Amostras não certificam todos os tráfegos.','Margem operacional proposta de 20%, não limite oficial.','Nenhum resultado autoriza deploy ou gasto.']};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const [mode,...args]=process.argv.slice(2);
    if(mode==='inventory'&&args.length===2){const [w,a]=args.map(inventory);console.log(JSON.stringify({workerBytes:w.bytes,assets:a.count,assetBytes:a.maxBytes,worker:w,staticAssets:a},null,2));}
    else if(mode==='assess'&&args.length===1){const r=assess(JSON.parse(readFileSync(args[0],'utf8')));console.log(JSON.stringify(r,null,2));if(r.verdict!=='CANDIDATE_WITHIN_SAMPLED_BUDGET')process.exitCode=2;}
    else fail('ARGUMENTS');
  }catch(e){console.error(/^COMUN_R1_FREE_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_FREE_INPUT_ERROR');process.exitCode=1;}
}
