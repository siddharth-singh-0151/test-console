import { invalid, json, MB, readLimited } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { parseManualCsv } from "../services/import";
import { upsertCases } from "../services/upsert-cases";

/** Body: CSV of manual checks with a header row (title, steps, tags). */
export default route({
  method: "POST", path: "/console/applications/:appId/import/csv", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
    if (!type.startsWith("text/csv") && !type.startsWith("text/plain")) throw invalid("Content-Type must be text/csv");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(await readLimited(request.body, 2 * MB));
    } catch (err) {
      if (err instanceof TypeError) throw invalid("the CSV must be UTF-8");
      throw err;
    }
    return json(await upsertCases(env, app.id, parseManualCsv(text), "manual"));
  },
});
