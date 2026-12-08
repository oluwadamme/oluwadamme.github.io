/* Home page: headline tiles and card thumbnails, computed from the exported data. */
(async function () {
  const [mg, ft, det] = await Promise.all([
    PF.json("data/minigrid/summary.json"), PF.json("data/metertrust/feeder.json"), PF.json("data/metertrust/detection.json"),
  ]);
  const range = (vals, d) => {
    const lo = PF.fmt(Math.min(...vals), d), hi = PF.fmt(Math.max(...vals), d);
    return lo === hi ? lo : `${lo}–${hi}`;
  };
  const set = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };

  // Tiles. Static text in index.html is the no-JS fallback; tools/check_site.py keeps the two equal.
  const hi = mg.final.filter((r) => r.case.includes("demand high"));
  set("t-lcoe", `US$${range(hi.map((r) => r.lcoe_delivered_usd_kwh), 2)}<small>/kWh</small>`);
  set("t-diesel", `US$${range(mg.main.filter((r) => r.design === "diesel_only").map((r) => r.lcoe_usd_kwh), 2)}`);
  const rules = Object.values(mg.rule);
  set("t-hours", `${range(rules.map((r) => r.plain_rule_critical_hours_cut), 0)}<small>h/yr</small>`);
  set("t-backup", `${range(rules.map((r) => r.backup_kw), 0)} kW`);
  const lc = det.all.balance.filter((r) => r.cls === "load_change").map((r) => r.detected * 100);
  set("t-balance", `${range(lc, 0)}<small>%</small>`);

  // Thumbnails (plain SVG, no chart library on the home page)
  function thumbs() {
    const ink3 = PF.css("--ink-3"), accent = PF.css("--accent"), axis = PF.css("--axis"), ink2 = PF.css("--ink-2");
    const f = mg.final.find((r) => r.case === "hybrid | demand high | clinic high");
    const dz = mg.main.find((r) => r.case === "diesel_only | demand high | clinic high");
    const W = 360, H = 170, max = dz.lcoe_usd_kwh * 1.05, x0 = 16, bw = 260;
    const bar = (y, v, col, label) => `<rect x="${x0}" y="${y}" width="${(v / max) * bw}" height="22" rx="4" fill="${col}"/>
      <text x="${x0}" y="${y - 7}" font-size="12" fill="${ink2}">${label}</text>
      <text x="${x0 + (v / max) * bw + 8}" y="${y + 16}" font-size="13" font-weight="650" fill="${PF.css("--ink")}">$${PF.fmt(v, 2)}/kWh</text>`;
    set("thumb-minigrid", `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
      ${bar(46, dz.lcoe_usd_kwh, ink3, "Diesel only")}${bar(112, f.lcoe_delivered_usd_kwh, accent, "Solar + battery + small backup (final design)")}</svg>`);

    const lat0 = ft.buses.reduce((a, b) => a + b.lat, 0) / ft.buses.length, k = Math.cos((lat0 * Math.PI) / 180);
    const P = ft.buses.map((b) => [b.id, b.lat, -b.lon * k]);
    const xs = P.map((p) => p[1]), ys = P.map((p) => p[2]);
    const mnx = Math.min(...xs), mny = Math.min(...ys), s = (W - 40) / (Math.max(...xs) - mnx);
    const pos = Object.fromEntries(P.map(([id, x, y]) => [id, [20 + (x - mnx) * s, 20 + (y - mny) * s]]));
    const lines = ft.lines.map((l) => `<line x1="${pos[l.from][0]}" y1="${pos[l.from][1]}" x2="${pos[l.to][0]}" y2="${pos[l.to][1]}" stroke="${axis}" stroke-width="2" stroke-linecap="round"/>`).join("");
    const dots = ft.buses.filter((b) => b.meter).map((b) => `<circle cx="${pos[b.id][0]}" cy="${pos[b.id][1]}" r="3.5" fill="${accent}"/>`).join("");
    const t = pos[ft.trafo.lv_bus];
    set("thumb-meter", `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${lines}${dots}
      <circle cx="${t[0] - 4}" cy="${t[1]}" r="7" fill="none" stroke="${PF.css("--ink")}" stroke-width="1.8"/><circle cx="${t[0] + 4}" cy="${t[1]}" r="7" fill="none" stroke="${PF.css("--ink")}" stroke-width="1.8"/></svg>`);
  }
  thumbs();
  PF.onTheme(thumbs);
})();
