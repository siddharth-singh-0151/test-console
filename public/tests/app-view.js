import { action, api, view, badge, breadcrumb, COVERAGE_LABELS, coverageBadge, coverageBar, downloadCsv, duration, field, formData, h, metricCard, pct, secretBox, span, tags, tbl, toast, when } from "./core.js";

const TYPES = { manual: "Manual check", screenshot: "Screenshot comparison", playwright: "Playwright", automated: "Other automated" };
const COVERAGE = COVERAGE_LABELS;
const LAST = { passed: "passed", failed: "failed", skipped: "skipped", notrun: "not run" };
const splitTags = (s) => (s || "").split(/[\s,]+/).filter(Boolean);
const lines = (s) => (s || "").split("\n").map((l) => l.trim()).filter(Boolean);
const NO_FEATURE = "(no page or feature)";

export async function appView(appId, tab) {
  const mount = view();
  const app = await api(`console/applications/${appId}`);
  const tabs = h("div", { class: "tabs" }, [
    ["cases", "Cases and coverage"],
    ["profiles", "Profiles and schedules"],
    ["runs", "Run history"],
    ["builds", "Builds"],
    ["settings", "Settings"]
  ].map(([id, label]) => h("a", { href: `#/apps/${appId}/${id}`, class: tab === id ? "active" : "" }, label)));
  
  const body = h("div", {}, h("p", { class: "muted" }, "Loading…"));
  mount(
    breadcrumb(h("a", { href: "#/" }, "Applications"), h("span", {}, app.name)),
    h("div", { class: "eyebrow" }, "APPLICATION"),
    h("h1", {}, app.name),
    h("div", { class: "row small muted mt6 gap16" },
      app.repoUrl ? h("span", { class: "mono" }, `repo: ${app.repoUrl}${app.defaultRef ? ` @ ${app.defaultRef}` : ""}`) : h("span", { class: "mono" }, "no repository"),
      app.targetUrl ? h("span", { class: "mono" }, `site: ${app.targetUrl}`) : null,
      app.owner ? h("span", {}, `owner: ${app.owner}`) : null),
    tabs,
    body);
    
  const views = { cases: casesTab, profiles: profilesTab, runs: runsTab, builds: buildsTab, settings: settingsTab };
  const content = [await views[tab](app)].flat(Infinity);
  if (mount.current()) body.replaceChildren(...content);
}

// ---------------------------------------------------------------------------------------------
// Cases and coverage: Synapse's dashboard view (pages, coverage, last result), across run history.

