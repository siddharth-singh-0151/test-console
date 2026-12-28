import { action, api, ApiError, view, badge, breadcrumb, duration, fileUrl, h, lightbox, mount, pct, span, tbl, toast, when } from "./core.js";
import { countsLine } from "./app-view.js";

let timer = null;
export function stopRefresh() { if (timer) { clearTimeout(timer); timer = null; } }

function schedulePoll(runId) {
  stopRefresh();
  timer = setTimeout(async () => {
    if (location.hash !== `#/runs/${runId}`) return;
    try { await runView(runId, { polling: true }); }
    catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) return;
      if (location.hash === `#/runs/${runId}`) schedulePoll(runId);
    }
  }, 5000);
}

export async function runView(runId, { polling = false, preserveScroll = polling } = {}) {
  const mount = view();
  const prevScroll = preserveScroll ? window.scrollY : 0;
  const openDetails = polling ? [...document.querySelectorAll("main details")].map((d, i) => (d.open ? i : -1)).filter((i) => i >= 0) : [];
  const data = await api(`console/runs/${runId}`);
  const { run } = data;
  const app = await api(`console/applications/${run.applicationId}`);
  const live = run.status === "queued" || (run.status === "running" && run.kind === "agent");

  // Summary header with breadcrumbs and action buttons
  mount(
    breadcrumb(
      h("a", { href: "#/" }, "Applications"),
      h("a", { href: `#/apps/${app.id}/runs` }, `${app.name} runs`),
      h("span", {}, run.profileName || "Run")),
    h("div", { class: "eyebrow" }, "RUN DETAIL"),
    h("div", { class: "row mb12" },
      h("h1", {}, run.profileName || "Run"),
      badge(run.status),
      h("span", { class: "spacer" }),
      run.hasLog ? h("a", { class: "button", href: fileUrl(`console/runs/${run.id}/log`), target: "_blank", rel: "noopener" }, "Run log") : null,
      run.kind === "agent" && live ? h("button", { class: "danger", onclick: action(async () => {
        if (!confirm("Cancel this run? The agent is told to stop at its next heartbeat.")) return;
        await api(`console/runs/${run.id}/cancel`, { method: "POST" }); await runView(run.id);
      }) }, "Cancel run") : null,
      h("button", { class: "danger", onclick: action(async () => {
        if (!confirm("Delete this run with its results, logs and files? This can't be undone.")) return;
        stopRefresh();
        await api(`console/runs/${run.id}`, { method: "DELETE" });
        toast("Run deleted"); location.hash = `#/apps/${app.id}/runs`;
      }) }, "Delete run")),
    run.statusReason ? h("div", { class: "error-box mb16" }, run.statusReason) : null,
    summary(run, data.build, app),
    liveOutput(run),
    run.kind === "manual" ? checklist(data) : agentResults(data),
    data.build ? buildCard(data.build, app) : null);

  if (polling) {
    const details = document.querySelectorAll("main details");
    for (const idx of openDetails) if (details[idx]) details[idx].open = true;
  }
  if (preserveScroll) window.scrollTo(0, prevScroll);
  for (const pre of document.querySelectorAll("pre.live")) pre.scrollTop = pre.scrollHeight;
  stopRefresh();
  if (live && mount.current()) schedulePoll(runId);
}

function summary(run, build, app) {
  const rows = [
    ["Kind", run.kind === "agent" ? "Automated, on an agent" : "Manual checks, by a person"],
    ["Trigger", `${run.trigger}${run.triggeredBy ? ` by ${run.triggeredBy}` : ""}`],
    run.kind === "agent" ? ["Agent", run.agentName ? `${run.agentName} (pool ${run.pool})` : `waiting for an agent in pool ${run.pool}`] : null,
    run.kind === "agent" ? ["What runs", run.mode === "command" ? h("span", { class: "mono" }, run.command)
      : h("span", { class: "mono" }, `playwright test${run.paths.length ? ` ${run.paths.join(" ")}` : ""}${run.grep ? ` --grep ${run.grep}` : ""}${!run.paths.length && !run.grep ? " (all tests)" : ""}`)] : null,
    run.targetUrl ? ["Site under test", h("span", { class: "mono" }, run.targetUrl)] : null,
    run.kind === "agent" ? ["Code", h("span", { class: "mono" }, `${run.repoUrl || ""} ${run.commit ? `@ ${run.commit}` : run.ref ? `@ ${run.ref}` : "(default branch)"}${run.testedCommit ? ` → tested ${run.testedCommit}` : ""}`)] : null,
    run.buildId ? ["Build", h("a", { href: `#/apps/${app.id}/builds/${encodeURIComponent(run.buildId)}` }, run.buildId)] : null,
    ["Created", when(run.createdAt)],
    ["Started", when(run.startedAt)], ["Finished", when(run.finishedAt)], ["Took", span(run.startedAt, run.finishedAt)],
    run.reportedStatus && run.reportedStatus !== run.status ? ["Agent reported", badge(run.reportedStatus)] : null,
    ["Results", countsLine(run.counts)],
  ].filter(Boolean);
  return h("div", { class: "card" }, h("table", { class: "plain" }, h("tbody", {}, rows.map(([k, v]) => h("tr", {}, h("th", { scope: "row", class: "w160" }, k), h("td", {}, v))))));
}

