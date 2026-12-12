// Read-only, disposable loopback probe. Never logs keys, response bodies or DB URLs.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { localHttp, parseLocalStatus, cleanEnvironment } from './local-boundary.mjs';
import { setTimeout as sleep } from 'node:timers/promises';

const fail = code => { throw new Error(`COMUN_R1_${code}`); };
export const checks = Object.freeze([
  { name: 'auth', path: '/auth/v1/health', role: 'anon', shape: 'object' },
  { name: 'rest', path: '/rest/v1/comun_collective_actions?select=id&limit=0', role: 'anon', shape: 'empty_array' },
  { name: 'storage', path: '/storage/v1/bucket', role: 'service', shape: 'array' },
]);
export async function probeServices(status, { fetcher = fetch, timeoutMs = 4000 } = {}) {
  const origin = localHttp(status.API_URL);
  if (!status.ANON_KEY || !status.SERVICE_ROLE_KEY || status.ANON_KEY === status.SERVICE_ROLE_KEY) fail('READINESS_KEYS');
  return Promise.all(checks.map(async check => {
    const key = check.role === 'service' ? status.SERVICE_ROLE_KEY : status.ANON_KEY;
    try {
      const response = await fetcher(new URL(check.path, origin), {
        method: 'GET', redirect: 'manual', cache: 'no-store',
        headers: { apikey: key, authorization: `Bearer ${key}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const http = response.status;
      if (http !== 200) {
        await response.body?.cancel().catch(() => {});
        return { service: check.name, http, state: http === 429 || http >= 500 ? 'RETRYABLE' : 'BLOCKED' };
      }
      let body;
      try { body = await response.json(); }
      catch { return {service:check.name,http,state:'BLOCKED',reason:'INVALID_JSON'}; }
      const valid = check.shape === 'object' ? !!body && typeof body === 'object' && !Array.isArray(body)
        : Array.isArray(body) && (check.shape !== 'empty_array' || body.length === 0);
      return valid ? { service:check.name,http,state:'PASS' }
        : { service:check.name,http,state:'BLOCKED',reason:'UNEXPECTED_RESPONSE_SHAPE' };
    } catch { return {service:check.name,http:null,state:'RETRYABLE',reason:'NETWORK_OR_TIMEOUT'}; }
  }));
}
export async function waitForServices(status, { attempts = 8, intervalMs = 3000, probe = probeServices, pause = sleep } = {}) {
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 12 || !Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 5000) fail('READINESS_BUDGET');
  const history = [];
  for (let n=1; n<=attempts; n++) {
    const services = await probe(status);
    history.push({ attempt:n, services });
    if (services.length !== 3 || checks.some(check => services.filter(s => s.service === check.name).length !== 1)) fail('READINESS_INCOMPLETE');
    if (services.every(s => s.state === 'PASS')) return {state:'LOCAL_SERVICES_READY', history};
    if (services.some(s => s.state === 'BLOCKED')) return {state:'LOCAL_SERVICES_BLOCKED',history};
    if (n < attempts) await pause(intervalMs);
  }
  return {state:'LOCAL_SERVICES_TIMEOUT',history};
}
async function main() {
  if (process.platform !== 'linux' || process.env.COMUN_R1_DISPOSABLE !== '1') fail('DISPOSABLE_LINUX_REQUIRED');
  const env = cleanEnvironment(process.env);
  const docker = spawnSync('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{env,encoding:'utf8',timeout:15000});
  if(docker.status!==0||!/^unix:\/\/\//.test(docker.stdout.trim())) fail('DOCKER_CONTEXT_NOT_LOCAL');
  const result = spawnSync('supabase',['status','-o','env'],{env,encoding:'utf8',timeout:30000});
  if (result.status!==0) fail('SUPABASE_LOCAL_STATUS_FAILED');
  const report = await waitForServices(parseLocalStatus(result.stdout));
  console.log(JSON.stringify(report));
  if (report.state !== 'LOCAL_SERVICES_READY') process.exitCode=1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(); } catch(e) {
    console.error(/^COMUN_R1_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_READINESS_ERROR'); process.exitCode=1;
  }
}
