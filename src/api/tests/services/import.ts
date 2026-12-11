/**
 * Importing cases:
 * - Playwright: the JSON from `npx playwright test --list --reporter=json`.
 * - Manual checks: CSV with a header row; columns title (or name), steps, tags.
 */
import { invalid } from "../../../lib/http";
import { normaliseTag, TAG } from "../../../lib/validate";

export interface ImportedCase {
  key: string | null;
  title: string;
  steps: string;
  scriptRef: string;
  tags: string[];
}

interface PwSpec { title?: unknown; file?: unknown; line?: unknown; tags?: unknown }
interface PwSuite { title?: unknown; file?: unknown; specs?: unknown; suites?: unknown }

function cleanTags(raw: string[]): string[] {
  return [...new Set(raw.map(normaliseTag).filter((t) => TAG.test(t)))];
}

/** Walks the report: top-level suites are files, nested suites are describe blocks. */
export function parsePlaywrightList(report: unknown, max = 5000): ImportedCase[] {
  const root = report as { suites?: unknown };
  if (typeof root !== "object" || root === null || !Array.isArray(root.suites)) {
    throw invalid("expected the JSON from `npx playwright test --list --reporter=json` (no suites found)");
  }
  const out = new Map<string, ImportedCase>();
  const walk = (suite: PwSuite, file: string, path: string[]) => {
    for (const spec of (Array.isArray(suite.specs) ? suite.specs : []) as PwSpec[]) {
      if (typeof spec.title !== "string") continue;
      const specFile = typeof spec.file === "string" ? spec.file : file;
      const titlePath = [...path, spec.title];
      const name = titlePath.join(" › ");
      const key = `${specFile} › ${name}`;
      const tags = Array.isArray(spec.tags) ? spec.tags.filter((t): t is string => typeof t === "string") : [];
      // Older Playwright versions only put tags in the title.
      for (const m of spec.title.matchAll(/(^|\s)@([\w.:-]+)/g)) tags.push(m[2]!);
      // The console's case identity is file › title; two tests sharing it would silently overwrite.
      if (out.has(key)) throw invalid(`duplicate test "${name}" in ${specFile}`);
      out.set(key, {
        key,
        title: name,
        steps: "",
        scriptRef: typeof spec.line === "number" ? `${specFile}:${spec.line}` : specFile,
        tags: cleanTags(tags),
      });
      if (out.size > max) throw invalid(`the list has more than ${max} tests`);
    }
    for (const child of (Array.isArray(suite.suites) ? suite.suites : []) as PwSuite[]) {
      const title = typeof child.title === "string" ? child.title : "";
      walk(child, typeof child.file === "string" ? child.file : file, title ? [...path, title] : path);
    }
  };
  for (const top of root.suites as PwSuite[]) {
    const file = typeof top.file === "string" ? top.file : typeof top.title === "string" ? top.title : "";
    walk(top, file, []);
  }
  if (!out.size) throw invalid("the Playwright list has no tests");
  return [...out.values()];
}

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // skip a byte-order mark
  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (quoted) throw invalid("the CSV has an unclosed quote");
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export function parseManualCsv(text: string, max = 5000): ImportedCase[] {
  const rows = parseCsv(text);
  if (rows.length < 2) throw invalid("the CSV needs a header row and at least one check");
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const title = col("title", "name", "check");
  const steps = col("steps", "description", "instructions");
  const tags = col("tags", "tag");
  if (title < 0) throw invalid("the CSV header needs a title column");
  if (rows.length - 1 > max) throw invalid(`the CSV has more than ${max} checks`);
  const seen = new Map<string, ImportedCase>();
  rows.slice(1).forEach((r, i) => {
    const t = (r[title] ?? "").trim();
    if (!t) throw invalid(`row ${i + 2}: title is empty`);
    if (t.length > 300) throw invalid(`row ${i + 2}: title is over 300 characters`);
    // Manual checks match by title; two rows with the same title would silently overwrite each other.
    if (seen.has(t)) throw invalid(`row ${i + 2}: duplicate title "${t}"`);
    const s = steps >= 0 ? (r[steps] ?? "").trim() : "";
    if (s.length > 20_000) throw invalid(`row ${i + 2}: steps are over 20,000 characters`);
    seen.set(t, {
      key: null,
      title: t,
      steps: s,
      scriptRef: "",
      tags: cleanTags(tags >= 0 ? (r[tags] ?? "").split(/[\s,;]+/).filter(Boolean) : []),
    });
  });
  return [...seen.values()];
}
