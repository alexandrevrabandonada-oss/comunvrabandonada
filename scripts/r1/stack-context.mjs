// R1-only adapter. Native is an explicit experimental laboratory lane, not a
// fallback that bypasses the disposable boundary or a change to production.
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { cleanEnvironment, localHttp, localPostgres, parseLocalStatus, testEnvironment } from './local-boundary.mjs';

export const NATIVE_CLI_VERSION = '2.121.0';
const fail = code => { throw new Error(`COMUN_R1_${code}`); };
const fields = ['API_URL','DB_URL','ANON_KEY','SERVICE_ROLE_KEY'];
export function backendOf(source) {
  const backend = source.COMUN_R1_STACK_BACKEND ?? 'docker';
  if (!['docker','native'].includes(backend)) fail('STACK_BACKEND_INVALID');
  return backend;
}
export function stackEnvironment(source, { platform = process.platform, uid = process.getuid?.(), stat = lstatSync, canonical = realpathSync } = {}) {
  const backend = backendOf(source);
  if (platform !== 'linux' || source.COMUN_R1_DISPOSABLE !== '1') fail('DISPOSABLE_LINUX_REQUIRED');
  const clean = cleanEnvironment(source);
  if (backend === 'docker') return clean;
  // Use a private home owned by a non-root user in an independent Linux lab.
  // This check does not prove network or process isolation: provision it outside.
  const home = source.COMUN_R1_NATIVE_HOME;
  const id = source.COMUN_R1_NATIVE_STACK_ID;
  if (!Number.isInteger(uid) || uid === 0) fail('NATIVE_NONROOT_REQUIRED');
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(id)) fail('NATIVE_STACK_ID_REQUIRED');
  if (typeof home !== 'string' || !isAbsolute(home) || !/^comun-r1-native-[a-zA-Z0-9_-]{6,80}$/.test(basename(home))) fail('NATIVE_PRIVATE_HOME_REQUIRED');
  try {
    const meta = stat(home);
    if (!meta.isDirectory() || meta.isSymbolicLink() || meta.uid !== uid || (meta.mode & 0o777) !== 0o700 || canonical(home) !== home) fail('NATIVE_PRIVATE_HOME_INVALID');
    // Refuse any separate existing state dir reached by symlink or nonprivate mode.
    for (const name of ['.supabase','.cache','.config']) {
      const statePath = join(home,name);
      let state;
      try { state = stat(statePath); }
      catch (error) { if (name !== '.supabase' && error.code === 'ENOENT') continue; throw error; }
      if (!state.isDirectory() || state.isSymbolicLink() || state.uid !== uid || (state.mode & 0o077) !== 0 || canonical(statePath) !== statePath) fail('NATIVE_PRIVATE_HOME_INVALID');
    }
  } catch { fail('NATIVE_PRIVATE_HOME_INVALID'); }
  for (const k of ['DOCKER_HOST','DOCKER_CONTEXT','XDG_CACHE_HOME','XDG_CONFIG_HOME']) delete clean[k];
  return {...clean, HOME:home, XDG_CACHE_HOME:join(home,'.cache'), XDG_CONFIG_HOME:join(home,'.config'), SUPABASE_HOME:join(home,'.supabase'), SUPABASE_EXPERIMENTAL_STACK:'1', COMUN_R1_STACK_BACKEND:'native', COMUN_R1_DISPOSABLE:'1', COMUN_R1_NATIVE_HOME:home, COMUN_R1_NATIVE_STACK_ID:id};
}

// Parse only documented fields. No fallback to an arbitrary environment, legacy
// status, another stack or Docker if an experimental CLI changes its JSON shape.
export function parseNativeStatus(raw, expectedId) {
  let value;
  try { value=JSON.parse(raw); } catch { fail('NATIVE_STATUS_JSON_INVALID'); }
  if (typeof expectedId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(expectedId) || !value || value.runtime !== 'native' || value.id !== expectedId) fail('NATIVE_STACK_IDENTITY_MISMATCH');
  if (!value.env || typeof value.env !== 'object' || Array.isArray(value.env)) fail('NATIVE_STATUS_ENV_INVALID');
  const entries = fields.map(k => {
    const v=value.env[k];
    if (typeof v !== 'string' || !v || /["\\\r\n\u0000-\u001f]/.test(v)) fail('NATIVE_STATUS_ENV_INVALID');
    return `${k}="${v}"`;
  });
  const status=parseLocalStatus(entries.join('\n'));
  return {...status, API_URL:localHttp(status.API_URL)};
}
export function asLegacyStatusText(status) {
  // The fixture helper already parses quoted KEY=value output. Convert in memory.
  return fields.map(k => `${k}="${status[k]}"`).join('\n')+'\n';
}
export function assertInheritedMatches(status, source) {
  const expected={NEXT_PUBLIC_SUPABASE_URL:status.API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY:status.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY:status.SERVICE_ROLE_KEY, COMUN_COLLECTIVE_ACTIONS_DATABASE_URL:status.DB_URL, COMUN_SIDEWALK_OPERATIONAL_DATABASE_URL:status.DB_URL, PR23_DATABASE_URL:status.DB_URL};
  for (const [k,v] of Object.entries(expected)) {
    if (source[k] !== undefined && source[k] !== v) fail('NATIVE_FIXTURE_ENV_MISMATCH');
  }
}
export function readR1Stack(source=process.env, {invoke=spawnSync, environment=stackEnvironment}={}) {
  const backend=backendOf(source);
  const env=environment(source);
  const cmd=(name,args,timeout=15000)=>invoke(name,args,{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout,maxBuffer:1024*1024});
  if (backend==='native') {
    const version=cmd('supabase',['--version']);
    if (version.status!==0 || version.stdout?.trim()!==NATIVE_CLI_VERSION) fail('NATIVE_CLI_VERSION_MISMATCH');
    const result=cmd('supabase',['stack','status','--output-format','json'],30000);
    if (result.status!==0) fail('NATIVE_STATUS_FAILED');
    const status=parseNativeStatus(result.stdout,env.COMUN_R1_NATIVE_STACK_ID);
    assertInheritedMatches(status,source);
    return {backend,status,env};
  }
  const docker=cmd('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  if (docker.status!==0 || !/^unix:\/\/\//.test(docker.stdout?.trim()??'')) fail('DOCKER_CONTEXT_NOT_LOCAL');
  const result=cmd('supabase',['status','-o','env'],30000);
  if (result.status!==0) fail('SUPABASE_LOCAL_STATUS_FAILED');
  return {backend,status:parseLocalStatus(result.stdout),env};
}
export function r1TestEnvironment(stack) {
  const env=testEnvironment(stack.status,stack.env);
  if (stack.backend==='native') {
    // testEnvironment strips nonallowlisted variables, including the native
    // adapter's provenance. Add back only these already checked values.
    for (const k of ['SUPABASE_HOME','SUPABASE_EXPERIMENTAL_STACK','COMUN_R1_STACK_BACKEND','COMUN_R1_DISPOSABLE','COMUN_R1_NATIVE_HOME','COMUN_R1_NATIVE_STACK_ID']) env[k]=stack.env[k];
  }
  return env;
}
