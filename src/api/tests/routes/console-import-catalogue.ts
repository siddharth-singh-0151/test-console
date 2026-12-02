import { invalid, json, MB, readLimited } from "../../../lib/http";
import { route } from "../route";
import { parseCatalogue, upsertCatalogue } from "../services/catalogue";
import { getApp } from "../services/console";

/** Body: one case catalogue file in Synapse's YAML format (testcases/cases/<page>.yaml). */
export default route({
  method: "POST", path: "/console/applications/:appId/import/catalogue", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
    if (!/^(text\/yaml|text\/x-yaml|application\/yaml|application\/x-yaml|text\/plain)\b/.test(type)) {
      throw invalid("Content-Type must be text/yaml");
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(await readLimited(request.body, 2 * MB));
    } catch (err) {
      if (err instanceof TypeError) throw invalid("the file must be UTF-8");
      throw err;
    }
    return json(await upsertCatalogue(env, app.id, parseCatalogue(text)));
  },
});
