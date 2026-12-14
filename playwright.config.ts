import { defineConfig, devices } from "@playwright/test";

function siteBasePath(): string {
  const configured = process.env.SITE_BASE
    ?? (process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REPOSITORY
      ? `/${process.env.GITHUB_REPOSITORY.split("/")[1]}/`
      : "/");
  const normalized = configured.startsWith("/") ? configured : `/${configured}`;
  return normalized.endsWith("/") ? normalized : `${normalized}/`;
}

const basePath = siteBasePath();
// `LAYOUT=2` runs the same specs with the books laid out as a project (project.md, books/book_001/…) by the seeding helpers of e2e/helpers (layout-seed.ts):
// its project is named `layout2`. The specs for it are the list of e2e/layout2.json (`node scripts/e2e-layout2.mjs`); it is not part of the required shards.
const layout2 = process.env.LAYOUT === "2";

export default defineConfig({
  testDir: ".",
  testMatch: "e2e/**/*.spec.ts",
  testIgnore: "src/narrarium-site/test-browser/**",
  // A stray test.only must never shrink a run of the checks to one test (mandate 2 §26): on CI it fails the run.
  forbidOnly: !!process.env.CI,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:4173${basePath}`,
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run preview -w narrarium-site -- --host 127.0.0.1 --port 4173 --outDir dist-e2e",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
  },
  projects: [
    {
      name: layout2 ? "layout2" : "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
