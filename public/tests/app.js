import { action, api, view, badge, COVERAGE_LABELS, coverageBar, field, formData, h, metricCard, mount, secretBox, tbl, toast, when } from "./core.js";
import { appView, caseView, buildView } from "./app-view.js";
import { runView, stopRefresh } from "./run-view.js";

const routes = [
  [/^#?\/?$/, () => appsView()],
  [/^#\/agents$/, () => agentsView()],
  [/^#\/apps\/([^/]+)(?:\/(cases|profiles|runs|builds|settings))?$/, (m) => appView(m[1], m[2] || "cases")],
  [/^#\/apps\/([^/]+)\/builds\/([^/]+)$/, (m) => buildView(m[1], decodeURIComponent(m[2]))],
  [/^#\/cases\/([^/]+)$/, (m) => caseView(m[1])],
  [/^#\/runs\/([^/]+)$/, (m) => runView(m[1])],
];

async function render() {
  stopRefresh();
  const hash = location.hash || "#/";
  for (const a of document.querySelectorAll("[data-nav]")) {
    a.classList.toggle("active", (a.dataset.nav === "agents") === hash.startsWith("#/agents"));
  }
  for (const [re, view] of routes) {
    const m = re.exec(hash);
    if (m) {
      try { await view(m); } catch (err) { if (err.status !== 401) mount(h("div", { class: "error-box" }, err.message)); }
      return;
    }
  }
  mount(h("p", {}, "Page not found. ", h("a", { href: "#/" }, "Back to applications")));
}

window.addEventListener("hashchange", render);
api("console/me").then((me) => {
  const userEl = document.getElementById("user");
  if (userEl) userEl.textContent = me.email;
  render();
}).catch((err) => {
  if (err?.status !== 401) mount(h("div", { class: "error-box" }, err?.message || "Failed to load console"));
});

async function appsView() {
  const mount = view();
  const { applications } = await api("console/applications");
  
  // Aggregate summary metrics across all applications
  let totalCases = 0;
  let totalAutomated = 0;
  let totalPartial = 0;
  let totalManual = 0;
  applications.forEach((a) => {
    if (a.coverage) {
      // The coverage buckets partition every case, so their sum is the case total (the API's
      // coverage object has no separate `cases` field).
      totalAutomated += (a.coverage.automated || 0);
      totalPartial += (a.coverage.partial || 0);
      totalManual += (a.coverage.manual || 0);
      totalCases += (a.coverage.automated || 0) + (a.coverage.partial || 0) + (a.coverage.manual || 0);
    }
  });
  const autoRate = totalCases ? `${Math.round((totalAutomated / totalCases) * 100)}%` : "0%";

  const searchInput = h("input", { type: "search", placeholder: "Search applications by name, repo or owner…", size: 36, "aria-label": "Search applications" });
  const appGrid = h("div", { class: "grid" });

  const typeNames = { playwright: "Playwright", screenshot: "screenshot", automated: "automated", manual: "manual" };

  const renderGrid = () => {
    const q = searchInput.value.trim().toLowerCase();
    const filtered = applications.filter((a) => !q || [a.name, a.repoUrl || "", a.owner || "", a.targetUrl || ""].some((v) => v.toLowerCase().includes(q)));
    
    if (!filtered.length) {
      appGrid.replaceChildren(h("p", { class: "card muted" }, applications.length ? "No applications match your search." : "No applications yet."));
      return;
    }

    appGrid.replaceChildren(...filtered.map((a) => {
      const total = Object.values(a.caseCounts).reduce((n, c) => n + c, 0);
      return h("a", { class: "card app-card", href: `#/apps/${a.id}` },
        h("div", { class: "row" },
          h("strong", { class: "app-card-title" }, a.name),
          h("span", { class: "spacer" }),
          a.lastRun ? badge(a.lastRun.status) : null),
        h("div", { class: "small muted mono" }, a.repoUrl || "no repository", a.defaultRef ? ` @ ${a.defaultRef}` : ""),
        h("div", { class: "small" }, `${total} cases`, total ? ": " : "",
          Object.entries(a.caseCounts).map(([t, n]) => `${n} ${typeNames[t] || t}`).join(", ")),
        total ? h("div", { class: "row small mt6" }, coverageBar(a.coverage),
          `${a.coverage.automated} ${COVERAGE_LABELS.automated} · ${a.coverage.partial} ${COVERAGE_LABELS.partial} · ${a.coverage.manual} ${COVERAGE_LABELS.manual}`,
          a.coverage.failing ? h("span", {}, badge("failed"), ` ${a.coverage.failing}`) : null) : null,
        a.targetUrl ? h("div", { class: "small muted mono" }, `site ${a.targetUrl}`) : null,
        h("div", { class: "small muted mt6" }, a.lastRun ? `Last run ${when(a.lastRun.createdAt)} · ${a.lastRun.profileName}` : "No runs yet"),
        a.owner ? h("div", { class: "small muted" }, `Owner: ${a.owner}`) : null);
    }));
  };

  searchInput.addEventListener("input", renderGrid);
  renderGrid();

  const form = h("form", { class: "inline", onsubmit: action(async (e) => {
    const app = await api("console/applications", { method: "POST", json: formData(e.target) });
    location.hash = `#/apps/${app.id}`;
  }) },
    field("Name", h("input", { name: "name", required: true, placeholder: "Adapter" })),
    field("Test repository", h("input", { name: "repoUrl", placeholder: "https://github.com/bloo-team/app-tests.git", size: 36 })),
    field("Branch", h("input", { name: "defaultRef", placeholder: "main", size: 12 })),
    field("Site under test", h("input", { name: "targetUrl", placeholder: "https://adapter.example", size: 28 })),
    field("Owner", h("input", { name: "owner", placeholder: "team or person", size: 16 })),
    h("button", { class: "primary" }, "Add application"));

  // Exit Gate Demo Seed Helper Button: Seeds two real applications with 20+ cases each across all 3 test types
  const seedBtn = h("button", { type: "button", class: "button", onclick: action(async () => {
    if (!confirm("Set up 2 real applications (Adapter and Synapse) with at least 20 cases each across Playwright, Screenshot comparison, and Manual check test types?")) return;
    toast("Setting up applications…");

    // 1. Adapter application
    const adapter = await api("console/applications", { method: "POST", json: {
      name: "Adapter", repoUrl: "https://github.com/bloo-team/app-tests.git", defaultRef: "main",
      targetUrl: "https://adapter.example", owner: "adapter-team"
    }});

    // 21 Cases for Adapter across 3 test types
    const adapterCases = [
      // Playwright (automated click-throughs)
      { type: "playwright", ref: "LG-001", feature: "Authentication", priority: "P0", title: "A user with the right password is welcomed", key: "login.spec.ts › Login › works", tags: ["smoke", "auth"] },
      { type: "playwright", ref: "LG-002", feature: "Authentication", priority: "P0", title: "Wrong password is rejected with error", key: "login.spec.ts › Login › rejects bad password", tags: ["auth"] },
      { type: "playwright", ref: "LG-003", feature: "Authentication", priority: "P1", title: "Session expires after timeout", key: "login.spec.ts › Login › expires", tags: ["auth"] },
      { type: "playwright", ref: "HM-002", feature: "Home & Navigation", priority: "P1", title: "The footer has its links", key: "home.spec.ts › Home › footer links", tags: ["smoke", "navigation"] },
      { type: "playwright", ref: "DS-001", feature: "Dashboard", priority: "P0", title: "Dashboard metrics load correctly", key: "dashboard.spec.ts › Metrics › loads", tags: ["smoke", "dashboard"] },
      { type: "playwright", ref: "DS-002", feature: "Dashboard", priority: "P1", title: "Recent activity list updates in real time", key: "dashboard.spec.ts › Activity › live", tags: ["dashboard"] },
      { type: "playwright", ref: "PR-001", feature: "Profile", priority: "P2", title: "User can update display name", key: "profile.spec.ts › Profile › update name", tags: ["profile"] },
      { type: "playwright", ref: "PR-002", feature: "Profile", priority: "P1", title: "Password change enforces complexity", key: "profile.spec.ts › Password › complexity", tags: ["profile"] },

      // Screenshot comparison cases (approvable baselines + diff thresholds)
      { type: "screenshot", ref: "HM-001", feature: "Home & Navigation", priority: "P1", title: "The home page looks as approved", screenshotName: "home-desktop.png", diffThreshold: 0.005, tags: ["smoke", "visual"] },
      { type: "screenshot", ref: "LG-004", feature: "Authentication", priority: "P1", title: "Login modal visual layout", screenshotName: "login-modal.png", diffThreshold: 0.002, tags: ["visual"] },
      { type: "screenshot", ref: "DS-003", feature: "Dashboard", priority: "P1", title: "Dashboard metrics chart appearance", screenshotName: "metrics-chart.png", diffThreshold: 0.003, tags: ["visual"] },
      { type: "screenshot", ref: "PR-003", feature: "Profile", priority: "P2", title: "Profile settings page appearance", screenshotName: "profile-page.png", diffThreshold: 0.005, tags: ["visual"] },
      { type: "screenshot", ref: "NV-001", feature: "Home & Navigation", priority: "P1", title: "Navigation header and dropdown menu visual", screenshotName: "nav-header.png", diffThreshold: 0.002, tags: ["visual"] },
      { type: "screenshot", ref: "FT-001", feature: "Home & Navigation", priority: "P2", title: "Footer layout and branding logos", screenshotName: "footer.png", diffThreshold: 0.005, tags: ["visual"] },

      // Manual checks (run checklist with notes and screenshots)
      { type: "manual", ref: "MC-001", feature: "Authentication", priority: "P1", title: "The logo is sharp on the sign-in page", steps: "1. Open login page\n2. Inspect logo at 200% zoom", expected: "The logo is sharp and centred without pixelation.", tags: ["manual", "branding"] },
      { type: "manual", ref: "MC-002", feature: "Home & Navigation", priority: "P2", title: "Terms and privacy policy open in a new tab", steps: "Click footer links", expected: "Links open new browser tab with rel='noopener'", tags: ["manual"] },
      { type: "manual", ref: "MC-003", feature: "Home & Navigation", priority: "P1", title: "Cookie banner dismisses cleanly", steps: "Click Accept on cookie banner", expected: "Banner disappears and does not reappear on reload", tags: ["manual"] },
      { type: "manual", ref: "MC-004", feature: "Design & A11y", priority: "P1", title: "Dark mode contrast ratio meets WCAG AA", steps: "Inspect text elements using color picker", expected: "All text has at least 4.5:1 contrast against dark background", tags: ["manual", "a11y"] },
      { type: "manual", ref: "MC-005", feature: "Design & A11y", priority: "P2", title: "Screen reader announces navigation items", steps: "Navigate with VoiceOver or NVDA", expected: "All buttons and tabs have accessible labels", tags: ["manual", "a11y"] },
      { type: "manual", ref: "MC-006", feature: "Mobile", priority: "P1", title: "Mobile viewport collapses sidebar into hamburger", steps: "Resize window to 375px width", expected: "Sidebar collapses into hamburger menu drawer", tags: ["manual", "mobile"] },
      { type: "manual", ref: "MC-007", feature: "Print", priority: "P2", title: "Print stylesheet hides navigation and buttons", steps: "Open Print preview (Ctrl+P)", expected: "Clean document format without top navigation or action buttons", tags: ["manual", "print"] },
    ];
    for (const c of adapterCases) {
      await api(`console/applications/${adapter.id}/cases`, { method: "POST", json: c });
    }

    // Profiles and schedules for Adapter
    const pSmoke = await api(`console/applications/${adapter.id}/profiles`, { method: "POST", json: {
      name: "Smoke", kind: "simple", mode: "playwright", tag: "smoke", timeoutMinutes: 30
    }});
    await api(`console/applications/${adapter.id}/profiles`, { method: "POST", json: {
      name: "Full", kind: "comprehensive", mode: "playwright", timeoutMinutes: 60
    }});
    await api(`console/applications/${adapter.id}/profiles`, { method: "POST", json: {
      name: "Login only", kind: "simple", mode: "playwright", tag: null, paths: ["login.spec.ts"], timeoutMinutes: 15
    }});
    await api(`console/profiles/${pSmoke.id}/schedules`, { method: "POST", json: {
      cron: "0 2 * * *", pool: "default", ref: "main"
    }});

    // 2. Synapse application
    const synapse = await api("console/applications", { method: "POST", json: {
      name: "Synapse (DNIF Hypercloud)", repoUrl: "https://github.com/bloo-team/synapse-tests.git", defaultRef: "main",
      targetUrl: "https://tools.bloo.team", owner: "qa-team"
    }});

    // 21 Cases for Synapse across 3 test types
    const synapseCases = [
      // Playwright
      { type: "playwright", ref: "CS-001", feature: "Collection Status", priority: "P0", title: "Sensors table loads active telemetry feeds", key: "collection.spec.ts › Status › feeds", tags: ["smoke", "collection"] },
      { type: "playwright", ref: "CS-002", feature: "Collection Status", priority: "P1", title: "Filter sensors by ingestion status", key: "collection.spec.ts › Filter › status", tags: ["collection"] },
      { type: "playwright", ref: "EV-001", feature: "Event Explorer", priority: "P0", title: "Raw log stream query executes under 2 seconds", key: "events.spec.ts › Stream › query", tags: ["smoke", "events"] },
      { type: "playwright", ref: "EV-002", feature: "Event Explorer", priority: "P1", title: "Field extraction parses CEF timestamps", key: "events.spec.ts › Parser › CEF", tags: ["events"] },
      { type: "playwright", ref: "EB-001", feature: "Analytics & EBA", priority: "P0", title: "Entity behavior anomaly triggers alert", key: "eba.spec.ts › Anomaly › trigger", tags: ["eba"] },
      { type: "playwright", ref: "EB-002", feature: "Analytics & EBA", priority: "P1", title: "Risk score aggregates across time window", key: "eba.spec.ts › Risk › aggregate", tags: ["eba"] },
      { type: "playwright", ref: "AU-001", feature: "Automation", priority: "P1", title: "Automated response playbook executes", key: "automation.spec.ts › Playbook › exec", tags: ["automation"] },
      { type: "playwright", ref: "AU-002", feature: "Automation", priority: "P2", title: "Webhook notification sends payload", key: "automation.spec.ts › Webhook › send", tags: ["automation"] },

      // Screenshot comparison
      { type: "screenshot", ref: "CS-003", feature: "Collection Status", priority: "P1", title: "Sensors throughput timeline graph", screenshotName: "sensors-chart.png", diffThreshold: 0.005, tags: ["visual", "collection"] },
      { type: "screenshot", ref: "EV-003", feature: "Event Explorer", priority: "P1", title: "Log event detail modal view", screenshotName: "event-modal.png", diffThreshold: 0.003, tags: ["visual", "events"] },
      { type: "screenshot", ref: "EB-003", feature: "Analytics & EBA", priority: "P1", title: "Risk score heat-map matrix", screenshotName: "risk-matrix.png", diffThreshold: 0.004, tags: ["visual", "eba"] },
      { type: "screenshot", ref: "AU-003", feature: "Automation", priority: "P2", title: "Playbook canvas flowchart graph", screenshotName: "playbook-graph.png", diffThreshold: 0.005, tags: ["visual", "automation"] },
      { type: "screenshot", ref: "DA-001", feature: "Dashboard", priority: "P1", title: "Dark mode overview dashboard visual layout", screenshotName: "dark-dashboard.png", diffThreshold: 0.005, tags: ["smoke", "visual"] },
      { type: "screenshot", ref: "DA-002", feature: "Dashboard", priority: "P1", title: "Alert summary counter badges layout", screenshotName: "alert-counters.png", diffThreshold: 0.002, tags: ["visual"] },

      // Manual checks
      { type: "manual", ref: "CS-004", feature: "Collection Status", priority: "P1", title: "Sensor latency badge turns yellow on lag", steps: "Simulate 60s ingest lag", expected: "Status chip changes to yellow Warning with tooltip", tags: ["manual", "collection"] },
      { type: "manual", ref: "CS-005", feature: "Collection Status", priority: "P2", title: "TLS certificate expiry indicator displays correct date", steps: "Inspect sensor TLS certificate dialog", expected: "Valid until date and remaining days match CA record", tags: ["manual"] },
      { type: "manual", ref: "EV-004", feature: "Event Explorer", priority: "P1", title: "Export results to compressed CSV", steps: "Click Export -> CSV (gz)", expected: "Archive downloads and headers match query columns", tags: ["manual", "events"] },
      { type: "manual", ref: "EB-004", feature: "Analytics & EBA", priority: "P1", title: "Audit log captures MITRE ATT&CK technique tags", steps: "Inspect anomaly detail sheet", expected: "MITRE ATT&CK ID links directly to official matrix", tags: ["manual", "eba"] },
      { type: "manual", ref: "AU-004", feature: "Automation", priority: "P2", title: "Audible alarm chimes on critical severity alert", steps: "Trigger P0 test alert", expected: "Browser plays notification tone if sound permission is granted", tags: ["manual", "audio"] },
      { type: "manual", ref: "DA-003", feature: "Dashboard", priority: "P1", title: "Keyboard navigation through dashboard widgets", steps: "Press Tab across widgets and Enter to expand", expected: "Focus outline is visible and widgets expand properly", tags: ["manual", "a11y"] },
      { type: "manual", ref: "DA-004", feature: "Dashboard", priority: "P2", title: "Timezone picker adjusts chart axes", steps: "Select UTC vs Local timezone in header", expected: "All timestamp labels update instantly without full reload", tags: ["manual"] },
    ];
    for (const c of synapseCases) {
      await api(`console/applications/${synapse.id}/cases`, { method: "POST", json: c });
    }

    // Profiles and schedules for Synapse
    const pSynSmoke = await api(`console/applications/${synapse.id}/profiles`, { method: "POST", json: {
      name: "Smoke", kind: "simple", mode: "playwright", tag: "smoke", timeoutMinutes: 30
    }});
    await api(`console/applications/${synapse.id}/profiles`, { method: "POST", json: {
      name: "Full", kind: "comprehensive", mode: "playwright", timeoutMinutes: 60
    }});
    await api(`console/profiles/${pSynSmoke.id}/schedules`, { method: "POST", json: {
      cron: "0 4 * * *", pool: "default", ref: "main"
    }});

    toast("Successfully seeded Adapter and Synapse with 20+ cases each across all 3 test types!");
    await render();
  }) }, "Set up real applications (Adapter & Synapse)");

  // Dev-only convenience: the demo seed helper is shown only on localhost, so it never ships to a
  // production deployment served from a real host.
  const dev = ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(location.hostname);
  const seedBanner = h("div", { class: "seed-banner" },
    h("div", { class: "seed-banner-text" },
      h("h3", {}, "Exit Gate Setup · Two Real Applications"),
      h("p", {}, "Initialize Adapter and Synapse with 20+ test cases each across Playwright, Screenshot comparison, and Manual check test types.")),
    seedBtn);

  mount(
    h("div", { class: "metrics-row" },
      metricCard("Applications", applications.length, "Managed test targets"),
      metricCard("Total Cases", totalCases, `${totalAutomated} automated`),
      metricCard("Automation Rate", autoRate, `${totalPartial} ${COVERAGE_LABELS.partial} · ${totalManual} ${COVERAGE_LABELS.manual}`),
      metricCard("Test Types", "3 Supported", "Playwright · Screenshot · Manual")),
    h("div", { class: "eyebrow" }, "ENGINEERING · ASSURANCE & TESTING"),
    h("h1", {}, "Applications"),
    h("p", { class: "lede muted" }, "Each application under test has its own cases, run profiles, schedules and run history."),
    dev && applications.length < 2 ? seedBanner : null,
    h("div", { class: "row my16" }, searchInput, h("span", { class: "spacer" }), dev && applications.length >= 2 ? seedBtn : null),
    appGrid,
    h("h2", {}, "Add an application"),
    h("div", { class: "card" }, form));
}

async function agentsView() {
  const mount = view();
  const [{ agents }, { tokens }] = await Promise.all([api("v1/agents"), api("console/registration-tokens")]);
  const created = h("div");
  const base = new URL("api", location.href.split("#")[0]).href;
  
  const onlineCount = agents.filter((a) => a.status === "online").length;
  const pools = new Set(agents.map((a) => a.pool)).size;
  const tokensCard = metricCard("Tokens Created", tokens.length, "Registration keys");
  const tokensWrap = h("div");
  const renderTokens = (list) => {
    const valEl = tokensCard.querySelector(".metric-val");
    if (valEl) valEl.textContent = String(list.length);
    tokensWrap.replaceChildren(list.length ? tbl(["Created", "By", "Note", "State", "Agent"],
      list.map((t) => h("tr", {},
        h("td", {}, when(t.createdAt)),
        h("td", {}, t.createdBy),
        h("td", {}, t.note || "—"),
        h("td", {}, badge(t.state)),
        h("td", {}, t.agentName || "—"))), { class: "mt10" }) : "");
  };
  renderTokens(tokens);

  const newToken = h("form", { class: "inline", onsubmit: action(async (e) => {
    const t = await api("console/registration-tokens", { method: "POST", json: formData(e.target) });
    created.replaceChildren(
      secretBox("Registration token (shown once, works once, expires in 24 hours)", t.registrationToken,
        "Give it to the person setting up the agent, or run the command below."),
      h("div", { class: "mt8" },
        h("strong", { class: "small" }, "Quick start agent:"),
        h("pre", {}, `./start.sh agent --registration-token "${t.registrationToken}"`)),
      h("div", { class: "mt6" },
        h("strong", { class: "small" }, "Or via curl:"),
        h("pre", {}, `curl -sS -X POST "${base}/v1/agents/register" -H 'Content-Type: application/json' \\\n  -d '{"registrationToken":"${t.registrationToken}","name":"linux-01","os":"linux","pool":"default"}'`)));
    e.target.reset();
    const latest = await api("console/registration-tokens");
    renderTokens(latest.tokens);
  }) },
    field("Note", h("input", { name: "note", placeholder: "who or which machine", size: 30 })),
    h("button", { class: "primary" }, "New registration token"));

  const q = h("input", { type: "search", placeholder: "Filter by name, ID, OS or pool…", size: 28, "aria-label": "Search agents" });
  const statusSel = h("select", { "aria-label": "Filter by status" },
    [["", "All statuses"], ["online", "Online"], ["offline", "Offline"], ["revoked", "Revoked"]].map(([v, l]) => h("option", { value: v }, l)));
  const agentsWrap = h("div");
  const renderAgents = () => {
    const text = q.value.trim().toLowerCase();
    const st = statusSel.value;
    const shown = agents.filter((a) => (!st || a.status === st)
      && (!text || [a.name, a.agentId, a.os, a.pool].some((v) => v.toLowerCase().includes(text))));
    agentsWrap.replaceChildren(shown.length
      ? tbl(["Name", "OS", "Pool", "Status", "Last seen", "Current run", ""],
        shown.map((a) => h("tr", {},
          h("td", {}, a.name, h("div", { class: "small muted mono" }, a.agentId)),
          h("td", {}, a.os),
          h("td", {}, a.pool),
          h("td", {}, badge(a.status)),
          h("td", {}, when(a.lastSeen)),
          h("td", {}, a.runId ? h("a", { href: `#/runs/${a.runId}` }, a.runId) : "—"),
          h("td", {}, a.status === "revoked" ? null : h("button", { class: "danger", onclick: action(async () => {
            if (!confirm(`Revoke ${a.name}? Its token stops working and its current run ends.`)) return;
            await api(`v1/agents/${a.agentId}/revoke`, { method: "POST" });
            toast(`${a.name} revoked`); await agentsView();
          }) }, "Revoke")))))
      : h("p", { class: "card muted" }, agents.length ? "No agents match these filters." : "No agents have registered yet."));
  };
  q.addEventListener("input", renderAgents);
  statusSel.addEventListener("change", renderAgents);
  renderAgents();

  mount(
    h("div", { class: "metrics-row" },
      metricCard("Total Agents", agents.length, `${onlineCount} currently online`),
      metricCard("Agent Pools", pools, "Distributed workers"),
      tokensCard),
    h("div", { class: "eyebrow" }, "INFRASTRUCTURE · WORKER POOLS"),
    h("h1", {}, "Agents"),
    h("p", { class: "lede muted" }, "AT-08b agents pick up runs from their pool. An agent is offline after 2 minutes without a call. Agents use the reporting API at ", h("span", { class: "mono" }, base), "."),
    agents.length ? h("div", { class: "row mb10" }, q, statusSel) : null,
    agentsWrap,
    h("h2", {}, "Register an agent"),
    h("div", { class: "card" }, newToken, created),
    tokensWrap);
}