const mediaSrc = (f) => fileUrl(`console/files/${f.id}`);
const isMedia = (f) => f.kind === "image" || f.kind === "video";
const mediaItems = (files) => files.map((f) => ({ src: mediaSrc(f), name: f.name, kind: f.kind }));

/** A clickable thumbnail that opens the lightbox over `items` at `idx`. Images keep the `thumb`
 *  class; a recording shows a play badge and plays full-size in the lightbox. */
function tile(f, items, idx) {
  const inner = f.kind === "video"
    ? h("span", { class: "thumb vid-thumb" }, h("span", { class: "vid-play" }, "▶"))
    : h("img", { class: "thumb", src: mediaSrc(f), alt: f.name, loading: "lazy" });
  return h("button", { type: "button", class: "tile", title: f.name, onclick: () => lightbox(items, idx) }, inner);
}

/** Wraps an existing <img> so a click opens the lightbox (used by the comparison view). */
function zoom(imgNode, items, idx) {
  return h("button", { type: "button", class: "tile", onclick: () => lightbox(items, idx) }, imgNode);
}

function fileChip(f) {
  return h("a", { class: "file-chip", href: mediaSrc(f), target: "_blank", rel: "noopener" },
    h("span", { class: "file-ico" }, "⤓"), f.name, h("span", { class: "muted" }, `${Math.ceil(f.size / 1024)} KB`));
}

/** A manual run's attachments: thumbnails or chips, each with a Remove control while the run is open. */
function manualAttachments(files, open, runId) {
  if (!files.length) return null;
  const media = files.filter(isMedia);
  const items = mediaItems(media);
  return h("div", { class: "attachments" }, files.map((f) =>
    h("div", { class: "attach-item" },
      isMedia(f) ? tile(f, items, media.indexOf(f)) : fileChip(f),
      open ? h("button", { type: "button", class: "danger small", onclick: action(async () => {
        if (!confirm(`Remove attachment ${f.name}?`)) return;
        await api(`console/files/${f.id}`, { method: "DELETE" }); toast("Attachment removed"); await runView(runId, { preserveScroll: true });
      }) }, "Remove") : null)));
}

/** The media and files of one place, inline: thumbnails that enlarge, chips for other files. */
function fileCell(files) {
  const media = files.filter(isMedia);
  const items = mediaItems(media);
  const others = files.filter((f) => !isMedia(f));
  if (!media.length && !others.length) return null;
  return h("div", { class: "filecell" },
    media.length ? h("div", { class: "thumbs" }, media.map((f, i) => tile(f, items, i))) : null,
    others.length ? h("div", { class: "chips" }, others.map(fileChip)) : null);
}

/** Every picture and recording from the run, captioned by the test that produced it. */
function visuals(results, files) {
  const media = files.filter((f) => isMedia(f) && !f.comparison);
  if (!media.length) return [];
  const items = mediaItems(media);
  const label = (f) => {
    const r = results.find((x) => x.files.includes(f.id));
    if (r) return r.caseRef ? `${r.caseRef} · ${r.caseTitle || r.name}` : (r.caseTitle || r.name);
    return f.test || "run";
  };
  return [
    h("h2", {}, `Screenshots & recordings (${media.length})`),
    h("div", { class: "card" }, h("div", { class: "gallery" },
      media.map((f, i) => h("figure", { class: "gal-item" },
        tile(f, items, i),
        h("figcaption", {},
          h("span", { class: "gal-test" }, label(f)),
          h("span", { class: "gal-file muted" }, f.name)))))),
  ];
}

