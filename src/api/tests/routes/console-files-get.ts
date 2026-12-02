import { notFound } from "../../../lib/http";
import { route } from "../route";
import { serveObject, type ArtifactRow } from "../services/run-view";

/** GET /console/files/:fileId — images inline, everything else as a download. */
export default route({
  method: "GET", path: "/console/files/:fileId", auth: "console",
  async handler({ env, params }) {
    const f = await env.DB.prepare("SELECT * FROM tc_artifacts WHERE id = ?").bind(params.fileId!).first<ArtifactRow>();
    if (!f) throw notFound(`no file ${params.fileId}`);
    return serveObject(env, f.r2_key, f.name, f.content_type);
  },
});
