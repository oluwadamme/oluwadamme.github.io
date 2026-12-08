/* village-minigrid dashboard. Every number comes from data/minigrid/*.json. */
(async function () {
  const [sum, sens] = await Promise.all([PF.json("data/minigrid/summary.json"), PF.json("data/minigrid/sensitivity.json")]);
  await new Promise((r) => (window.Plotly ? r() : window.addEventListener("load", r)));
  const c = (v) => PF.css(v);
  const usd = (v, d = 2) => "$" + PF.fmt(v, d);
  const ngn = (v) => "₦" + PF.fmt(v, 0);
  const commit = sum.source.commit.slice(0, 7);
  const S = { demand: "high", clinic: "high", mode: "rule", week: 0, sweep: null, sweepIdx: null };
  const caseKey = (design = "hybrid") => `${design} | demand ${S.demand} | clinic ${S.clinic}`;
  const final = () => sum.final.find((r) => r.case === caseKey());
  const main = (design) => sum.main.find((r) => r.case === caseKey(design));
  const rule = () => sum.rule[caseKey()];

  /* ---------- dispatch data, loaded per case on demand ---------- */
  const disp = {};
  async function loadCase() {
    const key = `${S.demand}_${S.clinic}`;
    if (!disp[key]) {
      const modes = ["opt", "rule", "backup"];
      const files = await Promise.all(modes.map((m) => PF.json(`data/minigrid/dispatch_${key}_${m}.json`)));
      disp[key] = Object.fromEntries(modes.map((m, i) => [m, files[i]]));
    }
    return disp[key];
  }
  const T0 = Date.UTC(2021, 0, 1);
  const hourDate = (h) => new Date(T0 + h * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const dayLabel = (d) => new Date(T0 + d * 86400e3).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

  /* ---------- case picker ---------- */
  PF.seg(document.getElementById("demand-seg"), (v) => { S.demand = v; refresh(); });
  PF.seg(document.getElementById("clinic-seg"), (v) => { S.clinic = v; refresh(); });
  function caseNote() {
    const m = sum.site.mean_daily_kwh;
    document.getElementById("case-note").innerHTML =
      `Demand: homes <b>${PF.fmt(m["households_" + S.demand], 0)} kWh/day</b> · health centre <b>${PF.fmt(m["clinic_" + S.clinic], 1)}</b> · school <b>${PF.fmt(m.school, 1)}</b>.`;
  }

  /* ---------- final design KPIs + cost charts ---------- */
  function renderDesign() {
    const f = final(), r = rule();
    // Why the two solar bars match: given the option, the optimiser builds (almost) no generator.
    const hy = main("hybrid"), run = sum.costs.components.genset.run_cost_per_kwh;
    const built = hy.diesel_kw < 0.005 ? "none" : `only ${PF.fmt(hy.diesel_kw, 2)} kW`;
    document.getElementById("lcoe-note").textContent =
      `Solar + battery and solar + battery + diesel cost the same: allowed a diesel generator, the optimiser builds ${built}, ` +
      `because generator power costs about ${usd(run)} per kWh to run. The final design's small backup generator ` +
      `(${usd(f.backup_capital_usd_yr + f.diesel_running_usd_yr, 0)} a year) only keeps the clinic and school on.`;
    document.getElementById("design-kpis").innerHTML = [
      ["Solar PV", PF.fmt(f.pv_kwp, 0), "kWp"],
      ["Li-ion battery", PF.fmt(f.battery_kwh, 0), "kWh"],
      ["Battery inverter", PF.fmt(f.inverter_kw, 0), "kW"],
      ["Backup generator", PF.fmt(f.backup_generator_kw, 0), "kW", "clinic and school only"],
      ["Delivered cost", usd(f.lcoe_delivered_usd_kwh), "/kWh", ngn(f.lcoe_delivered_ngn_kwh) + " per kWh"],
      ["Households' energy not served", PF.fmt(f.households_unserved_pct, 1), "%", `longest outage ${f.longest_household_outage_h} h`],
      ["Diesel", PF.fmt(f.diesel_litres_yr, 0), "L/yr", `${PF.fmt(f.co2_t_yr, 2)} t CO₂/yr`],
    ].map(([l, v, u, d]) => `<div class="kpi"><div class="label">${l}</div><div class="value num">${v}<small>${u}</small></div>${d ? `<div class="delta">${d}</div>` : ""}</div>`).join("");

    const bars = [
      ["Diesel only", main("diesel_only").lcoe_usd_kwh, main("diesel_only").lcoe_ngn_kwh, false],
      ["Solar + battery", main("pv_battery").lcoe_usd_kwh, main("pv_battery").lcoe_ngn_kwh, false],
      ["Solar + battery + diesel", main("hybrid").lcoe_usd_kwh, main("hybrid").lcoe_ngn_kwh, false],
      ["Final design (checked without foresight)", f.lcoe_delivered_usd_kwh, f.lcoe_delivered_ngn_kwh, true],
    ].reverse();
    PF.plot("c-lcoe", [{
      type: "bar", orientation: "h", y: bars.map((b) => b[0]), x: bars.map((b) => b[1]), width: 0.5,
      marker: { color: bars.map((b) => (b[3] ? c("--hi") : c("--quiet"))) },
      text: bars.map((b) => `${usd(b[1])} · ${ngn(b[2])}`), textposition: "outside", cliponaxis: false,
      textfont: { color: c("--ink"), size: 12.5 }, hovertemplate: "%{y}: $%{x:.3f}/kWh<extra></extra>",
    }], PF.layout({ xaxis: { title: { text: "US$ per kWh delivered" }, range: [0, Math.max(...bars.map((b) => b[1])) * 1.75], tickformat: ".2f" }, yaxis: { ticks: "", showline: false }, height: 250, margin: { l: 10, r: 10 } }));

    const k = sum.costs.components, fx = sum.costs.fixed.annual_usd_yr;
    const items = [
      ["Solar PV, incl. balance of system", f.pv_kwp * k.pv.annual_per_unit],
      ["Battery", f.battery_kwh * k.battery.annual_per_unit],
      ["Extra battery wear", f.battery_wear_extra_usd_yr],
      ["Battery inverter", f.inverter_kw * k.inverter.annual_per_unit],
      ["Distribution network", fx.distribution],
      ["Operating staff", fx.staff],
      ["Backup generator and fuel", f.backup_capital_usd_yr + f.diesel_running_usd_yr],
    ];
    const tot = items.reduce((a, b) => a + b[1], 0);
    const ok = Math.abs(tot - f.total_cost_usd_yr) / f.total_cost_usd_yr < 0.005; // must reconcile with the model's total
    const el = document.getElementById("c-cost");
    if (!ok) { el.innerHTML = '<p class="muted small">Breakdown does not reconcile with the model total; not shown.</p>'; console.warn("cost breakdown mismatch", tot, f.total_cost_usd_yr); }
    else {
      items.sort((a, b) => a[1] - b[1]);
      PF.plot(el, [{
        type: "bar", orientation: "h", y: items.map((i) => i[0]), x: items.map((i) => i[1]), width: 0.5, marker: { color: c("--hi") },
        text: items.map((i) => `$${PF.fmt(i[1], 0)}`), textposition: "outside", cliponaxis: false, textfont: { color: c("--ink"), size: 12.5 },
        hovertemplate: "%{y}: $%{x:,.0f} a year (%{customdata:.0%})<extra></extra>", customdata: items.map((i) => i[1] / tot),
      }], PF.layout({ xaxis: { title: { text: "US$ per year" }, range: [0, items[items.length - 1][1] * 1.3], tickformat: ",.0f" }, yaxis: { ticks: "", showline: false }, height: 250, margin: { l: 10, r: 10 } }));
    }
    document.getElementById("design-src").innerHTML = `Total ${usd(f.total_cost_usd_yr, 0)} a year for ${PF.fmt(f.served_kwh_yr, 0)} kWh delivered. Fuel delivered to the village at ${usd(sum.costs.fuel_usd_per_l)}/L. Optimised designs (grey) assume perfect foresight; the final design is the rule-based run. Source: <code>results_main</code>, <code>results_final</code>, village-minigrid @ ${commit}.`;
  }

  /* ---------- dispatch explorer ---------- */
  const MODE_TEXT = {
    opt: () => "Knows every hour in advance: never cuts the clinic or school, but rations homes before cloudy spells. No real controller can.",
    rule: () => `Same equipment, no forecast, clinic and school served first, no backup: they are cut for <b>${rule().plain_rule_critical_hours_cut} hours</b> a year.`,
    backup: () => `Add a <b>${PF.fmt(rule().backup_kw, 0)} kW</b> backup generator for the clinic and school: <b>${rule().backup_critical_hours_cut} hours</b> cut, <b>${PF.fmt(rule().backup_litres_yr, 0)} litres</b> of diesel a year. The final design.`,
  };
  PF.seg(document.getElementById("mode-seg"), (v) => { S.mode = v; renderDispatch(); });
  PF.seg(document.getElementById("jump-seg"), async (v) => { const d = await loadCase(); S.week = presets(d)[v]; renderDispatch(); });
  document.getElementById("prev-week").addEventListener("click", () => { S.week = Math.max(0, S.week - 7); renderDispatch(); });
  document.getElementById("next-week").addEventListener("click", () => { S.week = Math.min(358, S.week + 7); renderDispatch(); });

  function presets(d) {
    // week starts (day index) chosen from the data itself
    const crit = d.rule.series.unserved_crit, pv = d.opt.series.pv_avail;
    const daily = (arr, f) => Array.from({ length: 365 }, (_, i) => { let s = 0; for (let h = i * 24; h < i * 24 + 24; h++) s += f(arr[h]); return s; });
    const cutH = daily(crit, (x) => (x > 0 ? 1 : 0)), pvD = daily(pv, (x) => x);
    const win = (a) => Array.from({ length: 359 }, (_, i) => a.slice(i, i + 7).reduce((p, q) => p + q, 0));
    const argmax = (a) => a.indexOf(Math.max(...a)), argmin = (a) => a.indexOf(Math.min(...a));
    return { worst: argmax(win(cutH)), sunny: argmax(win(pvD)), cloudy: argmin(win(pvD)) };
  }

  function derive(s, bat) {
    const n = s.pv_used.length, o = { pvDirect: [], spill: [], demand: [], soc: [], served: [] };
    for (let h = 0; h < n; h++) {
      o.pvDirect.push(Math.max(0, s.pv_used[h] - s.bat_charge[h]));
      o.spill.push(Math.max(0, s.pv_avail[h] - s.pv_used[h]));
      o.demand.push(s.load_hh[h] + s.load_crit[h]);
      o.soc.push(bat > 0 ? (100 * s.soc[h]) / bat : 0);
    }
    return o;
  }

  async function renderDispatch() {
    const d = await loadCase();
    const run = d[S.mode], s = run.series, sz = run.sizes, D = derive(s, sz.battery_kwh);
    document.getElementById("mode-story").innerHTML = MODE_TEXT[S.mode]();

    document.getElementById("year-cap").textContent = (PF.dark() ? "Brighter" : "Darker") + " = fuller. Red ticks: clinic and school cut. Outlined: the week below.";
    // year map: SoC % by day x hour
    const z = Array.from({ length: 24 }, (_, h) => Array.from({ length: 365 }, (_, day) => +D.soc[day * 24 + h].toFixed(1)));
    const days = Array.from({ length: 365 }, (_, i) => i);
    const cutDays = days.filter((day) => s.unserved_crit.slice(day * 24, day * 24 + 24).some((x) => x > 0));
    const ramp = PF.dark()
      ? [[0, "#1d2430"], [0.25, "#1757ac"], [0.5, "#2370cd"], [0.75, "#519ced"], [1, "#b6d5f8"]]
      : [[0, "#eef5fd"], [0.25, "#b6d5f8"], [0.5, "#6aabf1"], [0.75, "#2370cd"], [1, "#0e3d7e"]];
    const monthStarts = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    PF.plot("c-year", [
      { type: "heatmap", z, x: days, y: Array.from({ length: 24 }, (_, h) => h), colorscale: ramp, zmin: 0, zmax: 100, xgap: 0, ygap: 0,
        colorbar: { thickness: 10, len: 0.9, ticksuffix: " %", tickfont: { size: 11, color: c("--ink-2") }, outlinewidth: 0 },
        customdata: Array.from({ length: 24 }, () => days.map(dayLabel)),
        hovertemplate: "%{customdata}, %{y}:00 · battery %{z:.0f} % full<extra></extra>" },
      { type: "scatter", mode: "markers", x: cutDays, y: cutDays.map(() => 24.6), marker: { symbol: "line-ns", size: 9, line: { color: c("--critical"), width: 2 } },
        hovertemplate: "Clinic and school cut on this day<extra></extra>", name: "cut" },
    ], PF.layout({
      height: 230, margin: { l: 44, r: 8, t: 8, b: 30 },
      xaxis: { tickvals: monthStarts, ticktext: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], showgrid: false, range: [-0.5, 364.5], ticks: "" },
      yaxis: { tickvals: [0, 6, 12, 18], ticktext: ["00", "06", "12", "18"], range: [-0.5, 25.2], showgrid: false, title: { text: "hour" } },
      shapes: [{ type: "rect", x0: S.week - 0.5, x1: S.week + 6.5, y0: -0.5, y1: 23.5, line: { color: c("--ink"), width: 2 }, fillcolor: "rgba(0,0,0,0)" }],
    }));
    const yearEl = document.getElementById("c-year");
    yearEl.removeAllListeners && yearEl.removeAllListeners("plotly_click");
    yearEl.on("plotly_click", (ev) => { const day = Math.round(ev.points[0].x); S.week = Math.max(0, Math.min(358, day - 3)); renderDispatch(); });

    // the week
    const h0 = S.week * 24, h1 = h0 + 168, xs = Array.from({ length: 168 }, (_, i) => hourDate(h0 + i));
    const sl = (a) => a.slice(h0, h1);
    const neg = (a) => sl(a).map((v) => -v);
    const gap = { color: c("--surface"), width: 0.6 };
    const area = (name, y, col, group, op = 0.9, extra = {}) => ({
      x: xs, y, name, type: "scatter", mode: "lines", stackgroup: group, line: { ...gap, shape: "hv" }, fillcolor: hexA(c(col), op),
      hovertemplate: `${name}: %{y:.1f} kW<extra></extra>`, ...extra,
    });
    const traces = [
      area("Solar, direct", sl(D.pvDirect), "--s-pv", "pos"),
      area("Battery", sl(s.bat_discharge), "--s-bat", "pos"),
      area("Diesel", sl(s.diesel), "--s-diesel", "pos"),
      area("Households not served", sl(s.unserved_hh), "--s-unserved", "pos", 0.35),
      area("Clinic & school cut", sl(s.unserved_crit), "--s-unserved", "pos", 1),
      area("Solar into battery", neg(s.bat_charge), "--s-bat", "neg", 0.35, { hovertemplate: "Solar into battery: %{customdata:.1f} kW<extra></extra>", customdata: sl(s.bat_charge) }),
      area("Solar spilled", neg(D.spill), "--s-pv", "neg", 0.3, { hovertemplate: "Solar spilled: %{customdata:.1f} kW<extra></extra>", customdata: sl(D.spill) }),
      (() => { const idx = sl(s.unserved_crit).map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0), dm = sl(D.demand), top = Math.max(...dm) * 1.12;
        return { x: idx.map((i) => xs[i]), y: idx.map(() => top), name: "Clinic & school cut", mode: "markers", marker: { symbol: "triangle-down", size: 8, color: c("--critical") },
          customdata: idx.map((i) => sl(s.unserved_crit)[i]), hovertemplate: "Clinic & school cut: %{customdata:.1f} kW short<extra></extra>" }; })(),
      { x: xs, y: sl(D.demand), name: "Demand", mode: "lines", line: { color: c("--s-load"), width: 2, shape: "hv" }, hovertemplate: "Demand: %{y:.1f} kW<extra></extra>" },
      { x: xs, y: sl(D.soc), name: "Battery charge", mode: "lines", yaxis: "y2", line: { color: c("--s-bat"), width: 2 }, fill: "tozeroy", fillcolor: hexA(c("--s-bat"), 0.1), hovertemplate: "Battery: %{y:.0f} % full<extra></extra>" },
    ];
    PF.plot("c-week", traces, PF.layout({
      height: 440, hovermode: "x unified", margin: { l: 56, r: 12, t: 8, b: 36 },
      xaxis: { anchor: "y2", type: "date", tickformat: "%a %d %b", showgrid: true, dtick: 86400000 },
      yaxis: { domain: [0.36, 1], title: { text: "kW" }, zeroline: true, zerolinecolor: c("--axis") },
      yaxis2: { domain: [0, 0.25], title: { text: "battery %" }, range: [0, 100], tickvals: [0, 50, 100], gridcolor: c("--grid"), linecolor: c("--axis"), tickfont: { color: c("--ink-2"), size: 12 }, showline: true, ticks: "outside", automargin: true, title_font: { color: c("--ink-2") } },
    }));
    document.getElementById("dispatch-legend").innerHTML = [
      ["--s-pv", 0.9, "Solar, direct"], ["--s-bat", 0.9, "Battery"], ["--s-diesel", 0.9, "Diesel"], ["--s-unserved", 0.35, "Households not served"], ["--s-unserved", 1, "Clinic & school cut (▼ marks the hour)"],
      ["--s-bat", 0.35, "Solar into battery (below 0)"], ["--s-pv", 0.3, "Solar spilled (below 0)"],
    ].map(([v, op, n]) => `<span><i style="background:${hexA(c(v), op)}"></i>${n}</span>`).join("") + `<span><i class="line" style="background:var(--s-load)"></i>Demand</span>`;
    document.getElementById("week-label").textContent = `${dayLabel(S.week)} – ${dayLabel(S.week + 6)}`;

    // week KPIs
    const W = (a) => sl(a).reduce((p, q) => p + q, 0);
    const served = W(D.demand) - W(s.unserved_hh) - W(s.unserved_crit);
    const critH = sl(s.unserved_crit).filter((x) => x > 0).length;
    document.getElementById("week-kpis").innerHTML = [
      ["Demand this week", PF.fmt(W(D.demand), 0), "kWh"],
      ["Met by solar (direct + battery)", PF.fmt((100 * (served - W(s.diesel))) / served, 0), "%"],
      ["Households not served", PF.fmt((100 * W(s.unserved_hh)) / W(s.load_hh), 1), "%"],
      ["Clinic & school cut", critH, "h"],
      ["Solar spilled", PF.fmt((100 * W(D.spill)) / Math.max(1e-9, W(s.pv_avail)), 0), "%"],
    ].map(([l, v, u]) => `<div class="kpi"><div class="label">${l}</div><div class="value num">${v}<small>${u}</small></div></div>`).join("");
    document.getElementById("dispatch-src").innerHTML = `Sizes: ${PF.fmt(sz.pv_kwp, 1)} kWp, ${PF.fmt(sz.battery_kwh, 0)} kWh, ${PF.fmt(sz.inverter_kw, 1)} kW inverter${sz.backup_kw ? `, ${PF.fmt(sz.backup_kw, 0)} kW backup` : ""}. Optimiser: PyPSA re-solve; rule runs: the project's <code>simulate_rule</code>, recorded hour by hour and checked against its totals. Source: <code>dispatch_${S.demand}_${S.clinic}_${S.mode}.json</code>, village-minigrid @ ${commit}.`;
  }

  function hexA(hex, a) {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((x) => x + x).join("") : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /* ---------- foresight table ---------- */
  function renderForesight() {
    const r = rule(), m = main("hybrid"), f = final();
    const rows = [
      ["Optimiser, perfect foresight", "0", PF.fmt(m.unserved_pct, 1) + " %", PF.fmt(m.diesel_l_yr, 0), usd(m.lcoe_usd_kwh, 3), "a plan, not achievable in operation"],
      ["Simple rule, no fix", r.plain_rule_critical_hours_cut, PF.fmt(r.plain_rule_household_pct, 1) + " %", "0", "–", ""],
      [`Rule + ${PF.fmt(r.backup_kw, 0)} kW backup generator`, r.backup_critical_hours_cut, PF.fmt(r.backup_household_pct, 1) + " %", PF.fmt(r.backup_litres_yr, 0), usd(r.backup_lcoe_usd_kwh, 3), "final design", true],
      [`Rule + ${PF.fmt(r.threshold * 100, 0)} % battery reserve`, "0", PF.fmt(r.reserve_household_pct, 1) + " %", PF.fmt(r.reserve_litres_yr, 0), usd(r.reserve_lcoe_usd_kwh, 3), "no diesel, households lose more"],
    ];
    document.getElementById("foresight-table").innerHTML =
      `<thead><tr><th>Operation</th><th>Clinic &amp; school cut (h/yr)</th><th>Households' energy not served</th><th>Diesel (L/yr)</th><th>Delivered cost per kWh</th><th style="text-align:left">Note</th></tr></thead><tbody>` +
      rows.map((x) => `<tr${x[6] ? ' style="background:var(--hi-wash)"' : ""}><td>${x[6] ? "<b>" + x[0] + "</b>" : x[0]}</td><td>${x[1]}</td><td>${x[2]}</td><td>${x[3]}</td><td>${x[4]}</td><td style="text-align:left" class="muted">${x[5]}</td></tr>`).join("") + "</tbody>";
    document.getElementById("foresight-src").innerHTML = `The reserve is the smallest share of battery capacity, kept for the clinic and school, that cuts them in zero hours. Source: <code>model.reserve_vs_backup</code>, village-minigrid @ ${commit}. The final design's cost per kWh (${usd(f.lcoe_delivered_usd_kwh)}) is the backup row.`;
  }

  /* ---------- sensitivity ---------- */
  const SWEEP_NAME = {
    "diesel $/L": "Diesel price", "battery $/kWh": "Battery cost", "discount rate %": "Discount rate (real)",
    "households unserved target %": "Households' shortfall target", "ESMAP cost: PV only": "PV cost only (ESMAP range)",
    "ESMAP cost: battery only": "Battery cost only (ESMAP range)", "ESMAP cost: inverter only": "Inverter cost only (ESMAP range)",
    "all components (bounds)": "All equipment costs (ESMAP range)", "demand growth": "Demand growth, 5 %/yr for 5 years",
  };
  const vLabel = (sw, v) => {
    if (sw === "diesel $/L") return "$" + PF.fmt(+v, 2) + "/L";
    if (sw === "battery $/kWh") return "$" + PF.fmt(+v, 0) + "/kWh";
    if (sw === "discount rate %" || sw === "households unserved target %") return PF.fmt(+v, sw === "discount rate %" && +v % 1 ? 1 : 0) + " %";
    return String(v);
  };
  const ORDER = { "25th percentile": 0, median: 1, "75th percentile": 2, "sized for today": 0, "sized for year 5": 1 };
  const sortVals = (rows) => rows.slice().sort((a, b) => (isNaN(+a.value) ? ORDER[a.value] - ORDER[b.value] : +a.value - +b.value));
  const rowsFor = (sw) => sortVals(sens.rows.filter((r) => r.sweep === sw && r.demand === S.demand));
  const base = () => sens.rows.find((r) => r.sweep === "diesel $/L" && r.demand === S.demand && Math.abs(+r.value - 2.68) < 1e-6);

  function renderDiesel() {
    const R = rowsFor("diesel $/L"), D = sens.diesel_only.filter((r) => r.demand === S.demand).sort((a, b) => a.value - b.value);
    const fuel = sum.costs.fuel_usd_per_l;
    document.getElementById("diesel-legend").innerHTML = `<span><i class="line" style="background:var(--hi)"></i>Least-cost design at that price</span><span><i class="line" style="background:var(--s-diesel)"></i>Diesel only</span>`;
    PF.plot("c-diesel", [
      { x: D.map((r) => r.value), y: D.map((r) => r.lcoe_delivered_usd_kwh), name: "Diesel only", mode: "lines+markers", line: { color: c("--s-diesel"), width: 2 }, marker: { size: 8, color: c("--s-diesel"), line: { color: c("--surface"), width: 2 } }, hovertemplate: "Diesel only at $%{x:.2f}/L: $%{y:.2f}/kWh<extra></extra>" },
      { x: R.map((r) => +r.value), y: R.map((r) => r.lcoe_delivered_usd_kwh), name: "Least-cost design", mode: "lines+markers", line: { color: c("--hi"), width: 2 }, marker: { size: 8, color: c("--hi"), line: { color: c("--surface"), width: 2 } },
        customdata: R.map((r) => [r.pv_kwp, r.battery_kwh, r.main_diesel_kw]), hovertemplate: "Least-cost at $%{x:.2f}/L: $%{y:.2f}/kWh<br>%{customdata[0]:.0f} kWp · %{customdata[1]:.0f} kWh · %{customdata[2]:.0f} kW main generator<extra></extra>" },
    ], PF.layout({ height: 300, hovermode: "closest", xaxis: { title: { text: "diesel delivered to the village, US$ per litre" }, tickformat: ".2f" }, yaxis: { title: { text: "US$ per kWh delivered" }, rangemode: "tozero", tickformat: ".2f" },
      shapes: [{ type: "line", x0: fuel, x1: fuel, yref: "paper", y0: 0, y1: 1, line: { color: c("--ink-3"), width: 1 } }],
      annotations: [{ x: fuel, yref: "paper", y: 1, text: `price used: $${PF.fmt(fuel, 2)}/L`, showarrow: false, xanchor: "right", xshift: -4, yanchor: "top", font: { size: 11, color: c("--ink-2") } }] }));
  }

  function renderTornado() {
    const b = base().lcoe_delivered_usd_kwh;
    const sweeps = ["diesel $/L", "battery $/kWh", "discount rate %", "households unserved target %", "ESMAP cost: PV only", "ESMAP cost: battery only", "ESMAP cost: inverter only", "all components (bounds)"];
    const bars = sweeps.map((sw) => {
      const R = rowsFor(sw), v = R.map((r) => r.lcoe_delivered_usd_kwh).concat([b]);
      return { sw, lo: Math.min(...v), hi: Math.max(...v), R };
    }).sort((a, z) => (a.hi - a.lo) - (z.hi - z.lo));
    const lab = (x) => `${SWEEP_NAME[x.sw]}<br><span style="font-size:11px">${vLabel(x.sw, x.R[0].value)} – ${vLabel(x.sw, x.R[x.R.length - 1].value)}</span>`;
    PF.plot("c-tornado", [{
      type: "bar", orientation: "h", base: bars.map((x) => x.lo), x: bars.map((x) => x.hi - x.lo), y: bars.map(lab), width: 0.5, marker: { color: c("--hi") },
      customdata: bars.map((x) => [x.lo, x.hi]), hovertemplate: "$%{customdata[0]:.3f} – $%{customdata[1]:.3f} per kWh<extra></extra>",
    }], PF.layout({ height: 350, xaxis: { title: { text: "US$ per kWh delivered" }, tickformat: ".2f" }, yaxis: { ticks: "", showline: false, tickfont: { size: 12 } }, margin: { l: 10, r: 10, t: 26 },
      shapes: [{ type: "line", x0: b, x1: b, yref: "paper", y0: 0, y1: 1, line: { color: c("--ink"), width: 1.5 } }],
      annotations: [{ x: b, yref: "paper", y: 1.02, text: `base $${PF.fmt(b, 2)}`, showarrow: false, yanchor: "bottom", font: { size: 11, color: c("--ink-2") } }] }));
  }

  const sel = document.getElementById("sweep-select"), rng = document.getElementById("sweep-range");
  Object.entries(SWEEP_NAME).forEach(([k, n]) => { const o = document.createElement("option"); o.value = k; o.textContent = n; sel.appendChild(o); });
  S.sweep = "discount rate %";
  sel.value = S.sweep;
  sel.addEventListener("change", () => { S.sweep = sel.value; S.sweepIdx = null; renderSweep(); });
  rng.addEventListener("input", () => { S.sweepIdx = +rng.value; renderSweep(); });

  function renderSweep() {
    const R = rowsFor(S.sweep), b = base();
    if (S.sweepIdx === null || S.sweepIdx >= R.length) {
      const bi = R.findIndex((r) => r.lcoe_delivered_usd_kwh === b.lcoe_delivered_usd_kwh && r.pv_kwp === b.pv_kwp);
      S.sweepIdx = bi >= 0 ? bi : 0;
    }
    rng.max = R.length - 1; rng.value = S.sweepIdx;
    document.getElementById("sweep-ticks").innerHTML = R.map((r) => `<span>${vLabel(S.sweep, r.value)}</span>`).join("");
    const r = R[S.sweepIdx];
    document.getElementById("sweep-label").textContent = `${SWEEP_NAME[S.sweep]}: ${vLabel(S.sweep, r.value)}`;
    const dc = (r.lcoe_delivered_usd_kwh - b.lcoe_delivered_usd_kwh) * 100;
    const k = [
      ["Delivered cost", usd(r.lcoe_delivered_usd_kwh), "/kWh", `${dc >= 0 ? "+" : "−"}${PF.fmt(Math.abs(dc), 1)} US cents vs base`],
      ["Solar PV", PF.fmt(r.pv_kwp, 0), "kWp"],
      ["Battery", PF.fmt(r.battery_kwh, 0), "kWh"],
      ["Main generator", PF.fmt(r.main_diesel_kw, 0), "kW"],
      ["Households not served", PF.fmt(r.households_unserved_pct, 1), "%", "in the no-foresight run"],
      ["Diesel", PF.fmt(r.diesel_litres_yr, 0), "L/yr"],
    ];
    if (r.lifetime_lcoe_delivered_usd_kwh != null) k.splice(1, 0, ["Cost per kWh over 20 years", usd(r.lifetime_lcoe_delivered_usd_kwh), "/kWh", "with demand growing"]);
    document.getElementById("sweep-kpis").innerHTML = k.map(([l, v, u, d]) => `<div class="kpi"><div class="label">${l}</div><div class="value num">${v}<small>${u}</small></div>${d ? `<div class="delta">${d}</div>` : ""}</div>`).join("");
    document.getElementById("sweep-note").textContent = S.sweep === "demand growth"
      ? "Sized for today's demand, then run with 5 % yearly growth for 5 years; or sized for year 5 from the start."
      : "Each value is its own optimisation, re-run hour by hour without foresight; everything else stays at the base case.";
    document.getElementById("sens-src").innerHTML = `Base case: delivered cost ${usd(b.lcoe_delivered_usd_kwh, 3)}/kWh (low health-centre load). Source: <code>sensitivity.parquet</code>, village-minigrid @ ${commit}.`;
  }

  /* ---------- inputs ---------- */
  async function renderInputs() {
    const d = await loadCase(), s = d.opt.series, kwp = d.opt.sizes.pv_kwp;
    const mdays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let h = 0; const perDay = mdays.map((n) => { let e = 0; for (let i = 0; i < n * 24; i++) e += s.pv_avail[h++]; return e / kwp / n; });
    PF.plot("c-sun", [{ type: "bar", x: names, y: perDay, width: 0.55, marker: { color: c("--s-pv") }, hovertemplate: "%{x}: %{y:.2f} kWh per kWp per day<extra></extra>" }],
      PF.layout({ height: 280, yaxis: { title: { text: "kWh per kWp per day" }, rangemode: "tozero", tickformat: ".1f" }, xaxis: { ticks: "" } }));
    const hh = Array(24).fill(0), cr = Array(24).fill(0);
    for (let i = 0; i < 8760; i++) { hh[i % 24] += s.load_hh[i] / 365; cr[i % 24] += s.load_crit[i] / 365; }
    const hrs = Array.from({ length: 24 }, (_, i) => i);
    document.getElementById("demand-legend").innerHTML = `<span><i class="line" style="background:var(--quiet)"></i>Households</span><span><i class="line" style="background:var(--hi)"></i>Health centre + school</span>`;
    PF.plot("c-demand", [
      { x: hrs, y: hh, mode: "lines", line: { color: c("--quiet"), width: 2, shape: "hv" }, name: "Households", hovertemplate: "%{x}:00 households %{y:.1f} kW<extra></extra>" },
      { x: hrs, y: cr, mode: "lines", line: { color: c("--hi"), width: 2, shape: "hv" }, name: "Health centre + school", hovertemplate: "%{x}:00 clinic + school %{y:.1f} kW<extra></extra>" },
    ], PF.layout({ height: 260, hovermode: "x unified", xaxis: { tickvals: [0, 6, 12, 18, 23], ticktext: ["00:00", "06:00", "12:00", "18:00", "23:00"] }, yaxis: { title: { text: "kW (yearly average)" }, rangemode: "tozero" } }));
    const k = sum.costs.components, C = sum.costs;
    document.getElementById("cost-table").innerHTML = `<thead><tr><th>Item</th><th>Cost</th><th>Life</th><th>Annualised</th></tr></thead><tbody>
      <tr><td>Solar PV modules + balance of system</td><td>$${k.pv.capex} + $${k.pv.bos_per_kwp} per kWp</td><td>${k.pv.life_yr} y</td><td>$${PF.fmt(k.pv.annual_per_unit, 1)}/kWp/yr</td></tr>
      <tr><td>Li-ion battery</td><td>$${k.battery.capex}/kWh</td><td>${k.battery.life_yr} y</td><td>$${PF.fmt(k.battery.annual_per_unit, 1)}/kWh/yr</td></tr>
      <tr><td>Battery inverter</td><td>$${k.inverter.capex}/kW</td><td>${k.inverter.life_yr} y</td><td>$${PF.fmt(k.inverter.annual_per_unit, 1)}/kW/yr</td></tr>
      <tr><td>Diesel generator</td><td>$${k.genset.capex}/kW</td><td>${PF.fmt(k.genset.life_hours, 0)} h</td><td>$${PF.fmt(k.genset.annual_per_unit, 1)}/kW/yr + $${PF.fmt(k.genset.run_cost_per_kwh, 2)}/kWh</td></tr>
      <tr><td>Diesel, delivered</td><td>$${PF.fmt(C.fuel_usd_per_l, 2)}/L, ${PF.fmt(C.fuel_l_per_kwh, 2)} L/kWh</td><td></td><td></td></tr>
      <tr><td>Distribution network</td><td>$${C.fixed.distribution_per_customer_usd} per customer</td><td></td><td>$${PF.fmt(C.fixed.annual_usd_yr.distribution, 0)}/yr</td></tr>
      <tr><td>Operating staff</td><td></td><td></td><td>$${PF.fmt(C.fixed.staff_usd_yr, 0)}/yr</td></tr>
      </tbody>`;
    document.querySelector("#cost-table").insertAdjacentHTML("afterend", `<p class="src">Real discount rate ${PF.fmt(C.discount_rate * 100, 0)} %, ${C.project_years}-year project, ₦${PF.fmt(C.fx_ngn_per_usd, 0)} per US$. Solar, battery and inverter costs: ESMAP <i>Mini Grids for Half a Billion People</i> (2022) medians; the source for every line is in the repo's <code>docs/cost_table.md</code>. Solar yield ${PF.fmt(sum.site.pv_yield_kwh_per_kwp_yr, 0)} kWh per kWp a year.</p>`);
  }

  async function refresh() {
    caseNote(); renderDesign(); renderForesight(); renderDiesel(); renderTornado(); renderSweep();
    if (S.week === 0 && !S._init) { const d = await loadCase(); S.week = presets(d).worst; S._init = true; }
    await renderDispatch();
  }
  await refresh();
  renderInputs();
  PF.onTheme(async () => { await refresh(); document.querySelectorAll("#cost-table + .src").forEach((e) => e.remove()); renderInputs(); });
})();
