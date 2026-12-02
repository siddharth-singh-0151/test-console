/**
 * Authentication for the three kinds of caller:
 * - agents (AT-08b) with an agent token,
 * - the SDK from CI with a build token scoped to one application,
 * - people using the console, with the Bloo Tools sign-in.
 */
import type { Env } from "../env";
import { ApiError, base64url, nowIso } from "./http";

export const TOKEN_PREFIX = { registration: "tcreg_", agent: "tcagt_", build: "tcbld_" } as const;

export function newToken(kind: keyof typeof TOKEN_PREFIX): string {
  return TOKEN_PREFIX[kind] + base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bearer(request: Request): string {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match?.[1]) throw new ApiError("unauthorized", "missing Authorization: Bearer token");
  return match[1];
}

export interface AgentRow {
  id: string;
  name: string;
  os: string;
  pool: string;
  revoked_at: string | null;
}

/** Every authenticated agent call counts as a heartbeat for online status. */
export async function requireAgent(request: Request, env: Env): Promise<AgentRow> {
  const token = bearer(request);
  if (token.startsWith(TOKEN_PREFIX.build) || token.startsWith(TOKEN_PREFIX.registration)) {
    throw new ApiError("forbidden", "this call needs an agent token");
  }
  const agent = await env.DB.prepare(
    "SELECT id, name, os, pool, revoked_at FROM tc_agents WHERE token_hash = ?",
  )
    .bind(await hashToken(token))
    .first<AgentRow>();
  if (!agent || agent.revoked_at) throw new ApiError("unauthorized", "agent token unknown or revoked");
  await env.DB.prepare("UPDATE tc_agents SET last_seen_at = ? WHERE id = ?").bind(nowIso(), agent.id).run();
  return agent;
}

export interface BuildTokenRow {
  id: string;
  application_id: string;
}

export async function requireBuildToken(request: Request, env: Env): Promise<BuildTokenRow> {
  const token = bearer(request);
  if (token.startsWith(TOKEN_PREFIX.agent) || token.startsWith(TOKEN_PREFIX.registration)) {
    throw new ApiError("forbidden", "this call needs a build token");
  }
  const row = await env.DB.prepare(
    "SELECT id, application_id, revoked_at FROM tc_build_tokens WHERE token_hash = ?",
  )
    .bind(await hashToken(token))
    .first<BuildTokenRow & { revoked_at: string | null }>();
  if (!row || row.revoked_at) throw new ApiError("unauthorized", "build token unknown or revoked");
  await env.DB.prepare("UPDATE tc_build_tokens SET last_used_at = ? WHERE id = ?").bind(nowIso(), row.id).run();
  return { id: row.id, application_id: row.application_id };
}

export interface ConsoleUser {
  email: string;
}

/**
 * Header the console's own fetch() sends on every call that changes something. Cross-site
 * forms can't set custom headers, so this blocks CSRF. GET calls change nothing and must work
 * from <img> tags, so they don't need it.
 */
export const CONSOLE_HEADER = "X-Tests-Console";

/**
 * People using the console. Bloo Tools decides who may see the app through its access page
 * (APPS in worker/access.js). This standalone build has no Bloo Tools sign-in, so it fails
 * closed: without DEV_CONSOLE_USER every console call is 401.
 *
 * PORTING: replace blooToolsUser() with the session lookup worker/access.js already does.
 */
export async function requireConsoleUser(request: Request, env: Env): Promise<ConsoleUser> {
  const safe = request.method === "GET" || request.method === "HEAD";
  if (!safe && request.headers.get(CONSOLE_HEADER) !== "1") {
    throw new ApiError("forbidden", `console calls must send ${CONSOLE_HEADER}: 1`);
  }
  const user = env.DEV_CONSOLE_USER && isLocalHost(request)
    ? { email: env.DEV_CONSOLE_USER }
    : await blooToolsUser(request, env);
  if (!user) throw new ApiError("unauthorized", "sign in to Bloo Tools");
  return user;
}

/** DEV_CONSOLE_USER only counts on local and test hosts, so setting it in production can't open the console. */
function isLocalHost(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".example");
}

async function blooToolsUser(_request: Request, _env: Env): Promise<ConsoleUser | null> {
  return null;
}
