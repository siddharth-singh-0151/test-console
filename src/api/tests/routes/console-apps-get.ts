import { json } from "../../../lib/http";
import { route } from "../route";
import { appOut, getApp } from "../services/console";

export default route({
  method: "GET", path: "/console/applications/:appId", auth: "console",
  async handler({ env, params }) {
    return json(appOut(await getApp(env, params.appId!)));
  },
});
