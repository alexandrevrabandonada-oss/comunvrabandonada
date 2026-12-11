// Run inside a fresh disposable Linux checkout, with egress denied except loopback.
// Start the intended built runtime separately on 127.0.0.1:3017 using local-only env.
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {APP, cleanEnvironment, parseLocalStatus, testEnvironment, assertAnonymousRedirect, validateReport} from './local-boundary.mjs';
const stop=(id)=>{throw new Error(`COMUN_R1_${id}`)};
let tmp;
try {
  const [runtime, expectedSha] = process.argv.slice(2);
  if (process.platform !== 'linux' || process.env.COMUN_R1_DISPOSABLE !== '1') stop('DISPOSABLE_LINUX_REQUIRED');
  if (!['next','workerd'].includes(runtime) || !/^[a-f0-9]{40}$/.test(expectedSha??'')) stop('ARGS_RUNTIME_SHA_REQUIRED');
  const clean=cleanEnvironment(process.env);
  const git=(args)=>spawnSync('git',args,{encoding:'utf8',env:clean,timeout:10000});
  const head=git(['rev-parse','HEAD']);
  if(head.status!==0||head.stdout.trim()!==expectedSha) stop('HEAD_MISMATCH');
  // Require tracked sources clean. The runner is supplied as an overlay or a commit.
  if(git(['diff','--quiet','HEAD','--']).status!==0) stop('TRACKED_DIFF');
  if(readdirSync('.').some(n=>/^(?:\.env|\.dev\.vars)(?:$|\.)/.test(n)&&!/(?:\.example|\.sample|\.template)$/.test(n))) stop('ENV_FILE_PRESENT');
  if(existsSync('.local/comun-community')) stop('FIXTURE_RESIDUE');
  const docker=spawnSync('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{encoding:'utf8',env:clean,timeout:15000});
  if(docker.status!==0||!/^unix:\/\/\//.test(docker.stdout.trim())) stop('DOCKER_CONTEXT_NOT_LOCAL');
  const status=spawnSync('supabase',['status','-o','env'],{encoding:'utf8',env:clean,timeout:30000});
  if(status.status!==0) stop('SUPABASE_LOCAL_STATUS_FAILED');
  const local=parseLocalStatus(status.stdout);
  const target=APP+'/comun/minha-participacao?secao=tarefas&experiencia=app-v2';
  const response=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  assertAnonymousRedirect(response.status,response.headers.get('location'));
  await response.body?.cancel();
  tmp=mkdtempSync(join(tmpdir(),'comun-r1-auth-'));
  const reportPath=join(tmp,'report.json');
  const env={...testEnvironment(local,process.env),COMUN_R1_REPORT_PATH:reportPath};
  const res=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','-c','playwright.r1-auth.config.ts','--grep','@p2-authenticated'],{env,stdio:['ignore','ignore','ignore'],timeout:360000});
  if(res.status!==0) stop(res.error?.code==='ETIMEDOUT'?'TEST_TIMEOUT':'PLAYWRIGHT_FAILED');
  if(!existsSync(reportPath)) stop('REPORT_MISSING');
  const result=validateReport(JSON.parse(readFileSync(reportPath,'utf8')));
  if(existsSync('.local/comun-community')) stop('FIXTURE_RESIDUE_AFTER');
  if(git(['rev-parse','HEAD']).stdout?.trim()!==expectedSha||git(['diff','--quiet','HEAD','--']).status!==0) stop('SOURCE_CHANGED');
  console.log(JSON.stringify({state:'LOCAL_JOURNEY_PASS',runtimeClaim:runtime,sourceSha:expectedSha,...result,anonymousRedirect:'PASS',note:'Runtime process/build provenance and DB cleanup must be independently recorded; no remote or human certification.'}));
} catch(e) {
  // Never echo raw DB URLs, CLI output, JSON reporter, cookies, or browser errors.
  const code=typeof e.message==='string'&&/^COMUN_R1_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_EXECUTION_ERROR';
  console.error(code); process.exitCode=1;
} finally { if(tmp) rmSync(tmp,{recursive:true,force:true}); }
