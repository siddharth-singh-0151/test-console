import { expect, test } from "@playwright/test";
import { appHtml } from "./page";
import { qaTag, verify } from "./qa";

test.describe("Login", () => {
  test("works", { tag: "@smoke" }, async ({ page }) => {
    qaTag("LG-001");
    await page.setContent(appHtml());
    await page.fill("#user", "ana");
    await page.fill("#pass", "secret");
    await page.click("#go");
    await verify("LG-001 · the welcome message shows", await page.locator("#msg").textContent(), "Welcome", page);
  });

  test("rejects a bad password", { tag: "@smoke" }, async ({ page }, testInfo) => {
    qaTag("LG-002");
    await page.setContent(appHtml());
    await page.fill("#pass", "nope");
    await page.click("#go");
    await expect(page.locator("#msg")).toHaveText("Wrong password");
    // An ordinary screenshot (not a comparison case): it shows in the run's gallery.
    await testInfo.attach("wrong-password.png", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("shows both fields", async ({ page }, testInfo) => {
    qaTag("LG-003");
    await page.setContent(appHtml());
    await expect(page.locator("#user")).toBeVisible();
    await expect(page.locator("#pass")).toBeVisible();
    await testInfo.attach("sign-in-form.png", { body: await page.screenshot(), contentType: "image/png" });
  });
});