async function casesTab(app) {
  const countEl = h("span", { class: "case-count" });
  const groupsEl = h("div");
  let filtered = [];
  let groupNames = [];
  const toolbar = h("div", { class: "row small muted toolbar-gap" },
    countEl,
    h("span", { class: "spacer" }),
    h("button", { type: "button", onclick: () => { touch(); for (const k of groupNames) open.add(k); render(); } }, "Expand all"),
    h("button", { type: "button", onclick: () => { touch(); open.clear(); render(); } }, "Collapse all"),
    h("button", { type: "button", onclick: () => exportCsv(filtered) }, "Export CSV"));
    
  const list = h("div", {}, toolbar, groupsEl);
  const summary = h("div", { class: "card" });
  let all = [];
  let totals = {};
  const open = new Set();
  let touched = false;
  let shownOpen = new Set();
  const touch = () => { if (!touched) { touched = true; for (const n of shownOpen) open.add(n); } };

  const q = h("input", { type: "search", placeholder: "Search ID, title, key or tag…", size: 28, "aria-label": "Search cases" });
  const sel = (name, label, options) => field(label, h("select", { name, "aria-label": label }, h("option", { value: "" }, "All"),
    Object.entries(options).map(([v, l]) => h("option", { value: v }, l))));
    
  const typeF = sel("type", "Type", TYPES);
  const featureSel = h("select", { name: "feature", "aria-label": "Page or feature" });
  const featureF = field("Page or feature", featureSel);
  const prioF = sel("priority", "Priority", { P0: "P0", P1: "P1", P2: "P2", none: "none" });
  const covF = sel("coverage", "Coverage", COVERAGE);
  const lastF = sel("last", "Last result", LAST);
  const tagIn = h("input", { name: "tag", placeholder: "smoke", size: 10, "aria-label": "Tag" });
  const clearFiltersBtn = h("button", { type: "button", class: "small", onclick: () => {
    q.value = ""; tagIn.value = "";
    for (const f of [typeF, featureF, prioF, covF, lastF]) f.querySelector("select").value = "";
    render();
  } }, "Clear filters");

  const filters = h("form", { class: "inline filters", onsubmit: (e) => e.preventDefault() },
    field("Search", q), typeF, featureF, prioF, covF, lastF, field("Tag", tagIn), clearFiltersBtn);
    
  const value = (f) => f.querySelector("select,input").value;

  const match = (c) => {
    const text = q.value.trim().toLowerCase();
    const tag = tagIn.value.trim().replace(/^@/, "").toLowerCase();
    const prio = value(prioF);
    const last = value(lastF);
    return (!text || [c.ref || "", c.title, c.key || "", ...c.tags].some((v) => v.toLowerCase().includes(text))) &&
      (!value(typeF) || c.type === value(typeF)) &&
      (!featureSel.value || (c.feature || NO_FEATURE) === featureSel.value) &&
      (!prio || (prio === "none" ? !c.priority : c.priority === prio)) &&
      (!value(covF) || c.coverage === value(covF)) &&
      (!last || (last === "notrun" ? !c.lastResult : c.lastResult?.status === last)) &&
      (!tag || c.tags.includes(tag));
  };

  const stats = (cases) => {
    const s = { cases: cases.length, automated: 0, partial: 0, manual: 0, passed: 0, failed: 0, skipped: 0 };
    for (const c of cases) {
      s[c.coverage]++;
      if (c.lastResult) s[c.lastResult.status]++;
    }
    return s;
  };

  const lastCell = (c) => c.lastResult
    ? h("a", { href: `#/runs/${c.lastResult.runId}`, title: when(c.lastResult.at) }, badge(c.lastResult.status))
    : h("span", { class: "small muted" }, c.coverage === "partial" ? "never linked" : "not run");

  const table = (cases) => tbl(["ID", "Title", "Type", "Priority", "Coverage", "Last result", "Tags"],
    cases.map((c) => h("tr", {},
      h("td", { class: "mono nowrap" }, c.ref || "—"),
      h("td", {}, h("a", { href: `#/cases/${c.id}` }, c.title), c.key ? h("div", { class: "small muted mono" }, c.key) : null),
      h("td", { class: "small nowrap" }, TYPES[c.type], c.type === "screenshot" && !c.hasBaseline ? h("div", {}, badge("no_baseline")) : null),
      h("td", { class: "small" }, c.priority ? h("span", { class: "tag" }, c.priority) : "—"),
      h("td", {}, coverageBadge(c.coverage)),
      h("td", {}, lastCell(c)),
      h("td", {}, tags(c.tags.filter((t) => !t.startsWith("layer:") && !t.startsWith("area:")).slice(0, 4))))), { class: "cases" });

  const render = () => {
    filtered = all.filter(match);
    const groups = new Map();
    for (const c of filtered) {
      const k = c.feature || NO_FEATURE;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    const defaultOpen = !touched && filtered.length <= 150;
    shownOpen = new Set();
    const nodes = [...groups.entries()].map(([name, cases]) => {
      const s = stats(cases);
      const isOpen = defaultOpen || open.has(name);
      const bodyEl = h("div", { class: "group-body" });
      if (isOpen) { bodyEl.append(table(cases)); shownOpen.add(name); }
      const prio = [...new Set(cases.map((c) => c.priority).filter(Boolean))].sort().join("/");
      const head = h("button", { type: "button", class: "group-head", "aria-expanded": String(isOpen), onclick: () => {
        touch();
        const opening = !bodyEl.childElementCount;
        if (opening) { bodyEl.append(table(cases)); open.add(name); shownOpen.add(name); }
        else { bodyEl.replaceChildren(); open.delete(name); shownOpen.delete(name); }
        head.setAttribute("aria-expanded", String(opening));
      } },
        h("span", { class: "chev" }),
        h("strong", {}, name),
        prio ? h("span", { class: "tag" }, prio) : null,
        h("span", { class: "small muted" }, `${s.cases} cases · ${s.automated} ${COVERAGE_LABELS.automated} · ${s.partial} ${COVERAGE_LABELS.partial} · ${s.manual} ${COVERAGE_LABELS.manual}`),
        s.failed ? h("span", { class: "small" }, badge("failed"), ` ${s.failed}`) : null,
        h("span", { class: "spacer" }),
        coverageBar(s));
      return h("div", { class: "group" }, head, bodyEl);
    });
    groupNames = [...groups.keys()];
    countEl.textContent = `${filtered.length.toLocaleString()} of ${all.length.toLocaleString()} cases`;
    groupsEl.replaceChildren(
      ...(nodes.length ? nodes : [h("p", { class: "card muted" }, all.length ? "No cases match these filters." : "No cases yet. Import a catalogue, a Playwright list or a CSV below, or add a case.")]));
  };

  const exportCsv = (cases) => downloadCsv(`${app.name}-cases.csv`, [
    ["id", "case_id", "feature", "priority", "title", "type", "coverage", "last_result", "last_run", "key", "tags"],
    ...cases.map((c) => [c.id, c.ref || "", c.feature, c.priority || "", c.title, c.type, c.coverage,
      c.lastResult?.status || "", c.lastResult?.runId || "", c.key || "", c.tags.join(" ")]),
  ]);

  const renderSummary = () => {
    const t = totals;
    const share = (n) => (t.cases ? `${Math.round((n / t.cases) * 100)}%` : "0%");
    summary.replaceChildren(
      h("div", { class: "row" },
        h("strong", { class: "fs15" }, `${(t.cases || 0).toLocaleString()} cases`),
        h("span", {}, badge("automated"), ` ${t.automated} (${share(t.automated)})`),
        h("span", {}, coverageBadge("partial"), ` ${t.partial}`),
        h("span", {}, badge("manual"), ` ${t.manual}`),
        h("span", { class: "spacer" }),
        coverageBar(t, "wide")),
      h("div", { class: "row small muted mt6" },
        "Last results:",
        h("span", {}, badge("passed"), ` ${t.passed}`),
        h("span", {}, badge("failed"), ` ${t.failed}`),
        h("span", {}, badge("skipped"), ` ${t.skipped}`),
        h("span", {}, `${t.notRun ?? 0} not run`)),
      h("p", { class: "small muted mt6" },
        "Automated: an agent result has linked to the case by ID or key. No result: an automated case that no test has reported yet. Manual: checked by a person."));
  };

  async function load() {
    const data = await api(`console/applications/${app.id}/cases`);
    all = data.cases;
    totals = data.totals;
    const features = [...new Set(all.map((c) => c.feature || NO_FEATURE))].sort((a, b) => (a === NO_FEATURE) - (b === NO_FEATURE) || a.localeCompare(b));
    const current = featureSel.value;
    featureSel.replaceChildren(h("option", { value: "" }, "All"), ...features.map((f) => h("option", { value: f, selected: f === current }, f)));
    renderSummary();
    render();
  }
  let timer = null;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(render, 150); });
  tagIn.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(render, 150); });
  filters.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") render(); });
  await load();

  return [
    summary,
    filters,
    list,
    h("h2", {}, "Import cases"),
    importCards(app, load),
    h("h2", {}, "Add a case"),
    h("div", { class: "card" }, caseForm(app, load, all))
  ];
}

