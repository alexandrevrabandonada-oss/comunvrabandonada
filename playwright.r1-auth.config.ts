import { defineConfig } from "@playwright/test";
import original from "./playwright.comun-community-experience.config";
// Keep the established #585 fixture lifecycle and assertions; no duplicate journey.
export default defineConfig({
  ...original,
  testMatch: "my-area-private.spec.ts",
  projects: original.projects?.filter((project) => ["390x844", "1366x768"].includes(project.name ?? "")),
  webServer: undefined,
  workers: 1,
  retries: 0,
  use: { ...original.use, baseURL: "http://127.0.0.1:3017", trace: "off", screenshot: "off", video: "off" },
  reporter: [["json", { outputFile: process.env.COMUN_R1_REPORT_PATH }]],
});
