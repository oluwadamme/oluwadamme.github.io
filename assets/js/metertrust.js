/* meter-trust dashboard. All numbers come from data/metertrust/*.json. */
(async function () {
  const [feeder, det, eps] = await Promise.all([
    PF.json("data/metertrust/feeder.json"),
    PF.json("data/metertrust/detection.json"),
    PF.json("data/metertrust/episodes.json"),
  ]);
  await new Promise((r) => (window.Plotly ? r() : window.addEventListener("load", r)));

  const CLS = eps.class_codes; // int coding used in pred arrays
  const CLS_LABEL = { normal: "Normal", load_change: "Real load change", meter_fault: "Meter fault", comm_loss: "Communication loss", attack: "False-data attack" };
  const CLS_VAR = { normal: "--c-normal", load_change: "--c-load", meter_fault: "--c-fault", comm_loss: "--c-comm", attack: "--c-attack" };
  const DETS = ["wls", "peer", "balance", "ml"];
  const DET_LABEL = { wls: "WLS + chi-square", peer: "Peer check", balance: "Peer + energy balance", ml: "Classifier" };
  const SUB = {
    none: ["Normal day", "Nothing happens. Readings are the true values plus meter noise; any flag is a false alarm."],
    up: ["Load goes up", "One customer's demand really rises (1.5–3×). The power flow is re-run, so every reading, the transformer's included, stays consistent."],
    down: ["Load goes down", "One customer's demand really falls (to 0.2–0.6×). Every reading stays consistent: this is the case the peer check used to call a meter fault."],
    gain: ["Gain error", "Only the reported value is wrong: the meter reads 0.5–0.8× the true energy."],
    stuck: ["Stuck meter", "The meter freezes on one value while the real load keeps moving."],
    drift: ["Slow drift", "The meter's reading slowly drifts down from the truth."],
    dropout: ["Readings missing", "One meter's readings stop arriving."],
    stale: ["Stale readings", "One meter keeps sending its last value."],
    gateway: ["Gateway silent", "A whole gateway (data concentrator) goes down, so every meter behind it goes silent at once."],
    naive: ["Naive", "A random offset is added to one meter's readings."],
    consistent: ["Consistent", "The attacker fakes a load change in a copy of the grid, runs a power flow, and writes those values into the target meter and the nearby voltage meter, so the readings still look physically correct."],
  };
  const commit = det.source.commit.slice(0, 7);
  document.querySelectorAll(".commit").forEach((e) => (e.textContent = "@ " + commit));
  const c = (v) => PF.css(v);
  const clsColor = (k) => c(CLS_VAR[k]);
  const hhmm = (t) => String(Math.floor(t / 4)).padStart(2, "0") + ":" + String((t % 4) * 15).padStart(2, "0");

  /* ---------- KPIs ---------- */
  const customers = Object.values(feeder.gateways).reduce((a, b) => a + b, 0);
  const events = det.all.balance.reduce((a, r) => a + r.events, 0);
  const testEvents = det.test.balance.reduce((a, r) => a + r.events, 0);
  document.getElementById("mt-kpis").innerHTML = [
    ["Buses", feeder.buses.length, ""],
    ["Customers", customers, ""],
    ["Gateways", Object.keys(feeder.gateways).length, ""],
    ["Transformer", PF.fmt(feeder.trafo.sn_mva * 1000), "kVA"],
    ["Simulated events", events, `${testEvents} in test days`],
  ].map(([l, v, d]) => `<div class="kpi"><div class="label">${l}</div><div class="value num">${v}${d && !/test/.test(d) ? `<small>${d}</small>` : ""}</div>${/test/.test(d) ? `<div class="delta">${d}</div>` : ""}</div>`).join("");

  /* ---------- state ---------- */
  const order = ["none", "up", "down", "gain", "stuck", "drift", "dropout", "stale", "gateway", "naive", "consistent"];
  const episodes = order.map((s) => eps.episodes.find((e) => e.subtype === s)).filter(Boolean);
  const S = { i: Math.max(0, episodes.findIndex((e) => e.subtype === "up")), det: "balance", t: 0, timer: null };
  S.t = Math.min(95, (episodes[S.i].event_start ?? 40) + 16);

  const sel = document.getElementById("ep-select");
  let lastCls = null, group = null;
  episodes.forEach((e, i) => {
    if (e.cls !== lastCls) { group = document.createElement("optgroup"); group.label = CLS_LABEL[e.cls]; sel.appendChild(group); lastCls = e.cls; }
    const o = document.createElement("option"); o.value = i; o.textContent = SUB[e.subtype][0]; group.appendChild(o);
  });
  sel.value = S.i;
  sel.addEventListener("change", () => { S.i = +sel.value; const e = episodes[S.i]; S.t = Math.min(95, (e.event_start ?? 40) + 16); renderAll(); });
  PF.seg(document.getElementById("det-seg"), (v) => { S.det = v; renderStep(); renderVerdicts(); });
  const range = document.getElementById("t-range");
  range.addEventListener("input", () => { S.t = +range.value; renderStep(); });
  document.getElementById("play").addEventListener("click", togglePlay);

  function togglePlay() {
    const btn = document.getElementById("play");
    if (S.timer) { clearInterval(S.timer); S.timer = null; btn.innerHTML = playIcon; btn.setAttribute("aria-label", "Play"); return; }
    if (S.t >= 95) S.t = 0;
    btn.innerHTML = pauseIcon; btn.setAttribute("aria-label", "Pause");
    S.timer = setInterval(() => { if (S.t >= 95) return togglePlay(); S.t++; renderStep(); }, 110);
  }
  const playIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>';
  const pauseIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';

  /* ---------- feeder map (SVG) ---------- */
  // Positions from the SimBench bus coordinates; rotated 90° so the feeder runs left to right.
  const lat0 = feeder.buses.reduce((a, b) => a + b.lat, 0) / feeder.buses.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const pts = feeder.buses.map((b) => ({ ...b, X: b.lat, Y: -b.lon * k }));
  const minX = Math.min(...pts.map((p) => p.X)), maxX = Math.max(...pts.map((p) => p.X));
  const minY = Math.min(...pts.map((p) => p.Y)), maxY = Math.max(...pts.map((p) => p.Y));
  const W = 1000, pad = 46, sc = (W - 2 * pad) / (maxX - minX);
  const H = Math.round((maxY - minY) * sc + 2 * pad);
  const pos = {};
  pts.forEach((p) => (pos[p.id] = [pad + (p.X - minX) * sc, pad + (p.Y - minY) * sc]));
  const busById = Object.fromEntries(feeder.buses.map((b) => [b.id, b]));
  const meterBus = Object.fromEntries(feeder.buses.filter((b) => b.meter).map((b) => [b.meter, b.id]));

  function shape(cls, x, y) {
    const r = 7, ring = `stroke="var(--surface)" stroke-width="2"`;
    const f = `fill="var(${CLS_VAR[cls]})"`;
    switch (cls) {
      case "load_change": return `<path d="M${x} ${y - r - 1} L${x + r + 1} ${y + r - 1} L${x - r - 1} ${y + r - 1}Z" ${f} ${ring}/>`;
      case "meter_fault": return `<path d="M${x} ${y - r - 1} L${x + r + 1} ${y} L${x} ${y + r + 1} L${x - r - 1} ${y}Z" ${f} ${ring}/>`;
      case "comm_loss": return `<circle cx="${x}" cy="${y}" r="${r - 1}" fill="var(--surface)" stroke="var(--c-comm)" stroke-width="2.5"/>`;
      case "attack": {
        let d = "";
        for (let i = 0; i < 10; i++) { const a = (Math.PI / 5) * i - Math.PI / 2, rr = i % 2 ? r * 0.5 : r + 2; d += (i ? "L" : "M") + (x + rr * Math.cos(a)).toFixed(1) + " " + (y + rr * Math.sin(a)).toFixed(1); }
        return `<path d="${d}Z" ${f} ${ring}/>`;
      }
      default: return `<circle cx="${x}" cy="${y}" r="5" ${f} ${ring}/>`;
    }
  }

  function drawFeeder() {
    const lines = feeder.lines.map((l) => {
      const [x1, y1] = pos[l.from], [x2, y2] = pos[l.to];
      return `<line class="line" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    }).join("");
    const [tx, ty] = pos[feeder.trafo.lv_bus], [hx, hy] = pos[feeder.trafo.hv_bus];
    const trafo = `<line class="line" x1="${hx}" y1="${hy}" x2="${tx}" y2="${ty}" stroke-dasharray="0"/>
      <g id="trafo-mark"><circle cx="${tx - 6}" cy="${ty}" r="11" fill="var(--surface)" stroke="var(--ink)" stroke-width="2"/><circle cx="${tx + 6}" cy="${ty}" r="11" fill="none" stroke="var(--ink)" stroke-width="2"/></g>
      <text x="${tx + 18}" y="${ty - 20}" text-anchor="end" class="gw-label">Transformer</text>
      <text x="${tx + 18}" y="${ty + 30}" text-anchor="end">${PF.fmt(feeder.trafo.sn_mva * 1000)} kVA · trusted meter</text>`;
    // gateway labels at the centroid of their customers
    const gw = {};
    feeder.buses.filter((b) => b.gateway).forEach((b) => { (gw[b.gateway] ||= []).push(pos[b.id]); });
    const gwl = Object.entries(gw).map(([g, ps]) => {
      const x = ps.reduce((a, p) => a + p[0], 0) / ps.length, y = Math.max(...ps.map((p) => p[1])) + 26;
      return `<text x="${x}" y="${Math.min(y, H - 6)}" text-anchor="middle" class="gw-label">${g}</text>`;
    }).join("");
    const junctions = feeder.buses.filter((b) => !b.meter && b.kind !== "lv_trafo" && b.kind !== "mv")
      .map((b) => `<circle cx="${pos[b.id][0]}" cy="${pos[b.id][1]}" r="3" fill="var(--axis)"/>`).join("");
    const pv = feeder.buses.filter((b) => b.pv).map((b) => {
      const [x, y] = pos[b.id];
      return `<g transform="translate(${x + 11},${y - 20})"><circle r="5" fill="var(--s-pv)"/><text x="9" y="4" style="font-size:11px">PV</text></g>`;
    }).join("");
    document.getElementById("feeder").innerHTML =
      `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Feeder map: ${feeder.buses.length} buses, ${customers} customers on ${Object.keys(feeder.gateways).length} gateways">
        ${lines}${trafo}${junctions}${gwl}<g id="aff"></g><g id="meters"></g>${pv}</svg>`;
    const tip = document.getElementById("tip");
    const svg = document.querySelector("#feeder svg");
    svg.addEventListener("mousemove", (e) => {
      const g = e.target.closest("[data-m]");
      if (!g) { tip.style.display = "none"; return; }
      const m = g.dataset.m, b = busById[meterBus[m]];
      const p = predAt(m);
      tip.innerHTML = `<b>Meter ${m}</b>${b && b.gateway ? " · " + b.gateway : ""}<br>${DET_LABEL[S.det]} at ${hhmm(S.t)}: <b>${CLS_LABEL[p] || "no output"}</b>`;
      tip.style.display = "block"; tip.style.left = e.pageX + 14 + "px"; tip.style.top = e.pageY + 12 + "px";
    });
    svg.addEventListener("mouseleave", () => (tip.style.display = "none"));
  }

  function predAt(m, d = S.det, t = S.t) {
    const arr = episodes[S.i].pred[d][m];
    return arr ? CLS[arr[t]] : null;
  }

  function renderMap() {
    const e = episodes[S.i];
    const aff = new Set(e.affected);
    document.getElementById("aff").innerHTML = [...aff].map((m) => {
      const [x, y] = pos[meterBus[m]];
      return `<circle cx="${x}" cy="${y}" r="14" fill="none" stroke="var(--ink)" stroke-width="1.5"/>`;
    }).join("");
    document.getElementById("meters").innerHTML = Object.keys(meterBus).map((m) => {
      const [x, y] = pos[meterBus[m]];
      const p = predAt(m) || "normal";
      return `<g data-m="${m}" style="cursor:default"><circle cx="${x}" cy="${y}" r="14" fill="transparent"/>${shape(p, x, y)}</g>`;
    }).join("");
    const tp = predAt("TRAFO") || "normal";
    const tm = document.querySelector("#trafo-mark circle");
    if (tm) tm.setAttribute("stroke", tp === "normal" ? "var(--ink)" : `var(${CLS_VAR[tp]})`);
  }

  document.getElementById("class-legend").innerHTML = CLS.map((k) => {
    const sw = k === "comm_loss" ? '<i class="ring"></i>' : `<svg width="16" height="16" viewBox="-8 -8 16 16" style="vertical-align:-3px;margin-right:6px">${shape(k, 0, 0)}</svg>`;
    return `<span>${sw}${CLS_LABEL[k]}</span>`;
  }).join("") + `<span><svg width="16" height="16" viewBox="-8 -8 16 16" style="vertical-align:-3px;margin-right:6px"><circle r="7" fill="none" stroke="var(--ink)" stroke-width="1.5"/></svg>Meter the event happened to</span>`;

  /* ---------- strip: class given to the affected meter(s), per detector ---------- */
  function stripClass(e, d, t) {
    const ms = e.affected.length ? e.affected : Object.keys(e.pred[d]);
    const got = ms.map((m) => CLS[e.pred[d][m][t]]);
    if (e.cls !== "normal" && got.includes(e.cls)) return e.cls;
    return got.find((g) => g !== "normal") || "normal";
  }
  function renderStrip() {
    const e = episodes[S.i];
    const row = (d) => {
      let cells = "";
      for (let t = 0; t < 96; t++) {
        const k = stripClass(e, d, t);
        cells += `<span data-t="${t}" style="background:${k === "normal" ? "var(--surface-2)" : `var(${CLS_VAR[k]})`}" title="${hhmm(t)} · ${CLS_LABEL[k]}"></span>`;
      }
      return `<div class="strip-label">${DET_LABEL[d]}</div><div class="strip-row">${cells}</div>`;
    };
    const ev = e.event_start != null ? `<div class="strip-mark ev" style="left:${(e.event_start / 96) * 100}%"></div>` : "";
    document.getElementById("strip").innerHTML = `<div class="strip">${DETS.map(row).join("")}
      <div></div><div class="strip-ticks">${[0, 24, 48, 72].map((t) => `<span style="left:${(t / 96) * 100}%">${hhmm(t)}</span>`).join("")}</div>
      <div class="strip-overlay">${ev}<div class="strip-mark now" id="strip-now"></div></div></div>`;
    document.querySelectorAll("#strip .strip-row").forEach((r) => r.addEventListener("click", (ev2) => {
      const c2 = ev2.target.closest("[data-t]"); if (!c2) return; S.t = +c2.dataset.t; renderStep();
    }));
  }

  /* ---------- verdict cards ---------- */
  function renderVerdicts() {
    const e = episodes[S.i];
    document.getElementById("verdicts").innerHTML = DETS.map((d) => {
      let what, ok;
      if (e.cls === "normal") {
        let n = 0; for (const m of Object.keys(e.pred[d])) n += e.pred[d][m].filter((v) => CLS[v] !== "normal").length;
        ok = n === 0; what = ok ? "No false alarm" : `${n} meter-steps flagged`;
      } else {
        let first = null;
        for (let t = e.event_start; t < 96 && first === null; t++) if (e.affected.some((m) => CLS[e.pred[d][m][t]] === e.cls)) first = t;
        ok = first !== null;
        what = ok ? `Right, at ${hhmm(first)}` : "Never right";
      }
      const icon = ok ? '<span class="ok" aria-hidden="true">✓</span>' : '<span class="bad" aria-hidden="true">✕</span>';
      return `<div class="verdict" ${d === S.det ? 'style="border-color:var(--accent)"' : ""}><div class="who">${DET_LABEL[d]}</div><div class="what">${icon}${what}</div></div>`;
    }).join("");
  }

  /* ---------- time-series charts ---------- */
  const xs = Array.from({ length: 96 }, (_, t) => t / 4);
  const xaxis = { range: [0, 24], tickvals: [0, 3, 6, 9, 12, 15, 18, 21, 24], ticktext: ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00", "24:00"] };
  function vlines(e) {
    const s = [];
    if (e.event_start != null) s.push({ type: "line", x0: e.event_start / 4, x1: e.event_start / 4, yref: "paper", y0: 0, y1: 1, line: { color: c("--ink-3"), width: 1 } });
    s.push({ type: "line", x0: S.t / 4, x1: S.t / 4, yref: "paper", y0: 0, y1: 1, line: { color: c("--accent"), width: 2 } });
    return s;
  }
  const STATIC = {};
  function renderCharts() {
    const e = episodes[S.i], s = e.series;
    const m = e.affected[0] || "TRAFO";
    const flip = m === "TRAFO" ? -1 : 1; // show the feeder's draw as positive
    const tr = (a) => a.map((v) => (v === null ? null : flip * v));
    document.getElementById("meter-sub").textContent = m === "TRAFO"
      ? "Normal day: power drawn by the whole feeder at the transformer (kW)."
      : `Meter ${m}${e.affected.length > 1 ? ` (first of ${e.affected.length} affected)` : ""}: active power (kW). Gaps are readings that never arrived.`;
    const evAnno = e.event_start != null ? [{ x: e.event_start / 4, y: 1, yref: "paper", text: "event starts", showarrow: false, xanchor: "left", xshift: 4, font: { size: 11, color: c("--ink-2") } }] : [];
    PF.plot("c-meter", [
      { x: xs, y: tr(s.true_p_kw[m]), name: "True", mode: "lines", line: { color: c("--ink-3"), width: 2 }, hovertemplate: "True %{y:.2f} kW<extra></extra>" },
      { x: xs, y: tr(s.reported_p_kw[m]), name: "Reported", mode: "lines", line: { color: c("--accent"), width: 2 }, connectgaps: false, hovertemplate: "Reported %{y:.2f} kW<extra></extra>" },
    ], PF.layout({ xaxis: { ...xaxis, hoverformat: "" }, yaxis: { title: { text: "kW" } }, hovermode: "x unified", shapes: vlines(e), annotations: evAnno, margin: { t: 16, b: 36 }, height: 230, showlegend: true, legend: { orientation: "h", x: 0, y: 1.18, font: { size: 12, color: c("--ink-2") } } }));

    const thr = s.balance_threshold_kw;
    STATIC["c-meter"] = [];
    STATIC["c-balance"] = [{ type: "rect", xref: "paper", x0: 0, x1: 1, y0: -thr, y1: thr, fillcolor: c("--accent-wash"), line: { width: 0 }, layer: "below" }];
    STATIC["c-wls"] = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: s.wls_chi2_limit, y1: s.wls_chi2_limit, line: { color: c("--critical"), width: 1 } }];
    PF.plot("c-balance", [
      { x: xs, y: s.balance_residual_kw, mode: "lines", line: { color: c("--ink"), width: 2 }, hovertemplate: "%{y:.2f} kW<extra></extra>", name: "Mismatch" },
    ], PF.layout({ xaxis, yaxis: { title: { text: "kW" } }, hovermode: "x", margin: { t: 16, b: 36 }, height: 230,
      shapes: [...STATIC["c-balance"], ...vlines(e)],
      annotations: [...evAnno, { xref: "paper", x: 0, y: -thr, text: `threshold ±${PF.fmt(thr, 2)} kW`, showarrow: false, xanchor: "left", yanchor: "top", font: { size: 11, color: c("--ink-2") } }] }));

    const lim = s.wls_chi2_limit;
    PF.plot("c-wls", [
      { x: xs, y: s.wls_J, mode: "lines", line: { color: c("--ink"), width: 2 }, hovertemplate: "J = %{y:.1f}<extra></extra>", name: "J" },
    ], PF.layout({ xaxis, yaxis: { title: { text: "J" }, rangemode: "tozero" }, hovermode: "x", margin: { t: 16, b: 36 }, height: 200,
      shapes: [...STATIC["c-wls"], ...vlines(e)],
      annotations: [...evAnno, { xref: "paper", x: 0, y: lim, text: `95 % limit ${PF.fmt(lim, 2)}`, showarrow: false, xanchor: "left", yanchor: "bottom", font: { size: 11, color: c("--ink-2") } }] }));
  }

  function renderStep() {
    range.value = S.t;
    document.getElementById("clock").textContent = hhmm(S.t);
    renderMap();
    const now = document.getElementById("strip-now");
    if (now) now.style.left = ((S.t + 0.5) / 96) * 100 + "%";
    const e = episodes[S.i];
    for (const [id, base] of Object.entries(STATIC)) {
      const el = document.getElementById(id);
      if (el && el.layout) Plotly.relayout(el, { shapes: [...base, ...vlines(e)] });
    }
  }

  function renderAll() {
    const e = episodes[S.i];
    document.getElementById("story").innerHTML = `<b>${CLS_LABEL[e.cls]}${e.cls === "normal" ? "" : " · " + SUB[e.subtype][0]}.</b> ${SUB[e.subtype][1]}` +
      (e.event_start != null ? ` The event starts at ${hhmm(e.event_start)}.` : "");
    renderStrip(); renderVerdicts(); renderCharts(); renderStep();
  }

  /* ---------- scoreboard ---------- */
  const SUB_ORDER = [["load_change", ["down", "up"]], ["meter_fault", ["stuck", "gain", "drift"]], ["comm_loss", ["dropout", "stale", "gateway"]], ["attack", ["naive", "consistent"]]];
  function heat(v) {
    if (v === null || v === undefined) return "";
    const steps = ["--seq-0", "--seq-1", "--seq-2", "--seq-3", "--seq-4"];
    const i = Math.min(4, Math.floor(v * 5 - 1e-9 < 0 ? 0 : v * 5 - 1e-9));
    const ink = PF.dark() ? (i <= 1 ? "var(--ink)" : "#0b0b0b") : (i >= 3 ? "#fff" : "var(--ink)");
    return `style="background:var(${steps[i]});color:${ink}"`;
  }
  function renderScore(split) {
    const D = det[split];
    const find = (d, cls, sub) => (D[d] || []).find((r) => r.cls === cls && r.subtype === sub);
    let h = `<thead><tr><th>Situation</th><th>Events</th>${DETS.map((d) => `<th>${DET_LABEL[d]}</th>`).join("")}</tr></thead><tbody>`;
    for (const [cls, subs] of SUB_ORDER) {
      h += `<tr class="group"><td colspan="${2 + DETS.length}">${CLS_LABEL[cls]}</td></tr>`;
      for (const sub of subs) {
        const n = find("balance", cls, sub);
        h += `<tr><td>${SUB[sub][0]}</td><td>${n ? n.events : "–"}</td>` + DETS.map((d) => {
          if (d === "ml" && split === "all") return `<td class="muted">–</td>`;
          const r = find(d, cls, sub);
          return r ? `<td class="heat" ${heat(r.detected)}>${PF.pct(r.detected)}</td>` : "<td>–</td>";
        }).join("") + "</tr>";
      }
    }
    h += `<tr class="group"><td colspan="${2 + DETS.length}">Normal readings</td></tr><tr><td>False alarms (share of normal meter-steps)</td><td></td>` +
      DETS.map((d) => (d === "ml" && split === "all") ? `<td class="muted">–</td>` : `<td>${PF.pct(det.false_alarm[d][split], 1)}</td>`).join("") + "</tr></tbody>";
    document.getElementById("score-table").innerHTML = h;
    const ch = det.chance.ml;
    document.getElementById("score-note").innerHTML = split === "test"
      ? `Chance level for the classifier (a random meter on a normal test day given that class at least once): load change ${PF.pct(ch.load_change)}, meter fault ${PF.pct(ch.meter_fault)}, attack ${PF.pct(ch.attack)}. Small samples: one event moves a test score by 12–20 points. Source: <code>evaluate.detection</code> on <code>detection.json</code>, meter-trust @ ${commit}.`
      : `All episodes, rule-based detectors only (the classifier was trained on most of these days). Source: <code>evaluate.detection_summary</code>, meter-trust @ ${commit}.`;
  }
  let split = PF.seg(document.getElementById("split-seg"), (v) => { split = v; renderScore(v); });

  /* ---------- attack size ---------- */
  function renderSize() {
    const T = det.attack_size.table;
    const cats = T.map((r) => r.size_kw.replace("-inf", "+").replace("-", "–") + " kW");
    const series = [["chi2", "WLS chi-square", "--ink-3"], ["balance", "Energy balance", "--accent"]];
    document.getElementById("size-legend").innerHTML = series.map(([, n, v]) => `<span><i class="line" style="background:var(${v})"></i>${n}</span>`).join("");
    PF.plot("c-size", series.map(([key, name, v]) => ({
      x: cats, y: T.map((r) => r[key]), name, mode: "lines+markers", line: { color: c(v), width: 2 },
      marker: { size: 8, color: c(v), line: { color: c("--surface"), width: 2 } },
      customdata: T.map((r) => r.steps), hovertemplate: `${name}: %{y:.0%} of %{customdata} attack steps<extra></extra>`,
    })), PF.layout({ yaxis: { tickformat: ".0%", range: [0, 1.05], title: { text: "attack steps flagged" } }, xaxis: { title: { text: "size of the faked change" } }, hovermode: "x unified", height: 300 }));
    const ref = det.attack_size.reference_rates;
    document.getElementById("size-note").innerHTML = `For comparison, on normal steps the chi-square test alarms ${PF.pct(ref.chi2, 1)} of the time and the balance ${PF.pct(ref.balance, 1)}. Source: <code>evaluate.attack_size_table</code>, meter-trust @ ${commit}.`;
  }

  /* ---------- winter vs summer ---------- */
  function renderSeason() {
    const W = det.summary.winter, Su = det.summary.summer_pv;
    if (!Su) { document.getElementById("c-season").closest(".panel").style.display = "none"; return; }
    const rows = [
      ["Peer + balance: load_change events detected", "Peer + balance · load change"],
      ["Peer + balance: meter_fault events detected", "Peer + balance · meter fault"],
      ["Peer + balance: attack events detected", "Peer + balance · attack"],
      ["Classifier: load_change events detected", "Classifier · load change"],
      ["Classifier: meter_fault events detected", "Classifier · meter fault"],
      ["Classifier: attack events detected", "Classifier · attack"],
    ].reverse();
    const ser = [["Winter", W, "--ink-3"], ["Summer with rooftop PV", Su, "--accent"]];
    document.getElementById("season-legend").innerHTML = ser.map(([n, , v]) => `<span><i style="background:var(${v})"></i>${n}</span>`).join("");
    PF.plot("c-season", [...ser].reverse().map(([name, src, v]) => ({
      type: "bar", orientation: "h", name, y: rows.map((r) => r[1]), x: rows.map((r) => src[r[0]]),
      marker: { color: c(v), line: { color: c("--surface"), width: 2 } }, width: 0.36,
      hovertemplate: `${name}: %{x:.0%}<extra></extra>`,
    })), PF.layout({ barmode: "group", bargap: 0.35, legend: { traceorder: "reversed" }, xaxis: { tickformat: ".0%", range: [0, 1] }, yaxis: { ticks: "", showline: false }, height: 320, margin: { l: 10 } }));
  }

  function all() {
    drawFeeder(); renderAll(); renderScore(split || "test"); renderSize(); renderSeason();
  }
  all();
  PF.onTheme(all);
})();
