import vinextWorker from "vinext/server/fetch-handler";

const mapPath = "/maps/volta-redonda/volta-redonda.pmtiles";
const objectKey = "volta-redonda.pmtiles";

export default {
  async fetch(request, env, context) {
    const range = request.headers.get("Range") ?? "";
    const requested = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/.exec(range);
    if (
      request.method !== "GET" ||
      new URL(request.url).pathname !== mapPath ||
      !requested ||
      request.headers.has("If-Range")
    ) {
      return vinextWorker.fetch(request, env, context);
    }

    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, noarchive",
    });
    try {
      const file = await env.PUBLIC_MAP.get(objectKey, { range: request.headers });
      if (!file) return new Response(null, { status: 503, headers });
      const interval = file.range as { offset?: number; length?: number } | undefined;
      const [, start, end, suffix] = requested;
      const first = suffix === undefined ? Number(start) : Math.max(0, file.size - Number(suffix));
      const last = end ? Math.min(Number(end), file.size - 1) : file.size - 1;
      if (first > last) {
        await file.body.cancel();
        headers.set("Content-Range", "bytes */" + file.size);
        return new Response(null, { status: 416, headers });
      }

      // Accept only the resolved interval. The emulator may return the whole
      // object when a requested interval cannot be resolved.
      if (!interval || interval.offset !== first || interval.length !== last - first + 1) {
        await file.body.cancel();
        return new Response(null, { status: 503, headers });
      }
      const { offset, length } = interval;
      file.writeHttpMetadata(headers);
      headers.set("ETag", file.httpEtag);
      headers.set("Content-Length", String(length));
      headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${file.size}`);
      return new Response(file.body, { status: 206, headers });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.endsWith("(10039)")) throw error;
      const file = await env.PUBLIC_MAP.head(objectKey);
      if (!file) return new Response(null, { status: 503, headers });
      headers.set("Content-Range", `bytes */${file.size}`);
      return new Response(null, { status: 416, headers });
    }
  },
} satisfies ExportedHandler<{ PUBLIC_MAP: R2Bucket }>;