function importCards(app, reload) {
  const catFiles = h("input", { type: "file", accept: ".yaml,.yml,text/yaml", multiple: true, "aria-label": "Catalogue YAML files" });
  const catOut = h("div", { class: "small mt6" });
  const importCat = h("button", { onclick: action(async () => {
    const files = [...catFiles.files];
    if (!files.length) throw new Error("Choose one or more catalogue .yaml files first");
    const sum = { created: 0, updated: 0, unchanged: 0, missing: 0 };
    const problems = [];
    let done = 0;
    for (const file of files) {
      catOut.textContent = `Importing ${file.name} (${done + 1} of ${files.length})…`;
      try {
        const r = await api(`console/applications/${app.id}/import/catalogue`, { method: "POST", body: await file.text(), headers: { "Content-Type": "text/yaml" } });
        for (const k of Object.keys(sum)) sum[k] += r[k];
        done++;
      } catch (err) {
        problems.push(`${file.name}: ${err.message}`);
      }
    }
    catOut.replaceChildren(h("div", {}, `${done} of ${files.length} files imported: ${sum.created} new, ${sum.updated} updated, ${sum.unchanged} unchanged` +
      (sum.missing ? `, ${sum.missing} cases in the console are no longer in their file (kept)` : "")),
      ...problems.map((p) => h("div", { class: "error-box mt6" }, p)));
    await reload();
  }) }, "Import catalogue");

  const pwFile = h("input", { type: "file", accept: ".json,application/json", "aria-label": "Playwright tests.json file" });
  const csvFile = h("input", { type: "file", accept: ".csv,text/csv", "aria-label": "Manual checks CSV file" });
  const importPw = h("button", { onclick: action(async () => {
    const file = pwFile.files[0]; if (!file) throw new Error("Choose the JSON file first");
    let json; try { json = JSON.parse(await file.text()); } catch { throw new Error("That file is not JSON"); }
    const r = await api(`console/applications/${app.id}/import/playwright`, { method: "POST", json });
    toast(`Playwright import: ${r.created} new, ${r.updated} updated, ${r.unchanged} unchanged`); await reload();
  }) }, "Import Playwright list");
  
  const importCsv = h("button", { onclick: action(async () => {
    const file = csvFile.files[0]; if (!file) throw new Error("Choose the CSV file first");
    const r = await api(`console/applications/${app.id}/import/csv`, { method: "POST", body: await file.text(), headers: { "Content-Type": "text/csv" } });
    toast(`CSV import: ${r.created} new, ${r.updated} updated, ${r.unchanged} unchanged`); await reload();
  }) }, "Import manual checks");

  return h("div", { class: "grid" },
    h("div", { class: "card" },
      h("h3", {}, "Case catalogue (Synapse YAML)"),
      h("p", { class: "small muted" }, "Select the files in ", h("span", { class: "mono" }, "testcases/cases/"), " (one per page). Each case keeps its ID, page, priority, steps and expected result; its layers decide the type. Tests reporting the ID with ",
        h("span", { class: "mono" }, "qaTag('CS-001')"), " link to the case."),
      catFiles, " ", importCat, catOut),
    h("div", { class: "card" },
      h("h3", {}, "From a Playwright project"),
      h("p", { class: "small muted" }, "In the test project run ", h("span", { class: "mono" }, "npx playwright test --list --reporter=json > tests.json"),
        " and upload tests.json. Each test becomes a Playwright case keyed by file › title path."),
      pwFile, " ", importPw),
    h("div", { class: "card" },
      h("h3", {}, "Manual checks from CSV"),
      h("p", { class: "small muted" }, "A header row with title, steps and tags columns. Re-importing a title updates its steps and adds tags."),
      csvFile, " ", importCsv));
}

function featureList(id, cases) {
  return h("datalist", { id }, [...new Set(cases.map((c) => c.feature).filter(Boolean))].sort().map((f) => h("option", { value: f })));
}

