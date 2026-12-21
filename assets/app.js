// SentinelPay UI. All rendering uses textContent / createElement(NS) —
// imported transaction data is never injected as HTML.
import {
  RULES,
  DEFAULT_THRESHOLD,
  scoreBatch,
  evaluateThreshold,
  sweepThresholds,
  parseImport,
} from "../src/engine.js";
import { SAMPLE_CASES } from "../src/sample-data.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

const state = {
  scored: [],
  source: "",
  threshold: DEFAULT_THRESHOLD,
  selectedId: null,
  search: "",
  band: "all",
  alertsOnly: false,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

const pct = (value) => (value === null ? "n/a" : `${Math.round(value * 100)}%`);
const money = (s) =>
  `${s.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${s.currency}`;

// ---------- dataset ----------

function setDataset(transactions, source) {
  state.scored = scoreBatch(transactions).sort((a, b) => b.score - a.score);
  state.source = source;
  state.selectedId = state.scored.length ? state.scored[0].id : null;
  const labelled = state.scored.filter((s) => s.label).length;
  const status = $("dataset-status");
  status.classList.remove("error");
  status.textContent =
    `${source}: ${state.scored.length} transaction(s) scored` +
    (labelled
      ? `, ${labelled} labelled (${state.scored.filter((s) => s.label === "fraud").length} fraud / ` +
        `${state.scored.filter((s) => s.label === "legit").length} legitimate). ` +
        "Metrics describe this labelled set only."
      : ", none labelled — catch/false-positive metrics unavailable.");
  renderAll();
}

function loadSample() {
  setDataset(
    SAMPLE_CASES,
    "Synthetic sample preloaded (invented data, ground truth by construction)"
  );
}

// ---------- KPIs + threshold chart ----------

function renderKpis() {
  const wrap = $("kpis");
  wrap.replaceChildren();
  const m = evaluateThreshold(state.scored, state.threshold);
  const alerts = state.scored.filter((s) => s.score >= state.threshold).length;
  const cards = [
    ["Alerts at threshold", String(alerts),
      `of ${state.scored.length} scored (${state.scored.length ? Math.round((alerts / state.scored.length) * 100) : 0}% alert volume)`],
    ["Catch rate", pct(m.catchRate),
      m.fraudTotal ? `${m.tp} of ${m.fraudTotal} labelled fraud alerted, ${m.fn} missed` : "no labelled fraud in set"],
    ["False positives", m.legitTotal ? `${m.fp}` : "n/a",
      m.legitTotal ? `${pct(m.falsePositiveRate)} of ${m.legitTotal} labelled legitimate` : "no labelled legitimate in set"],
    ["Precision", pct(m.precision),
      m.alerts ? `${m.tp} true of ${m.alerts} labelled alerts` : "no labelled alerts at this threshold"],
  ];
  for (const [label, value, note] of cards) {
    const card = el("div", "kpi");
    card.append(el("div", "kpi-label", label), el("div", "kpi-value", value), el("div", "kpi-note", note));
    wrap.append(card);
  }
}

function renderThresholdChart() {
  const wrap = $("threshold-chart");
  wrap.replaceChildren();
  const rows = sweepThresholds(state.scored, 2);
  const W = 720, H = 260, L = 46, R = 14, T = 14, B = 34;
  const x = (t) => L + (t / 100) * (W - L - R);
  const y = (v) => T + (1 - v) * (H - T - B);
  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label":
      "Line chart of catch rate, false-positive rate and alert volume against alert threshold, " +
      `with the current threshold at ${state.threshold}. Exact values are in the KPI cards above.`,
  });

  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svg.append(
      svgEl("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "#24334f", "stroke-width": 1 }),
      svgEl("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", fill: "#93a5c0", "font-size": 11 },
        `${Math.round(v * 100)}%`)
    );
  }
  for (const t of [0, 25, 50, 75, 100]) {
    svg.append(svgEl("text",
      { x: x(t), y: H - 12, "text-anchor": "middle", fill: "#93a5c0", "font-size": 11 }, String(t)));
  }
  svg.append(svgEl("text",
    { x: (L + W - R) / 2, y: H - 0, "text-anchor": "middle", fill: "#93a5c0", "font-size": 11 },
    "Alert threshold"));

  const series = [
    ["catchRate", "#2dd4bf"],
    ["falsePositiveRate", "#f87171"],
    ["alertRate", "#38bdf8"],
  ];
  for (const [key, colour] of series) {
    const points = rows
      .filter((r) => r[key] !== null)
      .map((r) => `${x(r.threshold).toFixed(1)},${y(r[key]).toFixed(1)}`)
      .join(" ");
    if (points) {
      svg.append(svgEl("polyline", {
        points, fill: "none", stroke: colour, "stroke-width": 2.5,
        "stroke-linejoin": "round", "stroke-linecap": "round",
      }));
    }
  }
  // Current-threshold marker + dots where each series sits now.
  const now = evaluateThreshold(state.scored, state.threshold);
  svg.append(svgEl("line", {
    x1: x(state.threshold), x2: x(state.threshold), y1: T, y2: H - B,
    stroke: "#fbbf24", "stroke-width": 2, "stroke-dasharray": "5 4",
  }));
  for (const [key, colour] of series) {
    if (now[key] !== null) {
      svg.append(svgEl("circle", {
        cx: x(state.threshold), cy: y(now[key]), r: 4.5,
        fill: colour, stroke: "#0a0f1a", "stroke-width": 1.5,
      }));
    }
  }
  wrap.append(svg);
}

