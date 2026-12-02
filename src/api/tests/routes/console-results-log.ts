import { notFound } from "../../../lib/http";
import { route } from "../route";
import { SHARED_LOG } from "./runs-results";

export default route({
  method: "GET", path: "/console/results/:resultId/log", auth: "console",
  async handler({ env, params }) {
    const row = await env.DB.prepare(
      "SELECT r.id, r.has_log, run.test_logs_key FROM tc_results r JOIN tc_runs run ON run.id = r.run_id WHERE r.id = ?",
    ).bind(params.resultId!).first<{ id: string; has_log: number; test_logs_key: string | null }>();
    if (!row?.has_log || !row.test_logs_key) throw notFound("this result has no log");
    const obj = await env.BUCKET.get(row.test_logs_key);
    const logs = obj ? ((await obj.json()) as Record<string, string>) : {};
    let text = logs[row.id];
    if (text?.startsWith(SHARED_LOG)) text = logs[text.slice(1)]; // shared with another case of the same test
    if (text === undefined) throw notFound("this result has no log");
    return new Response(text, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store" },
    });
  },
});
