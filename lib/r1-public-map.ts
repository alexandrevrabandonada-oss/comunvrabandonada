// One public representation. Never delegate this map's GET/HEAD to Static Assets.
export const PUBLIC_MAP_PATH = "/maps/volta-redonda/volta-redonda.pmtiles";
const key = "volta-redonda.pmtiles";
const tag = '(?:W/)?"[\\x21\\x23-\\x7e\\x80-\\xff]*"';
const list = new RegExp(`^\\s*${tag}(?:\\s*,\\s*${tag})*\\s*$`);
const tokens = new RegExp(tag, 'g');
const weak = (s: string) => s.replace(/^W\//, '');
function tagMatches(value: string, current: string, strong: boolean) {
  if (value.trim() === '*') return true;
  if (!list.test(value)) return false;
  return (value.match(tokens) ?? []).some(t => strong ? t === current : weak(t) === weak(current));
}
function seconds(value: string | null) {
  return value === null ? NaN : Math.floor(Date.parse(value) / 1000);
}
function headersFor(object?: R2Object) {
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Content-Type': 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, noarchive',
  });
  if (object) {
    headers.set('ETag', object.httpEtag);
    headers.set('Last-Modified', object.uploaded.toUTCString());
  }
  return headers;
}
function unavailable() {
  const headers = headersFor();
  headers.set('Cache-Control', 'no-store');
  return new Response(null, {status: 503, headers});
}
// Ignore malformed/multipart ranges. A valid but unsatisfiable single range
// is distinct. Clamp huge suffixes/ends; reject starts beyond the object.
function resolveRange(value: string | null, size: number) {
  const m = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/i.exec(value ?? '');
  if (!m) return null;
  const start = m[3] === undefined ? Number(m[1]) : Math.max(0, size - Number(m[3]));
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end || size === 0) return 'unsatisfiable' as const;
  return {offset: start, length: end - start + 1};
}
export async function servePublicMap(request: Request, bucket: R2Bucket) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const headers = headersFor();
    headers.set('Allow', 'GET, HEAD');
    headers.set('Cache-Control', 'no-store');
    return new Response(null, {status: 405, headers});
  }
  try {
    const head = await bucket.head(key);
    if (!head || !Number.isSafeInteger(head.size) || head.size <= 0 || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(head.httpEtag)) return unavailable();
    const headers = headersFor(head);
    const h = request.headers;
    const modified = Math.floor(head.uploaded.getTime() / 1000);
    const ifMatch = h.get('If-Match');
    const ifUnmodified = seconds(h.get('If-Unmodified-Since'));
    if ((ifMatch !== null && !tagMatches(ifMatch, head.httpEtag, true)) ||
        (ifMatch === null && Number.isFinite(ifUnmodified) && modified > ifUnmodified)) {
      headers.set('Cache-Control', 'no-store');
      return new Response(null, {status: 412, headers});
    }
    const ifNone = h.get('If-None-Match');
    const ifModified = seconds(h.get('If-Modified-Since'));
    if ((ifNone !== null && tagMatches(ifNone, head.httpEtag, false)) ||
        (ifNone === null && Number.isFinite(ifModified) && modified <= ifModified)) {
      return new Response(null, {status: 304, headers});
    }
    if (request.method === 'HEAD') {
      headers.set('Content-Length', String(head.size));
      return new Response(null, {status: 200, headers});
    }
    // Treat date-based If-Range conservatively as nonmatching: dates cannot
    // distinguish same-second replacements. Only strong ETag match gives 206.
    const ifRange = h.get('If-Range');
    const interval = ifRange !== null && ifRange !== head.httpEtag
      ? null : resolveRange(h.get('Range'), head.size);
    if (interval === 'unsatisfiable') {
      headers.set('Content-Range', `bytes */${head.size}`);
      return new Response(null, {status: 416, headers});
    }
    // Conditional R2 read binds the body to the metadata observation.
    const file = await bucket.get(key, {
      onlyIf: {etagMatches: head.etag},
      ...(interval ? {range: interval} : {}),
    });
    if (!file || !('body' in file) || !file.body) return unavailable();
    const actual = file.range as {offset?: number; length?: number} | undefined;
    if (file.httpEtag !== head.httpEtag || file.size !== head.size ||
        (interval && (!actual || actual.offset !== interval.offset || actual.length !== interval.length)) ||
        (!interval && actual && (actual.offset !== 0 || actual.length !== head.size))) {
      await file.body.cancel();
      return unavailable();
    }
    headers.set('Content-Length', String(interval?.length ?? head.size));
    if (interval) headers.set('Content-Range', `bytes ${interval.offset}-${interval.offset + interval.length - 1}/${head.size}`);
    return new Response(file.body, {status: interval ? 206 : 200, headers});
  } catch {
    // Object/provider races are retryable failures, never cacheable success.
    return unavailable();
  }
}
