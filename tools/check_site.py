"""Check that every number on the site traces to the exported project data or the CV.

Run from the repo root:  python3 tools/check_site.py
1. Recomputes the home-page tiles from data/ and checks the static HTML says the same.
2. Cross-checks the hourly dispatch files against the summary tables.
3. Lists every number in the pages' static text with its source; unknown numbers fail.
Numbers drawn by JavaScript come straight from data/ at run time and are not in the static text.
"""
import json, re, sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
J = lambda p: json.loads((ROOT / "data" / p).read_text())
mg, sens, ft, det = J("minigrid/summary.json"), J("minigrid/sensitivity.json"), J("metertrust/feeder.json"), J("metertrust/detection.json")
fails = []


def check(ok, msg):
    print(("ok   " if ok else "FAIL ") + msg)
    if not ok:
        fails.append(msg)


def rng(vals, d):
    f = lambda v: f"{v:,.{d}f}"
    lo, hi = f(min(vals)), f(max(vals))
    return lo if lo == hi else f"{lo}–{hi}"


# ---- 1. home-page tiles -------------------------------------------------------
index = (ROOT / "index.html").read_text()
rules = list(mg["rule"].values())
tiles = {
    "t-lcoe": "US$" + rng([r["lcoe_delivered_usd_kwh"] for r in mg["final"] if "demand high" in r["case"]], 2),
    "t-diesel": "US$" + rng([r["lcoe_usd_kwh"] for r in mg["main"] if r["design"] == "diesel_only"], 2),
    "t-hours": rng([r["plain_rule_critical_hours_cut"] for r in rules], 0),
    "t-backup": rng([r["backup_kw"] for r in rules], 0) + " kW",
    "t-balance": rng([r["detected"] * 100 for r in det["all"]["balance"] if r["cls"] == "load_change"], 0),
}
for tid, want in tiles.items():
    m = re.search(rf'id="{tid}">(.*?)<', index)
    check(m is not None and m.group(1) == want, f"index #{tid}: static '{m.group(1) if m else None}' vs data '{want}'")
# the peer check alone flags the same share of load changes the balance check gets right
peer = {r["subtype"]: r["any_alarm"] for r in det["all"]["peer"] if r["cls"] == "load_change"}
bal = {r["subtype"]: r["detected"] for r in det["all"]["balance"] if r["cls"] == "load_change"}
check(peer == bal, f"peer alarms on load changes {peer} equal balance hits {bal}")
check(det["confusion"]["peer"]["matrix"][1][3] == 0 and det["confusion"]["peer"]["matrix"][1][4] == 0,
      "peer check gives load changes no comm-loss or attack labels (its alarms there are meter faults)")

# ---- 2. dispatch files vs summary --------------------------------------------
for case, r in mg["rule"].items():
    d, c = case.split(" | ")[1].split()[1], case.split(" | ")[2].split()[1]
    runs = {m: J(f"minigrid/dispatch_{d}_{c}_{m}.json")["series"] for m in ("opt", "rule", "backup")}
    cut = {m: sum(1 for v in s["unserved_crit"] if v > 0) for m, s in runs.items()}
    check(cut["opt"] == 0 and cut["backup"] == 0 and cut["rule"] == r["plain_rule_critical_hours_cut"],
          f"{case}: clinic hours cut opt/rule/backup {cut['opt']}/{cut['rule']}/{cut['backup']} vs summary {r['plain_rule_critical_hours_cut']}")
    s = runs["backup"]
    hh = 100 * sum(s["unserved_hh"]) / sum(s["load_hh"])
    check(abs(hh - r["backup_household_pct"]) < 0.01, f"{case}: households unserved {hh:.3f} % vs {r['backup_household_pct']}")
    lit = sum(s["diesel"]) * mg["costs"]["fuel_l_per_kwh"]
    check(abs(lit - r["backup_litres_yr"]) / r["backup_litres_yr"] < 0.01, f"{case}: backup diesel {lit:.1f} L vs {r['backup_litres_yr']}")
    for m, s in runs.items():  # hourly energy balance closes
        worst = max(abs(s["pv_used"][h] - s["bat_charge"][h] + s["bat_discharge"][h] + s["diesel"][h]
                        - (s["load_hh"][h] + s["load_crit"][h] - s["unserved_hh"][h] - s["unserved_crit"][h])) for h in range(8760))
        check(worst < 0.05, f"{case} {m}: hourly balance worst error {worst:.3f} kW")
    pv = J(f"minigrid/dispatch_{d}_{c}_opt.json")
    yld = sum(pv["series"]["pv_avail"]) / pv["sizes"]["pv_kwp"]
    check(abs(yld - mg["site"]["pv_yield_kwh_per_kwp_yr"]) / yld < 0.01, f"{case}: PV yield {yld:.0f} vs {mg['site']['pv_yield_kwh_per_kwp_yr']}")
