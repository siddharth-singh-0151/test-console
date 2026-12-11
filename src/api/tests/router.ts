import type { Env } from "../../env";
import { requireAgent, requireBuildToken, requireConsoleUser } from "../../lib/auth";
import { ApiError, errorResponse, invalid } from "../../lib/http";
import type { AuthKind, Ctx, Route } from "./route";
import { routes } from "./routes";

/** Where the API is mounted. Agents and the SDK use https://<host>/tests/api as $BASE. */
export const API_BASE = "/tests/api";

interface Compiled {
  route: Route;
  regex: RegExp;
  names: string[];
}

const compiled: Compiled[] = routes.map((r) => {
  const names: string[] = [];
  const source = r.path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    names.push(name);
    return "([^/]+)";
  });
  return { route: r, regex: new RegExp(`^${source}$`), names };
});

export async function handleApi(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.slice(API_BASE.length) || "/";
  try {
    let pathMatched = false;
    for (const c of compiled) {
      const m = c.regex.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (c.route.method !== request.method) continue;
      const params: Record<string, string> = {};
      try {
        c.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1] ?? "")));
      } catch (err) {
        if (err instanceof URIError) throw invalid("malformed URL parameter");
        throw err;
      }
      const auth = await authenticate(c.route.auth, request, env);
      return await c.route.handler({ request, env, url, params, exec, auth } as Ctx<AuthKind>);
    }
    throw new ApiError("not_found", pathMatched ? `${request.method} is not allowed here` : `no call at ${path}`);
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err);
    console.error("tests api error", request.method, path, err);
    return errorResponse(new ApiError("server_error", "internal error"));
  }
}

async function authenticate(kind: AuthKind, request: Request, env: Env) {
  switch (kind) {
    case "none":
      return null;
    case "agent":
      return requireAgent(request, env);
    case "build":
      return requireBuildToken(request, env);
    case "console":
      return requireConsoleUser(request, env);
  }
}