// ---------- analyst queue ----------

function visibleRows() {
  const q = state.search.trim().toLowerCase();
  return state.scored.filter((s) => {
    if (state.band !== "all" && s.band !== state.band) return false;
    if (state.alertsOnly && s.score < state.threshold) return false;
    if (!q) return true;
    return [s.id, s.customerId, s.scenario ?? "", s.city ?? ""]
      .join(" ").toLowerCase().includes(q);
  });
}

function renderQueue() {
  const body = $("queue-body");
  body.replaceChildren();
  const rows = visibleRows();
  $("queue-count").textContent =
    `Showing ${rows.length} of ${state.scored.length} transaction(s); ` +
    `${state.scored.filter((s) => s.score >= state.threshold).length} alert(s) at threshold ${state.threshold}.`;

  for (const s of rows) {
    const tr = el("tr", s.id === state.selectedId ? "selected" : "");

    const scoreCell = el("td");
    scoreCell.append(el("span", `score band-${s.band}`, String(s.score)));
    tr.append(scoreCell);

    const txCell = el("td");
    const link = el("button", "tx-link", `${s.id} · ${s.customerId}`);
    link.type = "button";
    link.setAttribute("aria-label", `Inspect transaction ${s.id}, score ${s.score}`);
    link.addEventListener("click", () => {
      state.selectedId = s.id;
      renderQueue();
      renderDetail();
    });
    txCell.append(link);
    txCell.append(el("span", "tx-sub",
      s.scenario ?? `${s.channel} · ${s.timestamp.replace("T", " ").replace("Z", " UTC")}`));
    tr.append(txCell);

    tr.append(el("td", "", money(s)));
    tr.append(el("td", "", s.band));

    const labelCell = el("td");
    labelCell.append(el("span", `pill ${s.label ?? "none"}`, s.label ?? "unlabelled"));
    tr.append(labelCell);

    const alertCell = el("td");
    const isAlert = s.score >= state.threshold;
    alertCell.append(el("span", `pill ${isAlert ? "alert" : "none"}`, isAlert ? "ALERT" : "—"));
    tr.append(alertCell);

    body.append(tr);
  }
  if (!rows.length) {
    const tr = el("tr");
    const td = el("td", "", "No transactions match the current filters.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
}

// ---------- case drill-down + waterfall ----------

function waterfallSvg(s) {
  const W = 660, rowH = 30, T = 26, B = 30, L = 178, R = 46;
  const H = T + s.signals.length * rowH + B;
  const x = (v) => L + (v / 100) * (W - L - R);
  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label":
      `Score waterfall for ${s.id}: total ${s.score} of 100. ` +
      s.signals.map((sig) => `${sig.name} ${sig.points}`).join(", ") + ".",
  });

  for (const v of [0, 25, 50, 75, 100]) {
    svg.append(
      svgEl("line", { x1: x(v), x2: x(v), y1: T - 6, y2: H - B, stroke: "#24334f" }),
      svgEl("text", { x: x(v), y: H - 10, "text-anchor": "middle", fill: "#93a5c0", "font-size": 11 }, String(v))
    );
  }
  // Alert-threshold line across the waterfall.
  svg.append(
    svgEl("line", {
      x1: x(state.threshold), x2: x(state.threshold), y1: T - 12, y2: H - B,
      stroke: "#fbbf24", "stroke-width": 2, "stroke-dasharray": "5 4",
    }),
    svgEl("text", {
      x: x(state.threshold), y: T - 16, "text-anchor": "middle",
      fill: "#fbbf24", "font-size": 11,
    }, `threshold ${state.threshold}`)
  );

  let cumulative = 0;
  s.signals.forEach((sig, i) => {
    const yTop = T + i * rowH;
    const start = cumulative;
    cumulative += sig.points;
    const shortName = sig.name.replace(" (demo fields)", "").replace(" (count & amount windows)", "");
    svg.append(svgEl("text", {
      x: L - 8, y: yTop + 16, "text-anchor": "end", fill: "#e6edf7", "font-size": 12,
    }, shortName));
    // Faint track showing the signal's maximum reach from its start point.
    svg.append(svgEl("rect", {
      x: x(start), y: yTop + 4, width: Math.max(0, x(start + sig.maxPoints) - x(start)),
      height: 16, rx: 3, fill: "#16223a", stroke: "#24334f",
    }));
    if (sig.points > 0) {
      svg.append(svgEl("rect", {
        x: x(start), y: yTop + 4, width: Math.max(2, x(cumulative) - x(start)),
        height: 16, rx: 3,
        fill: sig.points >= sig.maxPoints * 0.75 ? "#f87171" : sig.points >= sig.maxPoints * 0.4 ? "#fbbf24" : "#2dd4bf",
      }));
    }
    svg.append(svgEl("text", {
      x: x(cumulative) + 6, y: yTop + 16, fill: "#93a5c0", "font-size": 12,
    }, `+${sig.points}`));
    if (i > 0) {
      svg.append(svgEl("line", {
        x1: x(start), x2: x(start), y1: yTop - rowH + 20, y2: yTop + 4,
        stroke: "#93a5c0", "stroke-dasharray": "2 3",
      }));
    }
  });
  return svg;
}