function caseForm(app, reload, cases) {
  const typeSel = h("select", { name: "type" }, Object.entries(TYPES).map(([v, l]) => h("option", { value: v }, l)));
  const shotFields = h("div", { class: "row", hidden: true },
    field("Screenshot file name", h("input", { name: "screenshotName", placeholder: "screenshot.png" })),
    field("Allowed difference (%)", h("input", { name: "thresholdPct", type: "number", step: "0.01", min: "0", max: "100", placeholder: "0.1" })));
  const keyField = field("Key, if tests don't report the case ID (file › title path, or the name the runner reports)", h("input", { name: "key", class: "mono", placeholder: "login.spec.ts › Login › works" }));
  const sync = () => { shotFields.hidden = typeSel.value !== "screenshot"; keyField.hidden = typeSel.value === "manual"; };
  typeSel.addEventListener("change", sync);
  const form = h("form", { class: "stack", onsubmit: action(async (e) => {
    const f = formData(e.target);
    const json = { type: f.type, ref: f.ref || null, title: f.title, feature: f.feature, priority: f.priority || null,
      key: f.type === "manual" ? undefined : f.key || null, description: f.description, steps: f.steps, expected: f.expected,
      scriptRef: f.scriptRef, tags: splitTags(f.tags) };
    if (f.type === "screenshot") {
      if (f.screenshotName) json.screenshotName = f.screenshotName;
      if (f.thresholdPct !== undefined) json.diffThreshold = f.thresholdPct / 100;
    }
    await api(`console/applications/${app.id}/cases`, { method: "POST", json });
    toast("Case added"); e.target.reset(); sync(); await reload();
  }) },
    h("div", { class: "row" },
      field("Type", typeSel),
      field("Case ID", h("input", { name: "ref", class: "mono", placeholder: "CS-001", size: 10 })),
      field("Page or feature", h("input", { name: "feature", list: "features-new", placeholder: "Collection Status" })), featureList("features-new", cases),
      field("Priority", h("select", { name: "priority" }, h("option", { value: "" }, "none"), ["P0", "P1", "P2"].map((p) => h("option", { value: p }, p))))),
    field("Title", h("input", { name: "title", required: true })), keyField,
    field("Description", h("textarea", { name: "description" })),
    field("Steps", h("textarea", { name: "steps" })),
    field("Expected result", h("textarea", { name: "expected" })),
    field("Script reference", h("input", { name: "scriptRef", placeholder: "login.spec.ts:12" })),
    field("Tags (space or comma separated; smoke for the simple profile, component:<name> for components)", h("input", { name: "tags", placeholder: "smoke component:auth" })),
    shotFields,
    h("div", {}, h("button", { class: "primary" }, "Add case")));
  sync();
  return form;
}

// ---------------------------------------------------------------------------------------------

function profileForm(submitLabel, initial, onSubmit) {
  const kind = h("select", { name: "kind" },
    h("option", { value: "simple", selected: initial?.kind !== "comprehensive" }, "Simple (a smoke subset)"),
    h("option", { value: "comprehensive", selected: initial?.kind === "comprehensive" }, "Comprehensive (all cases)"));
  const mode = h("select", { name: "mode" },
    h("option", { value: "playwright", selected: initial?.mode !== "command" }, "Playwright"),
    h("option", { value: "command", selected: initial?.mode === "command" }, "Shell command"));
  const tagF = field("Tag for the subset", h("input", { name: "tag", value: initial ? (initial.tag || "") : "", placeholder: "smoke" }));
  const pathsF = field("Test files or folders, one per line (optional)", h("textarea", { name: "paths", class: "mono", rows: 2, value: initial?.paths?.join("\n") || "", placeholder: "tests/e2e/dashboard" }));
  const cmdF = field("Command (run from the repository root)", h("input", { name: "command", class: "mono", size: 40, value: initial?.command || "", placeholder: "npm run test:api" }));
  const sync = () => {
    tagF.hidden = kind.value !== "simple";
    pathsF.hidden = kind.value !== "simple" || mode.value !== "playwright";
    cmdF.hidden = mode.value !== "command";
  };
  kind.addEventListener("change", sync); mode.addEventListener("change", sync); sync();
  return h("form", { class: "stack", onsubmit: action(async (e) => {
    const f = formData(e.target);
    const paths = f.kind === "simple" && f.mode === "playwright" ? lines(f.paths) : [];
    const tag = f.kind === "simple" ? (f.tag.trim() || (paths.length ? null : "smoke")) : null;
    await onSubmit({
      name: f.name, kind: f.kind, mode: f.mode, tag, paths,
      command: f.mode === "command" ? f.command : null,
      timeoutMinutes: f.timeoutMinutes,
    });
  }) },
    h("div", { class: "row" },
      field("Name", h("input", { name: "name", required: true, value: initial?.name || "", placeholder: "Smoke" })),
      field("Kind", kind), tagF, field("Runner", mode), cmdF,
      field("Timeout (min)", h("input", { name: "timeoutMinutes", type: "number", min: "1", max: "1440", value: initial?.timeoutMinutes ? String(initial.timeoutMinutes) : "", placeholder: "60", size: 5 }))),
    pathsF,
    h("p", { class: "small muted" }, "A simple profile runs tests tagged with its tag, in its paths, or both. Leave tag empty to run paths alone."),
    h("div", {}, h("button", { class: "primary" }, submitLabel)));
}

