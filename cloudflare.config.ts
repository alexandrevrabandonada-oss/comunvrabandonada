import { bindings, defineConfig, defineWorker } from "cf/config";

function disposableBindings() {
  if (process.env.COMUN_R1_WORKERD_LOCAL !== "1") return {};

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const database = process.env.COMUN_COLLECTIVE_ACTIONS_DATABASE_URL ?? "";
  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    process.env.GITHUB_REPOSITORY !== "alexandrevrabandonada-oss/comunvrabandonada" ||
    process.env.GITHUB_REF !== "refs/heads/comun-r1-lab-20261212" ||
    process.env.COMUN_R1_DISPOSABLE !== "1" ||
    process.env.ALLOW_LOCAL_TESTS !== "true" ||
    process.env.VERCEL_ENV !== "development" ||
    process.env.COMUN_BASE_URL !== "http://127.0.0.1:3017" ||
    !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(url) ||
    !/^postgres(?:ql)?:\/\/[^@]+@(?:localhost|127\.0\.0\.1):\d{1,5}\/postgres$/.test(database)
  ) {
    throw new Error("COMUN_R1_WORKERD_LOCAL_BOUNDARY");
  }

  const names = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "COMUN_COLLECTIVE_ACTIONS_DATABASE_URL",
    "COMUN_COLLECTIVE_ACTIONS_V1",
    "COMUN_GOOGLE_AUTH_ENABLED",
    "COMUN_TERRITORY_PROFILE_ENABLED",
    "COMMUNITY_REGISTRATION_MODE",
    "COMUN_COLLECTIVE_ACTIONS_PREVIEW_FIXTURES",
    "VERCEL_ENV",
  ];
  return Object.fromEntries(names.map((name) => {
    const value = process.env[name];
    if (!value) throw new Error("COMUN_R1_WORKERD_LOCAL_BINDING_MISSING");
    return [name, bindings.text(value)];
  }));
}


export default defineConfig({
  worker: defineWorker({
    name: "comun-r1-local",
    entrypoint: "./cloudflare-worker.ts",
    compatibilityDate: "2026-12-11",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ...disposableBindings(),
      ASSETS: bindings.assets(),
      PUBLIC_MAP: bindings.r2({ name: "comun-r1-map-local" }),
    },
  }),
});
