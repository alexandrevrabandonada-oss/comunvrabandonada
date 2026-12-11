// Strict disposable-only gate. No provider calls; no credential values in errors.
export const APP = 'http://127.0.0.1:3017';
const fail = (id) => { throw new Error(`COMUN_R1_${id}`); };
export function localHttp(value) {
  if (typeof value !== 'string' || !/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]{0,4}\/?$/.test(value)) fail('HTTP_NOT_LOOPBACK');
  const u = new URL(value);
  if (!u.port || u.username || u.password || u.search || u.hash || u.pathname !== '/') fail('HTTP_INVALID');
  return u.origin;
}
export function localPostgres(value) {
  if (typeof value !== 'string' || !/^postgres(?:ql)?:\/\/[^\s@/?#]+@(?:127\.0\.0\.1|localhost):[1-9][0-9]{0,4}\/postgres$/.test(value)) fail('DB_NOT_LOOPBACK');
  const u = new URL(value);
  if (!u.port || !u.username || !u.password || u.pathname !== '/postgres' || u.search || u.hash) fail('DB_INVALID');
  return value;
}
export function parseLocalStatus(raw) {
  const result = {};
  for (const line of String(raw).split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)="([^"\r\n]*)"$/);
    if (!m) continue;
    if (Object.hasOwn(result, m[1])) fail('STATUS_DUPLICATE');
    result[m[1]] = m[2];
  }
  localHttp(result.API_URL); localPostgres(result.DB_URL);
  for (const key of ['ANON_KEY','SERVICE_ROLE_KEY']) if (!result[key] || /\s/.test(result[key])) fail('STATUS_KEY_MISSING');
  if (result.ANON_KEY === result.SERVICE_ROLE_KEY) fail('STATUS_KEYS_EQUAL');
  return result;
}
export function cleanEnvironment(source) {
  const result = {};
  for (const key of ['PATH','HOME','USER','LOGNAME','LANG','LC_ALL','TZ','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME','PLAYWRIGHT_BROWSERS_PATH','DOCKER_HOST','DOCKER_CONTEXT']) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  // A remote Docker daemon would defeat the disposable local boundary.
  if (result.DOCKER_HOST && !/^unix:\/\/\//.test(result.DOCKER_HOST)) fail('DOCKER_NOT_LOCAL');
  if (result.DOCKER_CONTEXT && !['default','desktop-linux'].includes(result.DOCKER_CONTEXT)) fail('DOCKER_CONTEXT_UNVERIFIED');
  return {...result, CI:'true', DO_NOT_TRACK:'1', SUPABASE_DISABLE_TELEMETRY:'1'};
}
export function testEnvironment(status, inherited) {
  return {...cleanEnvironment(inherited), ALLOW_LOCAL_TESTS:'true', VERCEL_ENV:'development', COMUN_BASE_URL:APP, NEXT_PUBLIC_SITE_URL:APP,
    NEXT_PUBLIC_SUPABASE_URL:localHttp(status.API_URL), NEXT_PUBLIC_SUPABASE_ANON_KEY:status.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY:status.SERVICE_ROLE_KEY,
    COMUN_COLLECTIVE_ACTIONS_DATABASE_URL:localPostgres(status.DB_URL), COMUN_SIDEWALK_OPERATIONAL_DATABASE_URL:status.DB_URL,
    PR23_DATABASE_URL:status.DB_URL, SUPABASE_PROJECT_REF:'LOCAL_VALIDATION', PR23_ALLOWED_PROJECT_REFS:'LOCAL_VALIDATION',
    MEDIA_STORAGE_PROVIDER:'supabase-local', COMUN_TERRITORY_CATALOG_LOCAL:'enabled', COMUN_COLLECTIVE_ACTIONS_V1:'enabled',
    COMUN_GOOGLE_AUTH_ENABLED:'disabled', COMUN_TERRITORY_PROFILE_ENABLED:'disabled', COMMUNITY_REGISTRATION_MODE:'closed', COMUN_COLLECTIVE_ACTIONS_PREVIEW_FIXTURES:'disabled', PLAYWRIGHT_SKIP_WEBSERVER:'1'};
}
export function assertAnonymousRedirect(status, location) {
  if (![302,303,307,308].includes(status) || typeof location !== 'string') fail('ANON_REDIRECT_MISSING');
  const u = new URL(location, APP);
  if (u.origin !== APP || u.username || u.password || u.pathname !== '/comun/entrar') fail('ANON_REDIRECT_WRONG');
  const ret = u.searchParams.get('returnTo');
  if (!ret?.startsWith('/') || ret.startsWith('//')) fail('ANON_RETURN_MISSING');
  const target = new URL(ret, APP);
  if (target.origin !== APP || target.pathname !== '/comun/minha-participacao' || target.searchParams.get('secao') !== 'tarefas') fail('ANON_RETURN_WRONG');
}
export function validateReport(report) {
  const wanted = new Set(['390x844','1366x768']); const seen = new Set();
  if (!report || report.errors?.length || report.stats?.expected !== 2 || report.stats?.unexpected !== 0 || report.stats?.flaky !== 0 || report.stats?.skipped !== 0) fail('REPORT_COUNTS');
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      if (!spec.title?.includes('@p2-authenticated')) fail('REPORT_WRONG_TEST');
      for (const test of spec.tests ?? []) {
        if (!wanted.has(test.projectName) || seen.has(test.projectName) || test.status !== 'expected' || test.expectedStatus !== 'passed' || test.results?.length !== 1 || test.results[0].status !== 'passed') fail('REPORT_NOT_PASS');
        seen.add(test.projectName);
      }
    }
    for (const nested of suite.suites ?? []) visit(nested);
  }
  for (const suite of report.suites ?? []) visit(suite);
  if (seen.size !== 2) fail('REPORT_INCOMPLETE');
  return {passed:2, projects:[...seen].sort()};
}