async function profilesTab(app) {
  const [{ profiles }, { schedules }] = await Promise.all([
    api(`console/applications/${app.id}/profiles`), api(`console/applications/${app.id}/schedules`)]);
  const reload = () => appView(app.id, "profiles");
  
  const cards = profiles.map((p) => {
    const mine = schedules.filter((s) => s.profileId === p.id);
    const pool = h("input", { value: "default", size: 10, "aria-label": "Agent pool" });
    const ref = h("input", { placeholder: app.defaultRef || "default branch", size: 12, "aria-label": "Branch" });
    const site = h("input", { placeholder: app.targetUrl || "site address (optional)", size: 28, "aria-label": "Site under test" });
    const runAgent = h("button", { class: "primary", onclick: action(async () => {
      const run = await api(`console/profiles/${p.id}/runs`, { method: "POST", json: { kind: "agent", pool: pool.value.trim() || "default", ref: ref.value || null, targetUrl: site.value.trim() || null } });
      location.hash = `#/runs/${run.id}`;
    }) }, "Run on an agent");
    const runManual = h("button", { disabled: !p.manualCases, onclick: action(async () => {
      const run = await api(`console/profiles/${p.id}/runs`, { method: "POST", json: { kind: "manual", targetUrl: site.value.trim() || null } });
      location.hash = `#/runs/${run.id}`;
    }) }, `Start manual checks (${p.manualCases})`);
    
    const addSchedule = h("form", { class: "inline", onsubmit: action(async (e) => {
      const f = formData(e.target);
      await api(`console/profiles/${p.id}/schedules`, { method: "POST", json: { cron: f.cron, pool: f.pool || "default", ref: f.ref || null } });
      toast("Schedule added"); await reload();
    }) },
      field("Cron (UTC)", h("input", { name: "cron", required: true, placeholder: "0 2 * * *", class: "mono", size: 14 })),
      field("Agent pool", h("input", { name: "pool", placeholder: "default", size: 10 })),
      field("Branch", h("input", { name: "ref", placeholder: app.defaultRef || "default", size: 10 })),
      h("button", {}, "Add schedule"));

    const editBox = h("div", { class: "mt10", hidden: true },
      profileForm("Save profile", p, async (payload) => {
        await api(`console/profiles/${p.id}`, { method: "PATCH", json: payload });
        toast("Profile updated"); await reload();
      }));
      
    const what = p.kind === "comprehensive" ? "all cases" : [p.tag ? `cases tagged ${p.tag}` : null, p.paths.length ? `tests in ${p.paths.join(", ")}` : null].filter(Boolean).join(" and ");
    const runner = p.mode === "playwright"
      ? `Playwright${p.tag && p.kind === "simple" ? ` --grep @${p.tag}` : ""}${p.paths.length ? ` ${p.paths.join(" ")}` : ""}`
      : h("span", { class: "mono" }, p.command);
      
    return h("div", { class: "card" },
      h("div", { class: "row" },
        h("strong", { class: "fs16" }, p.name),
        h("span", { class: "tag" }, p.kind),
        h("span", { class: "small muted" }, what, " · ", runner, ` · timeout ${p.timeoutMinutes} min · ${p.automatedCases} automated, ${p.manualCases} manual`),
        h("span", { class: "spacer" }),
        h("button", { type: "button", onclick: () => { editBox.hidden = !editBox.hidden; } }, "Edit"),
        h("button", { class: "danger", onclick: action(async () => {
          if (!confirm(`Delete profile ${p.name} and its schedules?`)) return;
          await api(`console/profiles/${p.id}`, { method: "DELETE" }); await reload();
        }) }, "Delete")),
      editBox,
      h("div", { class: "row mt8 run-bar" },
        runAgent, "pool", pool, "branch", ref, "site", site, runManual),
      h("h3", {}, "Schedules"),
      mine.length ? tbl(["Cron (UTC)", "Pool", "Branch", "Next run", "Last run", ""],
        mine.flatMap((s) => {
          const form = h("form", { class: "inline", onsubmit: action(async (e) => {
            e.preventDefault();
            const f = formData(e.target);
            await api(`console/schedules/${s.id}`, { method: "PATCH", json: { cron: f.cron, pool: f.pool || "default", ref: f.ref || null } });
            toast("Schedule updated"); await reload();
          }) },
            field("Cron (UTC)", h("input", { name: "cron", required: true, value: s.cron, class: "mono", size: 14 })),
            field("Agent pool", h("input", { name: "pool", value: s.pool, size: 10 })),
            field("Branch", h("input", { name: "ref", value: s.ref || "", placeholder: app.defaultRef || "default", size: 10 })),
            h("button", {}, "Save"),
            h("button", { type: "button", onclick: () => { form.reset(); editRow.hidden = true; } }, "Cancel"));
          const editRow = h("tr", { hidden: true }, h("td", { colspan: 6 }, form));
          const row = h("tr", {},
            h("td", { class: "mono" }, s.cron),
            h("td", {}, s.pool),
            h("td", {}, s.ref || app.defaultRef || "default"),
            h("td", {}, s.enabled ? when(s.nextRunAt) : "paused"),
            h("td", {}, when(s.lastRunAt)),
            h("td", {},
              h("button", { type: "button", onclick: () => { editRow.hidden = !editRow.hidden; } }, "Edit"), " ",
              h("button", { onclick: action(async () => {
                await api(`console/schedules/${s.id}`, { method: "PATCH", json: { enabled: !s.enabled } }); await reload();
              }) }, s.enabled ? "Pause" : "Resume"), " ",
              h("button", { class: "danger", onclick: action(async () => { await api(`console/schedules/${s.id}`, { method: "DELETE" }); await reload(); }) }, "Delete")));
          return [row, editRow];
        }))
        : h("p", { class: "small muted" }, "No schedules. Scheduled runs test the application's site address."),
      addSchedule);
  });

  const create = profileForm("Add profile", null, async (payload) => {
    await api(`console/applications/${app.id}/profiles`, { method: "POST", json: payload });
    toast("Profile added"); await reload();
  });
    
  return [
    profiles.length ? cards : h("p", { class: "card muted" }, "No profiles yet. Add a simple smoke profile and a comprehensive one."),
    h("h2", {}, "Add a profile"),
    h("div", { class: "card" }, create)
  ];
}

export function countsLine(c = {}) {
  return h("span", { class: "counts" }, ["passed", "failed", "skipped", "pending"].filter((s) => c[s]).map((s) => h("span", {}, badge(s), " ", c[s])));
}

