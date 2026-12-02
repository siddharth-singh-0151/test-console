import { API_BASE, handleApi } from "./api/tests/router";
import type { Env } from "./env";
import { runScheduled } from "./api/tests/scheduled";

export default {
  async fetch(request, env, exec): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === API_BASE || url.pathname.startsWith(`${API_BASE}/`)) {
      return handleApi(request, env, exec);
    }
    // Standalone build only: the console is the whole site, so send the root to it. In Bloo
    // Tools the hub owns "/" and this entry file isn't used.
    if (url.pathname === "/") return Response.redirect(new URL("/tests/", url).href, 302);
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env): Promise<void> {
    await runScheduled(env, new Date(controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
