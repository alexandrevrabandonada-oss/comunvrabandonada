import vinextWorker from "vinext/server/fetch-handler";

const mapPath = "/maps/volta-redonda/volta-redonda.pmtiles";
const objectKey = "volta-redonda.pmtiles";

export default {
  async fetch(request, env, context) {
    const range = request.headers.get("Range");
    if (
      request.method !== "GET" ||
      new URL(request.url).pathname !== mapPath ||
      !range || !/^bytes=(?:\d+-\d*|-\d+)$/.test(range) ||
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
      const interval = file.range;
      if (!interval || "suffix" in interval || interval.offset === undefined || interval.length === undefined) {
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