async function runsTab(app) {
  const statusSel = h("select", { "aria-label": "Filter by status" },
    [["", "All statuses"], ["passed", "Passed"], ["failed", "Failed"], ["skipped", "Skipped"], ["running", "Running"], ["queued", "Queued"], ["error", "Error"]].map(([v, l]) => h("option", { value: v }, l)));
  const kindSel = h("select", { "aria-label": "Filter by kind" },
    [["", "All kinds"], ["agent", "Agent"], ["manual", "Manual"]].map(([v, l]) => h("option", { value: v }, l)));
  const table = tbl(["Started", "Profile", "Kind", "Trigger", "Status", "Results", "Agent", "Took"]);
  const tbody = table.querySelector("tbody");
  const wrap = h("div");
  const more = h("button", {}, "Load older runs");
  let allRuns = [];
  let before = null;
  let beforeId = null;

  const renderRuns = () => {
    const st = statusSel.value;
    const kd = kindSel.value;
    const shown = allRuns.filter((r) => (!st || r.status === st) && (!kd || r.kind === kd));
    tbody.replaceChildren(...shown.map((r) => h("tr", {},
      h("td", {}, h("a", { href: `#/runs/${r.id}` }, when(r.createdAt))),
      h("td", {}, r.profileName || "—"),
      h("td", {}, r.kind),
      h("td", {}, r.trigger, r.triggeredBy ? h("div", { class: "small muted" }, r.triggeredBy) : null),
      h("td", {}, badge(r.status), r.statusReason ? h("div", { class: "small muted" }, r.statusReason) : null),
      h("td", {}, countsLine(r.counts)),
      h("td", {}, r.agentName || "—"),
      h("td", {}, span(r.startedAt, r.finishedAt)))));
    wrap.replaceChildren(shown.length
      ? table
      : h("p", { class: "card muted" }, allRuns.length ? "No runs match these filters." : "No runs yet. Start one from Profiles and schedules."));
  };

  async function load() {
    // Pass beforeId alongside before so paging is stable when several runs share the same second.
    const cursor = before ? `&before=${encodeURIComponent(before)}&beforeId=${encodeURIComponent(beforeId)}` : "";
    const { runs } = await api(`console/applications/${app.id}/runs?limit=50${cursor}`);
    allRuns.push(...runs);
    if (runs.length) {
      before = runs[runs.length - 1].createdAt;
      beforeId = runs[runs.length - 1].id;
    }
    more.hidden = runs.length < 50;
    renderRuns();
  }
  statusSel.addEventListener("change", renderRuns);
  kindSel.addEventListener("change", renderRuns);
  more.addEventListener("click", action(load));
  await load();
  return [allRuns.length ? h("div", { class: "row mb10" }, statusSel, kindSel) : null, wrap, more];
}

async function buildsTab(app) {
  const { builds } = await api(`console/applications/${app.id}/builds`);
  if (!builds.length) return h("p", { class: "card muted" }, "No builds reported yet. The AT-08b SDK reports builds with a build token from Settings.");
  const q = h("input", { type: "search", placeholder: "Search build ID, commit or branch…", size: 28, "aria-label": "Search builds" });
  const branches = [...new Set(builds.map((b) => b.branch).filter(Boolean))].sort();
  const branchSel = h("select", { "aria-label": "Filter by branch" },
    h("option", { value: "" }, "All branches"), branches.map((br) => h("option", { value: br }, br)));
  const wrap = h("div");
  const renderBuilds = () => {
    const text = q.value.trim().toLowerCase();
    const br = branchSel.value;
    const shown = builds.filter((b) =>
      (!br || b.branch === br) &&
      (!text || b.buildId.toLowerCase().includes(text) || b.commit.toLowerCase().includes(text) || (b.branch || "").toLowerCase().includes(text)));
    wrap.replaceChildren(shown.length
      ? tbl(["Build", "Branch", "Commit", "Tested", "Untested", "Unchanged", "Gaps", "Updated"],
        shown.map((b) => h("tr", {},
          h("td", {}, h("a", { href: `#/apps/${app.id}/builds/${encodeURIComponent(b.buildId)}` }, b.buildId)),
          h("td", {}, b.branch || "—"),
          h("td", { class: "mono" }, b.commit),
          h("td", {}, b.components.tested),
          h("td", {}, b.components.untested ? badge("untested") : null, " ", b.components.untested),
          h("td", {}, b.components.unchanged),
          h("td", {}, b.components.gaps ? h("span", { class: "gap" }, String(b.components.gaps)) : "0"),
          h("td", {}, when(b.updatedAt)))))
      : h("p", { class: "card muted" }, "No builds match your search."));
  };
  q.addEventListener("input", renderBuilds);
  branchSel.addEventListener("change", renderBuilds);
  renderBuilds();
  return [h("div", { class: "row mb10" }, q, branches.length ? branchSel : null), wrap];
}

const GAP_LABELS = { no_tests: "no tests", failing: "failing", only_skipped: "only skipped", low_coverage: "low coverage" };

