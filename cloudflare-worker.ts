import vinextWorker from "vinext/server/fetch-handler";
import { PUBLIC_MAP_PATH, servePublicMap } from "./lib/r1-public-map";

export default {
  async fetch(request, env, context) {
    if (new URL(request.url).pathname === PUBLIC_MAP_PATH) {
      return servePublicMap(request, env.PUBLIC_MAP);
    }
    return vinextWorker.fetch(request, env, context);
  },
} satisfies ExportedHandler<{ PUBLIC_MAP: R2Bucket }>;
