import { expect, test } from "@playwright/test";
import { appHtml } from "./page";
import { qaTag } from "./qa";

// Record a video of these tests, so the run shows a playable recording alongside screenshots.
test.use({ video: "on" });

// Screenshot-comparison case: the console compares screenshot.png with its approved baseline.
// The clock changes every run, so it is masked, as Synapse masks data-driven values.
test("home page renders", { tag: "@visual" }, async ({ page }, testInfo) => {
  qaTag("HM-001");
  await page.setContent(appHtml());
  const shot = await page.screenshot({ mask: [page.locator("#clock")] });
  await testInfo.attach("screenshot.png", { body: shot, contentType: "image/png" });
});

test("footer has links", async ({ page }, testInfo) => {
  qaTag("HM-002");
  await page.setContent(appHtml());
  console.log("site under test:", process.env.BASE_URL ?? "(none)");
  console.log("footer links:", await page.locator("footer a").count());
  await expect(page.locator("footer a")).toHaveCount(2);
  await testInfo.attach("footer.png", { body: await page.screenshot(), contentType: "image/png" });
});