f = next(r for r in mg["final"] if r["case"] == "hybrid | demand high | clinic high")
k, fx = mg["costs"]["components"], mg["costs"]["fixed"]["annual_usd_yr"]
parts = (f["pv_kwp"] * k["pv"]["annual_per_unit"] + f["battery_kwh"] * k["battery"]["annual_per_unit"] + f["inverter_kw"] * k["inverter"]["annual_per_unit"]
         + f["battery_wear_extra_usd_yr"] + f["backup_capital_usd_yr"] + f["diesel_running_usd_yr"] + fx["distribution"] + fx["staff"])
check(abs(parts - f["total_cost_usd_yr"]) / f["total_cost_usd_yr"] < 0.005, f"cost breakdown {parts:.0f} vs total {f['total_cost_usd_yr']}")


# ---- 3. numbers in static text -----------------------------------------------
class Text(HTMLParser):
    def __init__(self):
        super().__init__(); self.skip = 0; self.out = []
    def handle_starttag(self, t, a):
        self.skip += t in ("script", "style", "title")
    def handle_endtag(self, t):
        self.skip -= t in ("script", "style", "title")
    def handle_data(self, d):
        if not self.skip: self.out.append(d)


CV = "cv_electrical/cv_electrical_engineer.html (user's CV)"
SOURCES = {  # number as written -> where it comes from
    "312": "minigrid summary.site.households", "8,760": "hours in the dispatch series",
    "6": "CV: 6-page IEEE-style paper", "0.4": "meter-trust README/CV: 0.4 kV feeder",
    "56": "sensitivity.json rows (56)", "5": "README: households short of at most 5 % / peer check uses 5 customers",
    "10": "costs.discount_rate 0.1", "2": "README: drifts away for 2 hours / rectenna labels 1-3", "14": "README/train.py: 14 features; days 0-14",
    "0": "README: days 0-14", "15": "README: days 15-20", "20": "README: days 15-20", "21": "README: days 21-27", "27": "README: days 21-27",
    "12": "README limits: 12-20 points", "8": "README limits: 5-8 events per type", "95": "chi-square 95 % limit",
    "100": CV + ": about 100 meters", "1": CV + ": up to 1 V", "40": CV + ": defects fell 40 %", "50,000": CV + ": >50,000 users",
    "4.31": CV, "5.00": CV, "2016": CV, "2022": CV, "2021": CV, "2025": CV, "2023": CV, "2024": CV, "2020": CV, "2026": "copyright year",
    "2034": "meter-trust README: SimBench 2034 feeder", "0.36": "tile fallback (checked above)", "1.04": "tile fallback", "1.27": "tile fallback",
    "280": "tile fallback", "288": "tile fallback", "3": "tile fallback (3-5 kW) / CV: three rectennas", "48": "tile fallback", "81": "tile fallback",
    "00": "clock placeholder 00:00, replaced by JS",
}
for page in ("index.html", "minigrid.html", "meter-trust.html"):
    p = Text(); p.feed((ROOT / page).read_text())
    text = " ".join(p.out)
    nums = sorted(set(re.findall(r"(?<![\w.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?", text)))
    unknown = [n for n in nums if n not in SOURCES]
    check(not unknown, f"{page}: numbers in static text {nums}; without a declared source: {unknown}")

print("\nALL CHECKS PASSED" if not fails else f"\n{len(fails)} FAILED")
sys.exit(1 if fails else 0)