function exportCase(s) {
  const payload = {
    exportedFrom: "SentinelPay (Aegis Finance Suite) — synthetic/demo scoring",
    thresholdAtExport: state.threshold,
    alertAtThreshold: s.score >= state.threshold,
    case: s,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sentinelpay-case-${s.id}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderDetail() {
  const wrap = $("detail");
  wrap.replaceChildren();
  const s = state.scored.find((row) => row.id === state.selectedId);
  if (!s) {
    wrap.append(el("p", "muted", "Select a transaction in the queue to inspect its score breakdown."));
    return;
  }

  const head = el("div", "detail-head");
  const titleBox = el("div");
  titleBox.append(
    el("h3", "", `${s.id} · ${s.customerId}`),
    el("span", "tx-sub", s.scenario ?? "Imported transaction (no scenario label)")
  );
  const scoreBox = el("div");
  scoreBox.append(
    el("span", "detail-score", String(s.score)),
    el("span", "muted", ` / 100 · ${s.band}`)
  );
  head.append(titleBox, scoreBox);
  wrap.append(head);

  const facts = el("dl", "facts");
  const factRows = [
    ["Amount", money(s)],
    ["Time (UTC)", s.timestamp.replace("T", " ").replace("Z", "")],
    ["Channel / status", `${s.channel} / ${s.status}`],
    ["Location", s.city ?? "not supplied"],
    ["Beneficiary", s.beneficiaryId ?? "not supplied"],
    ["Ground-truth label", s.label ?? "unlabelled (import)"],
    ["Alert at threshold " + state.threshold, s.score >= state.threshold ? "Yes" : "No"],
  ];
  for (const [term, value] of factRows) {
    facts.append(el("dt", "", term), el("dd", "", value));
  }
  wrap.append(facts);
  wrap.append(el("p", "recommendation", s.recommendation));

  const wf = el("div", "waterfall");
  wf.append(el("h3", "", "Score waterfall — contributions sum to the total"));
  wf.append(waterfallSvg(s));
  wrap.append(wf);

  const list = el("ul", "signal-list");
  for (const sig of s.signals) {
    const item = el("li", sig.points === 0 ? "zero" : "");
    const sigHead = el("div", "sig-head");
    sigHead.append(
      el("span", "", sig.name),
      el("span", "sig-points", `${sig.points} / ${sig.maxPoints} pts`)
    );
    item.append(sigHead, el("div", "sig-evidence", sig.evidence));
    list.append(item);
  }
  wrap.append(list);

  const exportBtn = el("button", "secondary", "Export case JSON");
  exportBtn.type = "button";
  exportBtn.addEventListener("click", () => exportCase(s));
  const btnRow = el("p");
  btnRow.append(exportBtn);
  wrap.append(btnRow);
}

// ---------- rules catalogue ----------

function renderRules() {
  const body = $("rules-body");
  body.replaceChildren();
  for (const rule of RULES) {
    const tr = el("tr");
    tr.append(
      el("td", "", rule.name),
      el("td", "", rule.typology),
      el("td", "", String(rule.maxPoints)),
      el("td", "", rule.description)
    );
    body.append(tr);
  }
}

// ---------- wiring ----------

function renderAll() {
  renderKpis();
  renderThresholdChart();
  renderQueue();
  renderDetail();
}

$("threshold").addEventListener("input", (event) => {
  state.threshold = Number(event.target.value);
  $("threshold-value").textContent = String(state.threshold);
  renderKpis();
  renderThresholdChart();
  renderQueue();
  renderDetail();
});
$("search").addEventListener("input", (event) => {
  state.search = event.target.value;
  renderQueue();
});
$("band-filter").addEventListener("change", (event) => {
  state.band = event.target.value;
  renderQueue();
});
$("alerts-only").addEventListener("change", (event) => {
  state.alertsOnly = event.target.checked;
  renderQueue();
});
$("reload-sample").addEventListener("click", loadSample);
$("import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const rows = parseImport(text, file.name);
    setDataset(rows, `Imported ${file.name}`);
  } catch (error) {
    const status = $("dataset-status");
    status.classList.add("error");
    status.textContent = `Import failed: ${error.message}. The previous dataset is still shown.`;
  } finally {
    event.target.value = "";
  }
});

renderRules();
loadSample();
