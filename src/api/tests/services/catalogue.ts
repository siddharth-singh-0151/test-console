/**
 * Importing a case catalogue in Synapse's format: one YAML file per page or feature,
 * testcases/cases/<page>.yaml, with case IDs that tests report (qaTag('CS-001')).
 *
 *   feature: Collection Status     area: Streams     priority: P0
 *   cases:
 *   - id: CS-001
 *     title: ...      description: ...      steps: [...]      expected: ...
 *     layers: [e2e, api]     tags: [...]
 */
import { parse } from "yaml";
import type { Env } from "../../../env";
import { invalid, newId, nowIso } from "../../../lib/http";
import { normaliseTag, PATTERNS, TAG } from "../../../lib/validate";
import type { CaseRow, CaseType } from "./console";

export const LAYERS = ["e2e", "api", "component", "visual", "a11y", "manual"] as const;
type Layer = (typeof LAYERS)[number];

export interface CatalogueCase {
  ref: string;
  title: string;
  type: CaseType;
  feature: string;
  priority: "P0" | "P1" | "P2" | null;
  description: string;
  steps: string;
  expected: string;
  tags: string[];
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Layers decide the type: only "manual" is a manual check; e2e is a Playwright case; api,
 * component and a11y are other automated tests. visual maps to Playwright too, because Synapse's
 * visual tests compare their own screenshots; switch a case to screenshot comparison in the
 * console to let the console compare and approve baselines instead. Every layer is kept as a tag.
 */
export function typeFromLayers(layers: Layer[]): CaseType {
  if (layers.length === 1 && layers[0] === "manual") return "manual";
  if (layers.includes("e2e") || layers.includes("visual")) return "playwright";
  if (layers.some((l) => l !== "manual")) return "automated";
  return "manual";
}

function text(v: unknown, where: string, field: string, max: number, required: boolean): string {
  if (v === undefined || v === null) {
    if (required) throw invalid(`${where}: ${field} is missing`);
    return "";
  }
  if (typeof v !== "string" && typeof v !== "number") throw invalid(`${where}: ${field} must be text`);
  const s = String(v).trim();
  if (required && !s) throw invalid(`${where}: ${field} is empty`);
  if (s.length > max) throw invalid(`${where}: ${field} is over ${max.toLocaleString("en")} characters`);
  return s;
}

/** Parses and checks one catalogue file. Throws a 400 naming the case and field at fault. */
export function parseCatalogue(source: string, maxCases = 5000): { feature: string; cases: CatalogueCase[] } {
  let doc: unknown;
  try {
    doc = parse(source, { maxAliasCount: 50 });
  } catch (err) {
    throw invalid(`the file is not valid YAML: ${(err as Error).message.split("\n")[0]}`);
  }
  if (!isObj(doc)) throw invalid("expected a catalogue file with feature, priority and cases");
  const feature = text(doc.feature, "file", "feature", 100, true);
  const area = text(doc.area, "file", "area", 100, false);
  const filePriority = doc.priority === undefined || doc.priority === null ? null : String(doc.priority);
  if (filePriority !== null && !["P0", "P1", "P2"].includes(filePriority)) throw invalid("file: priority must be P0, P1 or P2");
  if (!Array.isArray(doc.cases) || doc.cases.length === 0) throw invalid("file: cases must be a non-empty list");
  if (doc.cases.length > maxCases) throw invalid(`file: more than ${maxCases.toLocaleString("en")} cases`);

  const seen = new Set<string>();
  const cases = doc.cases.map((raw, i): CatalogueCase => {
    if (!isObj(raw)) throw invalid(`case ${i + 1}: must be a mapping`);
    const ref = text(raw.id, `case ${i + 1}`, "id", 40, true);
    const where = `case ${i + 1} (${ref})`;
    if (!PATTERNS.caseId.pattern.test(ref)) throw invalid(`${where}: id ${PATTERNS.caseId.patternHint}`);
    if (seen.has(ref)) throw invalid(`${where}: id appears twice in the file`);
    seen.add(ref);

    const layersRaw = raw.layers;
    if (!Array.isArray(layersRaw) || layersRaw.length === 0) throw invalid(`${where}: layers must be a non-empty list`);
    const layers = layersRaw.map((l) => String(l).trim().toLowerCase());
    for (const l of layers) {
      if (!(LAYERS as readonly string[]).includes(l)) throw invalid(`${where}: layer ${l} must be one of ${LAYERS.join(", ")}`);
    }

    let steps = "";
    if (Array.isArray(raw.steps)) {
      steps = raw.steps.map((s, n) => `${n + 1}. ${String(s).trim()}`).join("\n");
    } else if (raw.steps !== undefined && raw.steps !== null) {
      steps = text(raw.steps, where, "steps", 20_000, false);
    }
    if (steps.length > 20_000) throw invalid(`${where}: steps are over 20,000 characters`);

    let description = text(raw.description, where, "description", 20_000, false);
    const note = text(raw.automation_note, where, "automation_note", 5_000, false);
    if (note) description = description ? `${description}\n\nAutomation note: ${note}` : `Automation note: ${note}`;

    const priorityRaw = raw.priority === undefined || raw.priority === null ? filePriority : String(raw.priority);
    if (priorityRaw !== null && !["P0", "P1", "P2"].includes(priorityRaw)) throw invalid(`${where}: priority must be P0, P1 or P2`);

    const tags = new Set<string>();
    for (const t of Array.isArray(raw.tags) ? raw.tags : []) {
      const tag = normaliseTag(String(t));
      if (TAG.test(tag)) tags.add(tag);
    }
    for (const l of layers) tags.add(`layer:${l}`);
    if (area) tags.add(`area:${slug(area)}`);
    for (const r of Array.isArray(raw.roles) ? raw.roles : []) {
      const role = slug(String(r));
      if (role) tags.add(`role:${role}`);
    }

    return {
      ref,
      title: text(raw.title, where, "title", 300, true),
      type: typeFromLayers(layers as Layer[]),
      feature,
      priority: priorityRaw as CatalogueCase["priority"],
      description,
      steps,
      expected: text(raw.expected, where, "expected", 20_000, false),
      tags: [...tags].slice(0, 50),
    };
  });
  return { feature, cases };
}

/**
 * Adds new cases and updates existing ones by case ID. Tags added in the console are kept. A
 * screenshot-comparison case keeps its type, baseline and threshold: that is set in the console.
 * Cases of this feature that the file no longer lists are counted, not deleted.
 */
export async function upsertCatalogue(env: Env, applicationId: string, file: { feature: string; cases: CatalogueCase[] }) {
  // Only the columns the change-detection and missing-count need, not the coverage/baseline columns.
  const existing = await env.DB.prepare(
    `SELECT id, type, ref, key, title, feature, priority, description, steps, expected, tags, source
     FROM tc_cases WHERE application_id = ? AND ref IS NOT NULL`,
  ).bind(applicationId).all<CaseRow>();
  const byRef = new Map(existing.results.map((c) => [c.ref!, c]));
  const now = nowIso();
  let created = 0, updated = 0, unchanged = 0;
  const statements: D1PreparedStatement[] = [];
  for (const item of file.cases) {
    const found = byRef.get(item.ref);
    if (!found) {
      created++;
      statements.push(env.DB.prepare(
        `INSERT INTO tc_cases (id, application_id, type, ref, title, feature, priority, description, steps, expected,
           tags, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'catalogue', ?, ?)`,
      ).bind(newId("case"), applicationId, item.type, item.ref, item.title, item.feature, item.priority,
        item.description, item.steps, item.expected, JSON.stringify(item.tags), now, now));
      continue;
    }
    const type = found.type === "screenshot" ? "screenshot" : item.type;
    const tags = JSON.stringify([...new Set([...(JSON.parse(found.tags) as string[]), ...item.tags])].slice(0, 50));
    const key = type === "manual" ? null : found.key;
    const same = type === found.type && item.title === found.title && item.feature === found.feature &&
      item.priority === found.priority && item.description === found.description && item.steps === found.steps &&
      item.expected === found.expected && tags === found.tags && key === found.key;
    if (same) {
      unchanged++;
      continue;
    }
    updated++;
    statements.push(env.DB.prepare(
      `UPDATE tc_cases SET type = ?, key = ?, title = ?, feature = ?, priority = ?, description = ?, steps = ?,
         expected = ?, tags = ?, updated_at = ? WHERE id = ?`,
    ).bind(type, key, item.title, item.feature, item.priority, item.description, item.steps, item.expected, tags, now, found.id));
  }
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  const listed = new Set(file.cases.map((c) => c.ref));
  const missing = existing.results.filter((c) => c.feature === file.feature && c.source === "catalogue" && !listed.has(c.ref!)).length;
  return { feature: file.feature, created, updated, unchanged, missing };
}
