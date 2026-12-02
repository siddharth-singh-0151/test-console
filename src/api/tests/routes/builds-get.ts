import { ApiError, json, notFound } from "../../../lib/http";
import { route } from "../route";
import { loadBuild } from "../services/builds";

/** GET /v1/builds/{buildId}?applicationId=… (console and operators). */
export default route({
  method: "GET",
  path: "/v1/builds/:buildId",
  auth: "console",
  async handler({ env, url, params }) {
    const applicationId = url.searchParams.get("applicationId");
    if (!applicationId) throw new ApiError("invalid_request", "applicationId is required");
    const build = await loadBuild(env, applicationId, params.buildId!);
    if (!build) throw notFound(`no build ${params.buildId} in application ${applicationId}`);
    return json(build);
  },
});
