import { defineConfig } from "@playwright/test";

// Sample project the stub agent runs. Uses the installed Google Chrome (no browser download).
export default defineConfig({
  testDir: ".",
  timeout: 30_000,
  projects: [{ name: "chromium", use: { channel: "chrome", viewport: { width: 640, height: 400 } } }],
});
