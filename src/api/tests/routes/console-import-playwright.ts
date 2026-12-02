import { json, MB, readJson } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { parsePlaywrightList } from "../services/import";
import { upsertCases } from "../services/upsert-cases";

/** Body: the output of `npx playwright test --list --reporter=json`. */
export default route({
  method: "POST", path: "/console/applications/:appId/import/playwright", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const items = parsePlaywrightList(await readJson(request, 10 * MB));
    return json(await upsertCases(env, app.id, items, "playwright"));
  },
});
