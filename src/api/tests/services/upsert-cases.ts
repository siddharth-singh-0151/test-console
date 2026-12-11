import type { Env } from "../../../env";
import { newId, nowIso } from "../../../lib/http";
import type { CaseRow } from "./console";
import type { ImportedCase } from "./import";

/**
 * Adds new cases and updates matching ones. Playwright cases match by key; manual checks by
 * title. Tags are merged so tags added in the console (for example component:auth) survive.
 * A case's type is never changed by an import (a screenshot case stays a screenshot case).
 */
export async function upsertCases(env: Env, applicationId: string, items: ImportedCase[], type: "playwright" | "manual") {
  // Only the columns matching and updating need, not the full row (description/expected/baseline…).
  const existing = await env.DB.prepare(
    "SELECT id, type, ref, key, title, steps, script_ref, tags FROM tc_cases WHERE application_id = ?",
  ).bind(applicationId).all<CaseRow>();
  const match = new Map<string, CaseRow>();
  for (const c of existing.results) {
    if (type === "playwright" && c.key) match.set(c.key, c);
    // Cases with a case ID belong to a catalogue: a CSV row with the same title must not rewrite them.
    if (type === "manual" && c.type === "manual" && !c.ref) match.set(c.title, c);
  }
  const now = nowIso();
  let created = 0, updated = 0, unchanged = 0;
  const statements: D1PreparedStatement[] = [];
  for (const item of items) {
    const found = match.get(type === "playwright" ? item.key! : item.title);
    if (found) {
      // Cap merged tags at 50, as the catalogue import does, so repeated imports can't grow them without bound.
      const tags = JSON.stringify([...new Set([...(JSON.parse(found.tags) as string[]), ...item.tags])].slice(0, 50));
      const steps = type === "manual" ? item.steps : found.steps;
      const title = type === "playwright" ? item.title : found.title;
      const scriptRef = type === "playwright" ? item.scriptRef : found.script_ref;
      if (tags === found.tags && steps === found.steps && title === found.title && scriptRef === found.script_ref) {
        unchanged++;
        continue;
      }
      updated++;
      statements.push(env.DB.prepare("UPDATE tc_cases SET title = ?, steps = ?, script_ref = ?, tags = ?, updated_at = ? WHERE id = ?")
        .bind(title, steps, scriptRef, tags, now, found.id));
    } else {
      created++;
      statements.push(env.DB.prepare(
        `INSERT INTO tc_cases (id, application_id, type, title, key, steps, script_ref, tags, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(newId("case"), applicationId, type, item.title, item.key, item.steps, item.scriptRef, JSON.stringify(item.tags),
        type === "playwright" ? "playwright" : "csv", now, now));
    }
  }
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return { created, updated, unchanged };
}
