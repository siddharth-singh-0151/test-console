// Synapse's evidence helpers, cut down for the sample: the stub agent reads these from the
// Playwright report and the console shows them per case.
import { expect, test, type Page } from "@playwright/test";

/** Links this test to catalogue cases by ID, like Synapse's qaTag('CS-001'). */
export function qaTag(...caseIds: string[]): void {
  test.info().attach("qa:cases", { body: caseIds.join(","), contentType: "text/plain" });
}

/** Records a check with expected and actual values, then asserts it. */
export async function verify(claim: string, actual: unknown, expected: unknown, page?: Page): Promise<void> {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  await test.info().attach(`qa:verify:${claim}`, {
    body: JSON.stringify({ claim, expected, actual, pass }),
    contentType: "application/json",
  });
  if (page) await test.info().attach(`qa:screenshot:${claim}`, { body: await page.screenshot(), contentType: "image/png" });
  expect(actual, claim).toEqual(expected);
}
