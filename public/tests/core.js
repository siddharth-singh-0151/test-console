// Shared helpers. Every element is built with h(), which only ever sets text, never HTML,
// so names, logs and errors from agents can't inject markup.

const API = new URL("api/", location.href.split("#")[0]);

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export async function api(path, { method = "GET", json, body, headers = {} } = {}) {
  const init = { method, headers: { "X-Tests-Console": "1", ...headers }, credentials: "same-origin" };
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  else if (body !== undefined) init.body = body;
  const res = await fetch(new URL(path.replace(/^\//, ""), API), init);
  if (res.status === 401) { showSignIn(); throw new ApiError(401, "unauthorized", "Sign in to Bloo Tools"); }
  const type = res.headers.get("Content-Type") || "";
  const data = type.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, data?.error?.code, data?.error?.message || `HTTP ${res.status}`);
  return data;
}

export const fileUrl = (path) => new URL(path.replace(/^\//, ""), API).href;

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "disabled" || k === "selected" || k === "required" || k === "hidden") el[k] = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(...children) {
  const main = document.getElementById("main");
  main.replaceChildren();
  append(main, children);
}

/**
 * Call at the start of a view. Returns a mount function that does nothing if the person has
 * moved to another page meanwhile, so a slow, stale render can't replace the current page.
 */
export function view() {
  const hash = location.hash || "#/";
  const show = (...children) => { if (show.current()) mount(...children); };
  show.current = () => (location.hash || "#/") === hash;
  return show;
}

export function toast(message, bad = false) {
  const icon = bad ? "✕ " : "✓ ";
  const box = h("div", { class: bad ? "bad" : "" }, icon, message);
  document.getElementById("toast").append(box);
  setTimeout(() => box.remove(), bad ? 8000 : 4000);
}

/** Runs an async action from a button or form, reporting errors as a toast. */
export function action(fn) {
  return async (event) => {
    event?.preventDefault?.();
    const target = event?.currentTarget;
    if (target && "disabled" in target) target.disabled = true;
    try { await fn(event); }
    catch (err) { toast(err.message || String(err), true); }
    finally { if (target && "disabled" in target) target.disabled = false; }
  };
}

export const badge = (status) => h("span", { class: `badge ${status}` }, String(status).replace(/_/g, " "));

/**
 * What each coverage state is called on screen. The internal names (automated, partial, manual) stay
 * as they are: they are the API field names, the CSV values and the CSS classes. "partial" is a case
 * that should be automated but that no test has reported a result for yet, so it is not half-tested.
 * The legend in app-view.js (renderSummary) describes these states in words: update it with this.
 */
export const COVERAGE_LABELS = { automated: "automated", partial: "no result", manual: "manual" };

/** A coverage badge: the same class as badge() (colours come from .badge.<state>), with the on-screen label. */
export const coverageBadge = (state) => h("span", { class: `badge ${state}` }, COVERAGE_LABELS[state] ?? String(state).replace(/_/g, " "));

/** A stacked bar of automated, partial and manual cases. Widths go through CSSOM, not style="". */
export function coverageBar(s, variant = "") {
  const total = (s.automated || 0) + (s.partial || 0) + (s.manual || 0);
  const autoPct = total ? Math.round(((s.automated || 0) / total) * 100) : 0;
  const label = `${s.automated || 0} ${COVERAGE_LABELS.automated} (${autoPct}%), ${s.partial || 0} ${COVERAGE_LABELS.partial}, ${s.manual || 0} ${COVERAGE_LABELS.manual}`;
  const bar = h("span", { class: `covbar ${variant}`, role: "img", "aria-label": label, title: label });
  for (const k of ["automated", "partial", "manual"]) {
    if (!s[k]) continue;
    const seg = h("span", { class: `seg ${k}` });
    seg.style.flexGrow = String(s[k]);
    bar.append(seg);
  }
  return bar;
}

/** Metric card for top summary metrics */
export function metricCard(label, val, sub = null) {
  return h("div", { class: "metric-card" },
    h("span", { class: "metric-label" }, label),
    h("span", { class: "metric-val" }, String(val)),
    sub ? h("span", { class: "metric-sub" }, sub) : null);
}

/** Breadcrumb navigation bar */
export function breadcrumb(...items) {
  const nodes = [];
  items.forEach((item, idx) => {
    if (idx > 0) nodes.push(h("span", { class: "breadcrumb-sep" }, "/"));
    nodes.push(item);
  });
  return h("nav", { class: "breadcrumb" }, ...nodes);
}

/** Downloads rows as CSV. Cells that a spreadsheet would run as a formula are prefixed with '. */
export function downloadCsv(filename, rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = h("a", { href: url, download: filename.replace(/[^\w.-]+/g, "-") });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const tags = (list) => (list || []).map((t) => h("span", { class: "tag" }, t));

export function when(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function duration(ms) {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function span(startIso, endIso) {
  if (!startIso || !endIso) return "—";
  return duration(Date.parse(endIso) - Date.parse(startIso));
}

export const pct = (r) => (r === null || r === undefined ? "—" : `${(r * 100).toFixed(2).replace(/\.?0+$/, "")}%`);

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "number") out[el.name] = el.value === "" ? undefined : Number(el.value);
    else out[el.name] = el.value;
  }
  return out;
}

export function field(label, input) {
  return h("label", {}, label, input);
}

/** Accessible data table with <thead>, <th scope="col">, and <tbody>. */
export function tbl(headers, rows = [], attrs = {}) {
  const head = h("thead", {}, h("tr", {}, headers.map((t) => h("th", { scope: "col" }, t))));
  const body = h("tbody", {}, rows);
  return h("table", attrs, head, body);
}

export function secretBox(title, value, note) {
  const input = h("input", { class: "mono", value, readonly: true, size: Math.min(value.length, 70) });
  return h("div", { class: "secret" },
    h("strong", {}, title), h("div", { class: "row" }, input,
      h("button", { type: "button", onclick: action(async () => { await navigator.clipboard.writeText(value); toast("Copied"); }) }, "Copy")),
    h("div", { class: "small muted" }, note));
}

/**
 * Full-size image/recording viewer. `items` is a list of { src, name, kind } ("image" or
 * "video"); opens at `index`. Esc or a click on the backdrop closes it; ‹ › or the arrow keys
 * move through the set. One overlay at a time.
 */
export function lightbox(items, index = 0) {
  if (!Array.isArray(items) || !items.length) return;
  document.querySelector(".lb-overlay")?.remove();
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let i = Math.max(0, Math.min(index, items.length - 1));
  const stage = h("div", { class: "lb-stage" });
  const caption = h("div", { class: "lb-caption" });
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
    if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  };
  const go = (d) => { i = (i + d + items.length) % items.length; render(); };
  const onKey = (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "Tab") {
      const focusable = [...overlay.querySelectorAll("button:not([hidden]), a[href], video[controls]")].filter((el) => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  const prev = h("button", { class: "lb-nav", "aria-label": "Previous", onclick: (e) => { e.stopPropagation(); go(-1); } }, "‹");
  const next = h("button", { class: "lb-nav", "aria-label": "Next", onclick: (e) => { e.stopPropagation(); go(1); } }, "›");
  const closeBtn = h("button", { class: "lb-close", "aria-label": "Close", onclick: close }, "✕");
  const render = () => {
    const it = items[i];
    stage.replaceChildren(it.kind === "video"
      ? h("video", { class: "lb-media", src: it.src, controls: true, autoplay: true, loop: true, muted: true, playsinline: true })
      : h("img", { class: "lb-media", src: it.src, alt: it.name || "" }));
    caption.replaceChildren(
      h("span", { class: "lb-name" }, it.name || ""),
      items.length > 1 ? h("span", { class: "lb-counter" }, `${i + 1} / ${items.length}`) : null,
      h("a", { class: "lb-open", href: it.src, target: "_blank", rel: "noopener" }, "Open original ↗"));
    prev.hidden = next.hidden = items.length < 2;
  };
  const overlay = h("div", { class: "lb-overlay", role: "dialog", "aria-modal": "true", "aria-label": "Media viewer", onclick: close },
    closeBtn,
    prev,
    h("div", { class: "lb-frame", onclick: (e) => e.stopPropagation() }, stage, caption),
    next);
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  render();
  closeBtn.focus();
}

function showSignIn() {
  mount(h("div", { class: "card" }, h("h1", {}, "Sign in"),
    h("p", {}, "The test console uses the Bloo Tools sign-in. ", h("a", { href: `/login?next=${encodeURIComponent(location.pathname + location.hash)}` }, "Sign in to Bloo Tools"), ".")));
}
