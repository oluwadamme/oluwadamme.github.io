/* Shared: theme toggle, data loading, Plotly theming, formatting. */
(function () {
  const root = document.documentElement;
  const KEY = "theme";
  const stored = localStorage.getItem(KEY);
  const osDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = stored || "dark"; void osDark;

  const listeners = [];
  const PF = (window.PF = {
    onTheme(fn) { listeners.push(fn); },
    css(name) { return getComputedStyle(root).getPropertyValue(name).trim(); },
    dark() { return root.dataset.theme === "dark"; },
    cache: {},
    async json(path) {
      if (!PF.cache[path]) PF.cache[path] = fetch(path).then((r) => {
        if (!r.ok) throw new Error(path + " " + r.status);
        return r.json();
      });
      return PF.cache[path];
    },
    fmt(v, d = 0) {
      if (v === null || v === undefined || Number.isNaN(v)) return "–";
      return Number(v).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
    },
    pct(v, d = 0) { return v === null || v === undefined ? "–" : PF.fmt(v * 100, d) + " %"; },
    /* Base Plotly layout in the page's current theme. */
    layout(extra = {}) {
      const c = (n) => PF.css(n);
      const axis = {
        gridcolor: c("--grid"), linecolor: c("--axis"), zerolinecolor: c("--axis"), tickcolor: c("--axis"),
        tickfont: { color: c("--ink-2"), size: 12 }, title: { font: { color: c("--ink-2"), size: 12.5 } },
        showline: true, zeroline: false, ticks: "outside", ticklen: 4, automargin: true,
      };
      const base = {
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: c("--font"), color: c("--ink"), size: 13 },
        margin: { l: 56, r: 16, t: 12, b: 44 },
        hoverlabel: { bgcolor: c("--surface"), bordercolor: c("--axis"), font: { color: c("--ink"), family: c("--font"), size: 13 } },
        showlegend: false,
        xaxis: { ...axis }, yaxis: { ...axis },
      };
      return deepMerge(base, extra);
    },
    config: { displayModeBar: false, responsive: true },
    plot(el, data, layout, config) {
      return Plotly.react(el, data, layout, { ...PF.config, ...(config || {}) });
    },
    seg(container, onChange) {
      /* Segmented control: buttons with data-v; aria-pressed marks the choice. */
      container.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-v]");
        if (!b) return;
        container.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        onChange(b.dataset.v);
      });
      const on = container.querySelector('button[aria-pressed="true"]');
      return on ? on.dataset.v : null;
    },
  });

  function deepMerge(a, b) {
    const out = { ...a };
    for (const k of Object.keys(b)) {
      out[k] = b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a[k] && typeof a[k] === "object"
        ? deepMerge(a[k], b[k]) : b[k];
    }
    return out;
  }
  PF.merge = deepMerge;

  document.addEventListener("DOMContentLoaded", () => {
    const btn = document.querySelector(".theme-btn");
    if (btn) {
      const label = () => btn.setAttribute("aria-label", PF.dark() ? "Switch to light theme" : "Switch to dark theme");
      label();
      btn.addEventListener("click", () => {
        root.dataset.theme = PF.dark() ? "light" : "dark";
        localStorage.setItem(KEY, root.dataset.theme);
        label();
        listeners.forEach((fn) => fn());
      });
    }
    const y = document.getElementById("year");
    if (y) y.textContent = new Date().getFullYear();
    // Dashboards: cards below the fold rise in as they enter the view.
    if (document.body.classList.contains("dash") && "IntersectionObserver" in window &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
      }), { rootMargin: "0px 0px -8% 0px" });
      document.querySelectorAll("main .panel:not(.case-bar)").forEach((p) => {
        if (p.getBoundingClientRect().top > innerHeight) { p.classList.add("rise"); seen.observe(p); }
      });
    }
  });
})();