function logToggle(resultId) {
  const pre = h("pre", { hidden: true });
  return h("details", { ontoggle: action(async (e) => {
    if (!e.target.open || pre.dataset.loaded) return;
    pre.textContent = await api(`console/results/${resultId}/log`); pre.dataset.loaded = "1"; pre.hidden = false;
  }) }, h("summary", { class: "small" }, "Log"), pre);
}

function agentResults({ run, results, files }) {
  const byId = Object.fromEntries(files.map((f) => [f.id, f]));
  const comparisons = files.filter((f) => f.comparison);
  const out = [];

  if (comparisons.length) {
    out.push(h("h2", {}, "Screenshot comparisons"));
    for (const f of comparisons) {
      const c = f.comparison;
      const result = results.find((r) => r.files.includes(f.id));
      const canApprove = c.status === "no_baseline" || c.status === "differs" || c.status === "size_mismatch";
      const showBaseline = c.status === "match" || c.status === "differs" || c.status === "size_mismatch";
      const approve = !canApprove ? null : h("button", { class: "primary", onclick: action(async () => {
        await api(`console/files/${f.id}/approve`, { method: "POST" }); toast("Approved as the new baseline"); await runView(run.id, { preserveScroll: true });
      }) }, "Approve as the new baseline");
      // The lightbox cycles baseline → this run → difference, in the order the figures appear.
      const items = [];
      const baselineIdx = showBaseline
        ? items.push({ src: fileUrl(`console/cases/${c.caseId}/baseline`), name: "approved baseline", kind: "image" }) - 1 : -1;
      const actualIdx = items.push({ src: mediaSrc(f), name: "this run", kind: "image" }) - 1;
      const diffIdx = c.hasDiff
        ? items.push({ src: fileUrl(`console/files/${f.id}/diff`), name: "difference", kind: "image" }) - 1 : -1;
      out.push(h("div", { class: "card" },
        h("div", { class: "row" }, h("strong", { class: "fs15" }, result ? (result.caseTitle || result.name) : f.test), badge(c.status),
          h("span", { class: "small muted" }, c.status === "match" || c.status === "differs" ? `${pct(c.ratio)} of pixels differ (allowed ${pct(c.threshold)})` : ""),
          h("span", { class: "spacer" }), approve,
          c.caseId ? h("a", { class: "small", href: `#/cases/${c.caseId}` }, "Case") : null),
        h("div", { class: "compare mt10" },
          h("figure", {}, h("figcaption", {}, "Approved baseline"), showBaseline ? zoom(h("img", { src: fileUrl(`console/cases/${c.caseId}/baseline`), alt: "baseline", loading: "lazy" }), items, baselineIdx) : h("p", { class: "small muted" }, c.status === "no_baseline" ? "None yet" : "Not compared")),
          h("figure", {}, h("figcaption", {}, `This run (${c.width ?? "?"}×${c.height ?? "?"})`), zoom(h("img", { src: mediaSrc(f), alt: "actual", loading: "lazy" }), items, actualIdx)),
          h("figure", {}, h("figcaption", {}, "Difference (red)"), c.hasDiff ? zoom(h("img", { src: fileUrl(`console/files/${f.id}/diff`), alt: "diff", loading: "lazy" }), items, diffIdx) : h("p", { class: "small muted" }, "No diff image")))));
    }
  }

  // Headline visual board: every picture and recording, captioned by its test.
  out.push(...visuals(results, files));

  out.push(h("h2", {}, "Results"));
  if (!results.length) out.push(h("p", { class: "card muted" }, run.status === "queued" ? "Waiting for an agent to pick this run up…" : run.status === "running" ? "Running. Results appear when the agent reports." : "No test results were reported."));
  else {
    const q = h("input", { type: "search", placeholder: "Search test, case, file or component…", size: 30, "aria-label": "Search results" });
    const statusSel = h("select", { "aria-label": "Filter results by status" },
      [["", "All statuses"], ["passed", "Passed"], ["failed", "Failed"], ["skipped", "Skipped"]].map(([v, l]) => h("option", { value: v }, l)));
    const table = tbl(["Status", "Test", "Duration", "Details", "Files"]);
    const tbody = table.querySelector("tbody");
    const rowFor = (r) => {
      const mine = r.files.map((id) => byId[id]).filter(Boolean);
      // Pictures and recordings live in the gallery above; the row lists only other files.
      const otherFiles = mine.filter((f) => !f.comparison && !isMedia(f));
      return h("tr", {},
        h("td", {}, badge(r.status), r.reportedStatus && r.reportedStatus !== r.status ? h("div", { class: "small muted" }, `agent: ${r.reportedStatus}`) : null),
        h("td", {}, r.caseId
          ? [h("a", { href: `#/cases/${r.caseId}` }, r.caseRef ? `${r.caseRef} · ${r.caseTitle || r.name}` : r.caseTitle || r.name),
            r.caseTitle && r.caseTitle !== r.name ? h("div", { class: "small muted" }, `test: ${r.name}`) : null]
          : h("span", {}, r.name, h("div", { class: "small muted" }, r.unknownIds.length ? `reports ${r.unknownIds.join(", ")}, not in the catalogue` : "not in the catalogue")),
          h("div", { class: "small muted mono mt6" }, [r.file, r.project].filter(Boolean).join(" · ")), r.component ? h("span", { class: "tag" }, `component:${r.component}`) : null),
        h("td", {}, duration(r.durationMs)),
        h("td", {}, r.reason ? h("div", { class: "small" }, r.reason) : null, r.error ? h("pre", {}, r.error) : null,
          checksList(r, mine), r.hasLog ? logToggle(r.id) : null),
        h("td", {}, fileCell(otherFiles)));
    };
    const renderRows = () => {
      const text = q.value.trim().toLowerCase();
      const st = statusSel.value;
      const shown = results.filter((r) => (!st || r.status === st)
        && (!text || [r.name, r.caseRef || "", r.caseTitle || "", r.file || "", r.component || ""].some((v) => v.toLowerCase().includes(text))));
      tbody.replaceChildren(...(shown.length
        ? shown.map(rowFor)
        : [h("tr", {}, h("td", { colspan: 5, class: "muted" }, "No results match these filters."))]));
    };
    q.addEventListener("input", renderRows);
    statusSel.addEventListener("change", renderRows);
    renderRows();
    out.push(h("div", { class: "row mb10" }, q, statusSel), table);
  }

  const looseOther = files.filter((f) => !f.comparison && !isMedia(f) && !results.some((r) => r.files.includes(f.id)));
  if (looseOther.length) out.push(h("h2", {}, "Other files"), h("div", { class: "card" }, h("div", { class: "chips" }, looseOther.map(fileChip))));
  return out;
}