export async function buildView(appId, buildId) {
  const mount = view();
  const b = await api(`v1/builds/${encodeURIComponent(buildId)}?applicationId=${encodeURIComponent(appId)}`);
  // Change coverage of the component's changed lines, if the build report sent it.
  const coverage = (c) => c.changedLines == null || c.coveredLines == null
    ? "—"
    : h("span", { title: `${c.coveredLines} of ${c.changedLines} changed lines` },
        `${c.coveredLines}/${c.changedLines}`, " ", h("span", { class: "muted" }, `(${c.changedLines ? pct(c.coveredLines / c.changedLines) : "—"})`));
  const files = (c) => c.changedFiles && c.changedFiles.length
    ? h("details", { class: "build-files" },
        h("summary", { class: "small muted" }, `${c.changedFiles.length} changed ${c.changedFiles.length === 1 ? "file" : "files"}`),
        h("ul", { class: "build-file-list small mono" }, c.changedFiles.map((f) => h("li", {}, f))))
    : null;
  mount(
    breadcrumb(h("a", { href: `#/apps/${appId}/builds` }, "Builds"), h("span", {}, b.buildId)),
    h("div", { class: "eyebrow" }, "BUILD ARTIFACT"),
    h("h1", {}, `Build ${b.buildId}`),
    h("p", { class: "mono small muted" }, `commit ${b.commit}${b.branch ? ` · branch ${b.branch}` : ""} · reported ${when(b.createdAt)} · updated ${when(b.updatedAt)}`),
    tbl(["Component", "Changed", "State", "Coverage", "Gap", "Tests"],
      b.components.map((c) => h("tr", {},
        h("td", {}, c.name, files(c)),
        h("td", {}, c.changed ? "yes" : "no"),
        h("td", {}, badge(c.state)),
        h("td", {}, coverage(c)),
        h("td", {}, c.gap ? h("span", { class: "gap" }, GAP_LABELS[c.gap] || c.gap) : "—"),
        h("td", {}, c.tests.length ? c.tests.map((t) => h("div", {}, badge(t.status), " ", t.name)) : "—")))));
}

async function settingsTab(app) {
  const reload = () => appView(app.id, "settings");
  const edit = h("form", { class: "stack", onsubmit: action(async (e) => {
    await api(`console/applications/${app.id}`, { method: "PATCH", json: formData(e.target) }); toast("Saved"); await reload();
  }) },
    field("Name", h("input", { name: "name", value: app.name, required: true })),
    field("Test repository (agents clone it)", h("input", { name: "repoUrl", value: app.repoUrl })),
    field("Default branch", h("input", { name: "defaultRef", value: app.defaultRef || "" })),
    field("Site under test (agents pass it to tests as BASE_URL; runs can override it)", h("input", { name: "targetUrl", value: app.targetUrl || "", placeholder: "https://release-9.4.0.example.cloud" })),
    field("Owner", h("input", { name: "owner", value: app.owner })),
    h("div", {}, h("button", { class: "primary" }, "Save")));
    
  const { tokens } = await api(`console/applications/${app.id}/build-tokens`);
  const shown = h("div");
  const tokensWrap = h("div");
  const renderTokens = (list) => {
    tokensWrap.replaceChildren(list.length ? tbl(["Name", "Created", "Last used", ""],
      list.map((t) => h("tr", {},
        h("td", {}, t.name),
        h("td", {}, when(t.createdAt), h("div", { class: "small muted" }, t.createdBy)),
        h("td", {}, when(t.lastUsedAt)),
        h("td", {}, t.revokedAt ? badge("revoked") : h("button", { class: "danger", onclick: action(async () => {
          if (!confirm(`Revoke ${t.name}?`)) return;
          await api(`console/build-tokens/${t.id}/revoke`, { method: "POST" }); await reload();
        }) }, "Revoke")))), { class: "mt10" }) : "");
  };
  renderTokens(tokens);

  const newTok = h("form", { class: "inline", onsubmit: action(async (e) => {
    const t = await api(`console/applications/${app.id}/build-tokens`, { method: "POST", json: formData(e.target) });
    shown.replaceChildren(secretBox(`Build token "${t.name}" (shown once)`, t.buildToken, "Store it as a CI secret. It only works for this application."));
    e.target.reset();
    const latest = await api(`console/applications/${app.id}/build-tokens`);
    renderTokens(latest.tokens);
  }) },
    field("Name", h("input", { name: "name", required: true, placeholder: "GitHub Actions" })),
    h("button", { class: "primary" }, "New build token"));
    
  const confirmName = h("input", { placeholder: app.name, "aria-label": "Confirm application name" });
  const del = h("button", { class: "danger", onclick: action(async () => {
    if (confirmName.value !== app.name) throw new Error("Type the application's name to delete it");
    await api(`console/applications/${app.id}`, { method: "DELETE" }); location.hash = "#/";
  }) }, "Delete application");

  return [
    h("div", { class: "card" }, edit),
    h("h2", {}, "Build tokens"),
    h("div", { class: "card" }, newTok, shown, tokensWrap),
    h("h2", {}, "Delete"),
    h("div", { class: "card" },
      h("p", { class: "small muted" }, "Deletes every case, profile, schedule, run, build and file of this application."),
      h("div", { class: "row" }, confirmName, del))
  ];
}

// ---------------------------------------------------------------------------------------------

