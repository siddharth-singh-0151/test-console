/**
 * One route per file, as in Shipboard: each file in routes/ default-exports route({...}) and
 * routes/index.ts lists them. The router runs the auth named by the route before the handler.
 */
import type { Env } from "../../env";
import type { AgentRow, BuildTokenRow, ConsoleUser } from "../../lib/auth";

export type AuthKind = "none" | "agent" | "build" | "console";

interface Principal {
  none: null;
  agent: AgentRow;
  build: BuildTokenRow;
  console: ConsoleUser;
}

export interface Ctx<A extends AuthKind> {
  request: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  exec: ExecutionContext;
  auth: Principal[A];
}

export interface Route<A extends AuthKind = AuthKind> {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string; // relative to the API base, with :params, for example /v1/runs/:runId/results
  auth: A;
  handler: (c: Ctx<A>) => Promise<Response>;
}

export function route<A extends AuthKind>(def: Route<A>): Route<A> {
  return def;
}