function checklist({ run, results, files }) {
  const open = run.status === "running";
  const byId = Object.fromEntries(files.map((f) => [f.id, f]));
  const done = results.filter((r) => r.status !== "pending").length;
  const flushers = [];

  const items = results.map((r) => {
    let dirty = false;
    const notes = h("textarea", { value: r.notes || "", placeholder: "Add notes or observation…", "aria-label": "Notes", disabled: !open });
    const flushNotes = async (notify = false) => {
      if (!dirty) return;
      dirty = false;
      await api(`console/results/${r.id}`, { method: "PATCH", json: { notes: notes.value } });
      if (notify) toast("Notes saved");
    };
    notes.addEventListener("input", () => { dirty = true; });
    notes.addEventListener("change", action(() => flushNotes(true)));
    flushers.push(() => flushNotes(false));

    const set = (status) => action(async () => {
      await flushNotes(false);
      await api(`console/results/${r.id}`, { method: "PATCH", json: { status } });
      await runView(run.id, { preserveScroll: true });
    });
    const upload = h("input", { type: "file", accept: "image/*", "aria-label": "Attach a screenshot", disabled: !open, onchange: action(async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const name = file.name.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "") || "screenshot.png";
      await api(`console/results/${r.id}/files?name=${encodeURIComponent(name)}`, { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
      toast("Screenshot attached"); await runView(run.id, { preserveScroll: true });
    }) });
    const mine = r.files.map((id) => byId[id]).filter(Boolean);
    return h("div", { class: "item" },
      h("div", {},
        h("strong", { class: "fs14" }, r.caseRef ? `${r.caseRef} · ${r.caseTitle || r.name}` : r.caseTitle || r.name),
        r.steps ? h("div", { class: "steps" }, r.steps) : null,
        r.expected ? h("div", { class: "expected small" }, h("strong", {}, "Expected: "), r.expected) : null,
        h("div", { class: "mt6" }, notes),
        h("div", { class: "row small mt6" }, manualAttachments(mine, open, run.id), open ? ["Attach a screenshot: ", upload] : null),
        r.checkedBy ? h("div", { class: "small muted mt6" }, `${r.status} by ${r.checkedBy}, ${when(r.checkedAt)}`) : r.reason ? h("div", { class: "small muted mt6" }, r.reason) : null),
      h("div", { class: "row top" }, open
        ? [["passed", "Pass"], ["failed", "Fail"], ["skipped", "Skip"]].map(([s, l]) => h("button", { class: `${s === "passed" ? "pass" : s === "failed" ? "fail" : "skip"} ${r.status === s ? "on" : ""}`, onclick: set(r.status === s ? "pending" : s) }, l))
        : badge(r.status)));
  });

  return [
    h("h2", {}, "Checklist"),
    h("p", { class: "muted" }, open ? `${done} of ${results.length} checked. Unchecked items are recorded as skipped when you finish.` : "This manual run is finished."),
    h("div", { class: "card checklist" }, items),
    open ? h("div", { class: "row mt10" },
      h("button", { class: "primary", onclick: action(async () => {
        if (done < results.length && !confirm(`${results.length - done} items are unchecked and will be recorded as skipped. Finish?`)) return;
        await Promise.all(flushers.map((fn) => fn()));
        await api(`console/runs/${run.id}/finish`, { method: "POST" }); toast("Run finished"); await runView(run.id);
      }) }, "Finish run")) : null
  ];
}

