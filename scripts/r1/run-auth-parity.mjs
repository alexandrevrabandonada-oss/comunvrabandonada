// Run inside a fresh disposable Linux checkout, with egress denied except loopback.
// Start the intended built runtime separately on 127.0.0.1:3017 using local-only env.
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {APP, assertAnonymousRedirect, validateReport} from './local-boundary.mjs';
import {stackEnvironment, readR1Stack, r1TestEnvironment} from './stack-context.mjs';
const stop=(id)=>{throw new Error(`COMUN_R1_${id}`)};

function reportPlaywrightFailure(reportPath, child) {
  let report;
  try { report = JSON.parse(readFileSync(reportPath, 'utf8')); } catch {}
  const locations = new Set();
  const classes = new Set();
  const allowedFiles = new Set(['my-area-private.spec.ts','global-setup.mjs','global-teardown.mjs','local-fixtures.mjs','comun-local-env.mjs','local-environment.mjs']);
  const classify = text => {
    if (typeof text !== 'string') return;
    for (const kind of ['ERR_REQUIRE_ESM','MODULE_NOT_FOUND','COMUN_LOCAL_STATUS_RETRY_FAILED','COMUN_SUPABASE_LOCAL_STATUS_INVALID_OUTPUT','COMUN_SUPABASE_LOCAL_STATUS_NON_TRANSIENT_FAILURE','COMUN_P2_DISPOSABLE_LOCAL_ONLY_REQUIRED','COMUN_P2_LOCAL_PERSONAS_MISSING','COMUN_P2_LOCAL_SERVICE_KEY_REQUIRED','ECONNREFUSED','ENOSPC','EACCES','ETIMEDOUT']) {
      if (text.includes(kind)) classes.add(kind);
    }
    if (/Executable doesn't exist|library .* cannot open shared object file|Host system is missing dependencies/i.test(text)) classes.add('BROWSER_PREREQUISITE');
    if (/no tests found/i.test(text)) classes.add('NO_TESTS_FOUND');
    if (/expect\(.*\)\.(?:toHaveURL|toHaveCount|toBeVisible|toContainText|toHaveAttribute|toBe)\b/i.test(text)) classes.add('ASSERTION_FAILED');
    for (const m of text.matchAll(/\b(P2_LOCAL_[A-Z_]+_FAILED|COMUN_P2_(?:ACTION|PAUTA)_CLEANUP_FAILED)\b/g)) classes.add(m[1]);
    for (const m of text.matchAll(/([\w.-]+\.(?:mjs|ts)):(\d{1,5}):\d{1,5}/g)) {
      if (allowedFiles.has(m[1])) locations.add(`${m[1]}:${m[2]}`);
    }
  };
  const collect = error => {
    classify(error?.message);
    classify(error?.stack);
    const location = error?.location;
    const file = typeof location?.file === 'string' ? location.file.split(/[\\/]/).at(-1) : '';
    if (allowedFiles.has(file) && Number.isInteger(location.line) && location.line > 0) locations.add(`${file}:${location.line}`);
  };
  const visit = suite => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) for (const result of test.results ?? []) {
      collect(result.error);
      for (const error of result.errors ?? []) collect(error);
      for (const output of result.stderr ?? []) classify(output.text);
    }
    for (const nested of suite.suites ?? []) visit(nested);
  };
  for (const error of report?.errors ?? []) collect(error);
  for (const suite of report?.suites ?? []) visit(suite);
  classify(child.stderr);
  classify(child.error?.code);
  console.error(JSON.stringify({state:'LOCAL_PLAYWRIGHT_DIAGNOSTIC',reportPresent:!!report,exit:child.status,classes:[...classes].sort(),locations:[...locations].sort().slice(0,20)}));
}
let tmp;
try {
  const [runtime, expectedSha] = process.argv.slice(2);
  if (process.platform !== 'linux' || process.env.COMUN_R1_DISPOSABLE !== '1') stop('DISPOSABLE_LINUX_REQUIRED');
  if (!['next','workerd'].includes(runtime) || !/^[a-f0-9]{40}$/.test(expectedSha??'')) stop('ARGS_RUNTIME_SHA_REQUIRED');
  const clean=stackEnvironment(process.env);
  const git=(args)=>spawnSync('git',args,{encoding:'utf8',env:clean,timeout:10000});
  const head=git(['rev-parse','HEAD']);
  if(head.status!==0||head.stdout.trim()!==expectedSha) stop('HEAD_MISMATCH');
  // Require tracked sources clean. The runner is supplied as an overlay or a commit.
  if(git(['diff','--quiet','HEAD','--']).status!==0) stop('TRACKED_DIFF');
  if(readdirSync('.').some(n=>/^(?:\.env|\.dev\.vars)(?:$|\.)/.test(n)&&!/(?:\.example|\.sample|\.template)$/.test(n))) stop('ENV_FILE_PRESENT');
  if(existsSync('.local/comun-community')) stop('FIXTURE_RESIDUE');
  const stack=readR1Stack(process.env);
  const target=APP+'/comun/minha-participacao?secao=tarefas&experiencia=app-v2';
  const response=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  assertAnonymousRedirect(response.status,response.headers.get('location'));
  await response.body?.cancel();
  tmp=mkdtempSync(join(tmpdir(),'comun-r1-auth-'));
  const reportPath=join(tmp,'report.json');
  const env={...r1TestEnvironment(stack),COMUN_R1_REPORT_PATH:reportPath};
  // The established fixture helper uses the pinned CLI directly in GitHub Actions.
  // Retain only this literal CI marker, not the runner token or other CI variables.
  if (process.env.GITHUB_ACTIONS === 'true') env.GITHUB_ACTIONS='true';
  const res=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','-c','playwright.r1-auth.config.ts','--grep','@p2-authenticated'],{env,encoding:'utf8',stdio:['ignore','ignore','pipe'],timeout:360000,maxBuffer:1024*1024});
  if(res.status!==0) {
    reportPlaywrightFailure(reportPath, res);
    stop(res.error?.code==='ETIMEDOUT'?'TEST_TIMEOUT':'PLAYWRIGHT_FAILED');
  }
  if(!existsSync(reportPath)) stop('REPORT_MISSING');
  const result=validateReport(JSON.parse(readFileSync(reportPath,'utf8')));
  if(existsSync('.local/comun-community')) stop('FIXTURE_RESIDUE_AFTER');
  if(git(['rev-parse','HEAD']).stdout?.trim()!==expectedSha||git(['diff','--quiet','HEAD','--']).status!==0) stop('SOURCE_CHANGED');
  console.log(JSON.stringify({state:'LOCAL_JOURNEY_PASS',runtimeClaim:runtime,stackBackend:stack.backend,sourceSha:expectedSha,...result,anonymousRedirect:'PASS',note:'Runtime process/build provenance and DB cleanup must be independently recorded; no remote or human certification.'}));
} catch(e) {
  // Never echo raw DB URLs, CLI output, JSON reporter, cookies, or browser errors.
  const code=typeof e.message==='string'&&/^COMUN_R1_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_EXECUTION_ERROR';
  console.error(code); process.exitCode=1;
} finally { if(tmp) rmSync(tmp,{recursive:true,force:true}); }
