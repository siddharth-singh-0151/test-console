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
  const rel = relative(pub, f);

  // Everything the page pulls in: src/href attributes (either quote), ES and dynamic imports, and
  // CSS url(). Keeping this broad is the point: an external origin here breaks air-gapped or
  // strict-CSP deployments, and a typo'd local path 404s.
  const refs = [
    ...text.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi),
    ...text.matchAll(/\bfrom\s*["']([^"']+)["']/g),
    ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ...text.matchAll(/\burl\(\s*["']?([^)"']+)["']?\s*\)/gi),
  ].map((m) => m[1].trim());
  for (const ref of refs) {
    if (ref === "" || ref.startsWith("#") || ref.startsWith("data:") || ref.startsWith("mailto:")) continue;
    if (/^(?:https?:)?\/\//i.test(ref)) {
      problems.push(`${rel} loads ${ref} from an external origin`);
      continue;
    }
    const clean = ref.split(/[?#]/)[0];
    const target = clean.startsWith("/") ? join(pub, clean) : resolve(dirname(f), clean);
    if (!existsSync(target)) problems.push(`${rel} references missing ${ref}`);
  }

  if (f.endsWith(".html")) {
    // The console is CSP-friendly: no inline <script> and no inline on* handlers.
    if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(text)) problems.push(`${rel} has inline script`);
    const handler = text.match(/<[^>]+?\s(on[a-z]+)\s*=/i);
    if (handler) problems.push(`${rel} has inline event handler ${handler[1]}=`);
  }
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
