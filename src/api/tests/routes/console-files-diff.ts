import { notFound } from "../../../lib/http";
import { route } from "../route";
import { serveObject, type ArtifactRow } from "../services/run-view";

export default route({
  method: "GET", path: "/console/files/:fileId/diff", auth: "console",
  async handler({ env, params }) {
    const f = await env.DB.prepare("SELECT * FROM tc_artifacts WHERE id = ?").bind(params.fileId!).first<ArtifactRow>();
    if (!f?.diff_key) throw notFound("this file has no diff");
    return serveObject(env, f.diff_key, `diff-${f.name}`, "image/png");
  },
});
