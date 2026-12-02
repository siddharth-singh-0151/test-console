#!/usr/bin/env node
// Asset check for the served page, standing in for the Bloo Tools asset-check baseline.
// Fails when a file under public/tests is new, changed or missing compared with
// asset-baseline.json, when a page references a local file that doesn't exist, or when a page
// has inline script (the console is CSP-friendly: scripts load only from files).
//   node scripts/check-assets.mjs            check
//   node scripts/check-assets.mjs --update   rewrite the baseline after an intended change
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pub = join(root, "public");
const baselinePath = join(root, "asset-baseline.json");
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(join(pub, "tests")).sort();
const current = Object.fromEntries(files.map((f) => ["/" + relative(pub, f), createHash("sha256").update(readFileSync(f)).digest("hex")]));
const problems = [];

for (const f of files.filter((f) => /\.(html|js|css)$/.test(f))) {
  const text = readFileSync(f, "utf8");
  const refs = [...text.matchAll(/(?:src|href)="([^"#:]+)"|from "(\.\/[^"]+)"|url\((?!data:)([^)]+)\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  for (const ref of refs) {
    if (ref.startsWith("/") || ref.startsWith("..")) continue; // outside the app (sign-in page, docs)
    const target = resolve(dirname(f), ref.split("?")[0]);
    if (!existsSync(target)) problems.push(`${relative(pub, f)} references missing ${ref}`);
  }
  if (f.endsWith(".html") && /<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(text)) problems.push(`${relative(pub, f)} has inline script`);
}

if (process.argv.includes("--update")) {
  writeFileSync(baselinePath, JSON.stringify(current, null, 2) + "\n");
  console.log(`asset baseline updated: ${files.length} files`);
} else {
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
  for (const [p, h] of Object.entries(current)) {
    if (!(p in baseline)) problems.push(`${p} is not in the asset baseline`);
    else if (baseline[p] !== h) problems.push(`${p} changed since the baseline`);
  }
  for (const p of Object.keys(baseline)) if (!(p in current)) problems.push(`${p} is in the baseline but missing`);
}
if (problems.length) {
  console.error(problems.map((p) => `asset check: ${p}`).join("\n"));
  console.error("If the change is intended, run: npm run check:assets -- --update");
  process.exit(1);
}
console.log(`asset check passed: ${files.length} files`);