function buildCard(build, app) {
  // The test count expands to that component's tests, each with its status. Build reports carry only
  // name and status per test (the AT-08b /v1/builds contract); a test's log and attached files live
  // on the agent run's results, not on the build summary.
  // Each test shows its status; when an agent run executed it (matched by build id + test name),
  // it also links to that run and shows its log and files. Tests with no agent run show status only.
  const testItem = (t) => h("li", {},
    badge(t.status), " ", t.name,
    t.result ? h("div", { class: "build-test-detail" },
      h("a", { class: "small", href: `#/runs/${t.result.runId}` }, "↗ run"),
      t.result.hasLog ? logToggle(t.result.resultId) : null,
      fileCell(t.result.files)) : null);
  const testCount = (c) => c.tests.length
    ? h("details", { class: "build-tests" },
        h("summary", {}, `${c.tests.length} ${c.tests.length === 1 ? "test" : "tests"}`),
        h("ul", { class: "build-test-list small" }, c.tests.map(testItem)))
    : "—";
  return [h("h2", {}, `Build ${build.buildId}`), tbl(["Component", "State", "Tests"],
    build.components.map((c) => h("tr", {}, h("td", {}, c.name), h("td", {}, badge(c.state)), h("td", {}, testCount(c)))))];
}

/** Output the agent streamed while running; kept when a run ends without reporting a log. */
function liveOutput(run) {
  if (!run.liveLog) return null;
  const running = run.status === "running";
  return h("div", { class: "card" },
    h("div", { class: "row" },
      h("strong", {}, running ? "Live output" : "Last output before the run ended"),
      h("span", { class: "small muted" }, running ? `updates every 5 seconds · last at ${when(run.liveLogAt)}` : when(run.liveLogAt))),
    h("pre", { class: "live mt6" }, run.liveLog));
}

/** Synapse-style evidence: each claim the test checked, with expected and actual values. */
function checksList(r, files) {
  if (!r.checks || !r.checks.length) return null;
  const passed = r.checks.filter((c) => c.pass).length;
  const byName = (name) => files.find((f) => f.name === name);
  return h("details", { open: r.status === "failed" ? true : undefined },
    h("summary", { class: "small" }, `Checks: ${passed} of ${r.checks.length} passed`),
    h("ul", { class: "checks small" }, r.checks.map((c) => h("li", { class: c.pass ? "ok" : "no" }, c.claim,
      c.expected !== undefined || c.actual !== undefined ? h("div", { class: "muted mono" }, `expected ${c.expected ?? "—"} · actual ${c.actual ?? "—"}`) : null,
      c.file && byName(c.file) ? h("div", { class: "thumbs mt6" }, tile(byName(c.file), mediaItems([byName(c.file)]), 0)) : null))));
}