export async function caseView(caseId) {
  const mount = view();
  const [c, { results: history }] = await Promise.all([api(`console/cases/${caseId}`), api(`console/cases/${caseId}/results?limit=20`)]);
  const app = await api(`console/applications/${c.applicationId}`);
  const typeSel = h("select", { name: "type" }, Object.entries(TYPES).map(([v, l]) => h("option", { value: v, selected: v === c.type }, l)));
  const keyField = field("Key", h("input", { name: "key", value: c.key || "", class: "mono" }));
  const shotFields = h("div", { class: "row" },
    field("Screenshot file name", h("input", { name: "screenshotName", value: c.screenshotName || "screenshot.png" })),
    field("Allowed difference (%)", h("input", { name: "thresholdPct", type: "number", step: "0.01", min: "0", max: "100", value: String(+((c.diffThreshold ?? 0.001) * 100).toFixed(4)) })));
  const sync = () => { shotFields.hidden = typeSel.value !== "screenshot"; keyField.hidden = typeSel.value === "manual"; };
  typeSel.addEventListener("change", sync);
  sync();
  const form = h("form", { class: "stack", onsubmit: action(async (e) => {
    const f = formData(e.target);
    const json = { title: f.title, ref: f.ref || null, feature: f.feature, priority: f.priority || null, description: f.description,
      steps: f.steps, expected: f.expected, scriptRef: f.scriptRef, tags: splitTags(f.tags), type: f.type };
    if (f.type !== "manual") json.key = f.key || null;
    if (f.type === "screenshot") { json.screenshotName = f.screenshotName || "screenshot.png"; if (f.thresholdPct !== undefined) json.diffThreshold = f.thresholdPct / 100; }
    await api(`console/cases/${c.id}`, { method: "PATCH", json }); toast("Saved"); await caseView(c.id);
  }) },
    h("div", { class: "row" },
      field("Type", typeSel),
      field("Case ID", h("input", { name: "ref", value: c.ref || "", class: "mono", size: 10 })),
      field("Page or feature", h("input", { name: "feature", value: c.feature })),
      field("Priority", h("select", { name: "priority" }, h("option", { value: "" }, "none"), ["P0", "P1", "P2"].map((p) => h("option", { value: p, selected: p === c.priority }, p))))),
    field("Title", h("input", { name: "title", value: c.title, required: true })),
    keyField,
    field("Description", h("textarea", { name: "description", value: c.description })),
    field("Steps", h("textarea", { name: "steps", value: c.steps })),
    field("Expected result", h("textarea", { name: "expected", value: c.expected })),
    field("Script reference", h("input", { name: "scriptRef", value: c.scriptRef })),
    field("Tags", h("input", { name: "tags", value: c.tags.join(" ") })),
    shotFields,
    h("div", { class: "row" },
      h("button", { class: "primary" }, "Save"),
      h("span", { class: "spacer" }),
      h("button", { type: "button", class: "danger", onclick: action(async () => {
        if (!confirm(`Delete "${c.title}"? Past results keep their history.`)) return;
        await api(`console/cases/${c.id}`, { method: "DELETE" }); toast("Case deleted"); location.hash = `#/apps/${app.id}/cases`;
      }) }, "Delete case")));
      
  const historyTable = history.length
    ? tbl(["When", "Run", "Result", "Details", "Took"],
      history.map((r) => h("tr", {},
        h("td", {}, when(r.at)),
        h("td", {}, h("a", { href: `#/runs/${r.runId}` }, r.profileName || r.runId),
          h("div", { class: "small muted" }, `${r.kind}, ${r.trigger}`)),
        h("td", {}, badge(r.status)),
        h("td", { class: "small" }, r.reason || "", r.project ? h("div", { class: "muted" }, r.project) : null, r.checkedBy ? h("div", { class: "muted" }, `checked by ${r.checkedBy}`) : null),
        h("td", {}, duration(r.durationMs)))))
    : h("p", { class: "small muted" }, c.type === "manual" ? "No finished manual run has included this check yet." : "No agent result has linked to this case yet. Tests link to it by reporting its case ID or by matching its key.");
    
  mount(
    breadcrumb(h("a", { href: `#/apps/${app.id}/cases` }, app.name), c.feature ? h("span", {}, c.feature) : null, h("span", {}, c.ref || c.title)),
    h("div", { class: "eyebrow" }, "TEST CASE"),
    h("div", { class: "row" },
      h("h1", {}, c.ref ? `${c.ref} · ${c.title}` : c.title),
      coverageBadge(c.coverage),
      c.lastResult ? badge(c.lastResult.status) : null),
    h("p", { class: "muted" }, TYPES[c.type], c.priority ? ` · ${c.priority}` : "", ` · from ${c.source}`, " · ", tags(c.tags)),
    h("div", { class: "card" }, h("h2", {}, "Recent results"), historyTable),
    h("div", { class: "card" }, form),
    c.type === "screenshot" ? h("div", { class: "card" }, h("h2", {}, "Approved baseline"),
      c.baseline ? [
        h("p", { class: "small muted" }, `${c.baseline.width}×${c.baseline.height}, set by ${c.baseline.approvedBy} on ${when(c.baseline.approvedAt)}. Runs fail when more than ${pct(c.diffThreshold)} of pixels differ.`),
        h("img", { class: "thumb", src: new URL(`api/console/cases/${c.id}/baseline`, location.href.split("#")[0]).href, alt: "Approved baseline" })
      ] : h("p", { class: "small muted" }, `No baseline yet. Approve ${c.screenshotName} from a run, or upload one directly below.`),
      h("form", { class: "inline mt10", onsubmit: action(async (e) => {
        e.preventDefault();
        const file = e.target.querySelector("input[type=file]").files[0];
        if (!file) { toast("Choose a PNG first", true); return; }
        await api(`console/cases/${c.id}/baseline`, { method: "POST", body: file, headers: { "Content-Type": "image/png" } });
        toast("Baseline updated"); await caseView(c.id);
      }) },
        h("input", { type: "file", accept: "image/png", "aria-label": "Baseline PNG" }),
        h("button", {}, "Upload baseline"),
        c.baseline ? h("button", { type: "button", class: "danger", onclick: action(async () => {
          if (!confirm("Remove this baseline? Future runs will have nothing to compare against until a new one is set.")) return;
          await api(`console/cases/${c.id}/baseline`, { method: "DELETE" }); toast("Baseline removed"); await caseView(c.id);
        }) }, "Clear baseline") : null)) : null);
}

export { duration };
