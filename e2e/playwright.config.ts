import { defineConfig } from "@playwright/test";

// End-to-end acceptance run against `npm run dev` (wrangler dev with DEV_CONSOLE_USER set).
export default defineConfig({
  testDir: ".",
  timeout: 300_000,
  workers: 1,
  use: { baseURL: process.env.CONSOLE_URL ?? "http://127.0.0.1:8787", channel: "chrome", viewport: { width: 1280, height: 900 } },
  reporter: [["list"]],
});
