"""Export village-minigrid results to JSON for the static portfolio site.

Run with the project's venv:
  ../village-minigrid/.venv/bin/python tools/export_minigrid.py
Read-only on the village-minigrid repo. Writes data/minigrid/*.json in this site repo.
"""
import os
import json
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd

SRC_REPO = Path(os.environ.get("VILLAGE_MINIGRID_REPO", Path(__file__).resolve().parents[2] / "village-minigrid"))  # sibling checkout by default
sys.path.insert(0, str(SRC_REPO / "src"))
import costs as cst          # noqa: E402
import data_sources as ds    # noqa: E402
import model                 # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "data" / "minigrid"
PROC = SRC_REPO / "data" / "processed"
COMMIT = subprocess.run(["git", "-C", str(SRC_REPO), "rev-parse", "--short", "HEAD"],
                        capture_output=True, text=True).stdout.strip()


def source(files):
    return {"repo": "village-minigrid", "commit": COMMIT,
            "files": files, "script": "tools/export_minigrid.py"}


def snake(k: str) -> str:
    k = k.replace("$", "usd").replace("N/kWh", "ngn/kWh").replace("%", "pct")
    return re.sub(r"_+", "_", re.sub(r"[^0-9a-zA-Z]+", "_", k)).strip("_").lower()


MAIN_MAP = {"case": "case", "design": "design", "demand": "demand", "clinic": "clinic",
            "PV kWp": "pv_kwp", "battery kWh": "battery_kwh", "inverter kW": "inverter_kw",
            "diesel kW": "diesel_kw", "demand kWh/yr": "demand_kwh_yr", "served kWh/yr": "served_kwh_yr",
            "unserved % of households": "unserved_pct", "diesel share %": "diesel_share_pct",
            "PV curtailed %": "pv_curtailed_pct", "battery full cycles/yr": "battery_cycles_yr",
            "battery life years": "battery_life_yr", "hours with household shortfall": "hours_shortfall",
            "diesel litres/yr": "diesel_l_yr", "CO2 t/yr": "co2_t_yr",
            "LCOE delivered $/kWh": "lcoe_usd_kwh", "LCOE delivered N/kWh": "lcoe_ngn_kwh"}


def clean(v, sig=None):
    """JSON-safe: numpy -> python, NaN/inf -> None, optional significant-digit rounding."""
    if isinstance(v, dict):
        return {snake(k) if isinstance(k, str) else k: clean(x, sig) for k, x in v.items()}
    if isinstance(v, (list, tuple, np.ndarray, pd.Series)):
        return [clean(x, sig) for x in list(v)]
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (bool, np.bool_)):
        return bool(v)
    if isinstance(v, (float, np.floating)):
        f = float(v)
        if not math.isfinite(f):
            return None
        if sig and f != 0:
            f = round(f, sig - 1 - int(math.floor(math.log10(abs(f)))))
        return f
    if v is None or (not isinstance(v, str) and pd.isna(v)):
        return None
    return v


def rows(df, mapping=None, sig=4):
    df = df.reset_index() if df.index.name == "case" else df
    out = []
    for rec in df.to_dict("records"):
        if mapping:
            rec = {mapping[k]: v for k, v in rec.items() if k in mapping}
        else:
            rec = {snake(k): v for k, v in rec.items()}
        out.append({k: clean(v, sig) for k, v in rec.items()})
    return out


def write(name, obj):
    OUT.mkdir(parents=True, exist_ok=True)
    p = OUT / name
    p.write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False))
    return p


def rule_trace(n, case, demand, pv_per_kwp, reserve_share=0.0, backup_kw=0.0):
    """Copy of model.simulate_rule's loop that records every hour. Returns (totals, series)."""
    get = lambda comp, name, attr: getattr(n, comp).at[name, attr] if name in getattr(n, comp).index else 0.0
    pv_kwp, gen_kw = get("generators", "pv", "p_nom_opt"), get("generators", "diesel", "p_nom_opt")
    cap, inv = get("stores", "battery", "e_nom_opt"), get("links", "inverter discharge", "p_nom_opt")
    eta = np.sqrt(cst.BATTERY["round_trip"])
    floor = cap * (1 - cst.BATTERY["depth_of_discharge"])
    reserve = max(floor, cap * reserve_share)
    hh = demand[f"households_{case.demand}"].to_numpy()
    crit = (demand["school"] + demand[f"clinic_{case.clinic}"]).to_numpy()
    pv = pv_kwp * pv_per_kwp.to_numpy()
    month = demand.index.month.to_numpy()
    T = len(hh)
    S = {k: np.zeros(T) for k in ("pv_avail", "pv_used", "bat_charge", "bat_discharge", "soc",
                                  "diesel", "load_hh", "load_crit", "unserved_hh", "unserved_crit")}
    S["pv_avail"][:] = pv; S["load_hh"][:] = hh; S["load_crit"][:] = crit
    e = cap
    hh_cut = crit_cut = diesel = discharged = 0.0
    hh_hours = crit_hours = longest = run = 0
    monthly = np.zeros(13)
    for t in range(T):
        need = hh[t] + crit[t] - pv[t]
        if need <= 0:
            ch = min(-need, inv)
            e = min(cap, e + ch * eta)
            S["bat_charge"][t] = ch
            S["pv_used"][t] = hh[t] + crit[t] + ch
            S["soc"][t] = e
            run = 0
            continue
        S["pv_used"][t] = pv[t]
        crit_need = max(0.0, crit[t] - pv[t])
        hh_need = need - crit_need
        from_bat_cr = min(crit_need, inv, max(0.0, (e - floor) * eta))
        e -= from_bat_cr / eta
        from_bat_hh = min(hh_need, inv - from_bat_cr, max(0.0, (e - reserve) * eta))
        e -= from_bat_hh / eta
        discharged += from_bat_cr + from_bat_hh
        S["bat_discharge"][t] = from_bat_cr + from_bat_hh
        hh_need -= from_bat_hh; crit_need -= from_bat_cr
        g = min(hh_need + crit_need, gen_kw); diesel += g
        d_t = g
        take_cr = min(g, crit_need); crit_need -= take_cr; hh_need -= g - take_cr
        b = min(crit_need, backup_kw); diesel += b; crit_need -= b
        d_t += b
        S["diesel"][t] = d_t
        if hh_need > 1e-9:
            hh_cut += hh_need; hh_hours += 1; monthly[month[t]] += hh_need
            run += 1; longest = max(longest, run)
            S["unserved_hh"][t] = hh_need
        else:
            run = 0
        if crit_need > 1e-9:
            crit_cut += crit_need; crit_hours += 1
            S["unserved_crit"][t] = crit_need
        S["soc"][t] = e
    usable = cap * cst.BATTERY["depth_of_discharge"]
    totals = {"unserved % of households (rule)": 100 * hh_cut / hh.sum(),
              "hours with household shortfall (rule)": hh_hours,
              "longest household outage h (rule)": longest,
              "battery full cycles/yr (rule)": discharged / usable if usable else 0.0,
              "clinic/school kWh not served (rule)": crit_cut, "clinic/school hours cut (rule)": crit_hours,
              "household kWh not served (rule)": hh_cut,
              "household kWh not served by month (rule)": monthly[1:],
              "diesel share % (rule)": 100 * diesel / (hh.sum() + crit.sum()),
              "diesel kWh (rule)": diesel, "served kWh (rule)": hh.sum() + crit.sum() - hh_cut - crit_cut}
    return totals, S


def assert_totals_equal(a, b, label):
    for k in b:
        if not np.allclose(np.asarray(a[k], float), np.asarray(b[k], float), rtol=1e-9, atol=1e-9):
            raise AssertionError(f"{label}: totals mismatch on '{k}': copy={a[k]} model={b[k]}")


def balance_error(S):
    """supply - demand each hour: pv_used + diesel + discharge + unserved - charge - loads."""
    return np.abs(S["pv_used"] + S["diesel"] + S["bat_discharge"] + S["unserved_hh"] + S["unserved_crit"]
                  - S["bat_charge"] - S["load_hh"] - S["load_crit"]).max()


def opt_trace(n, case, demand):
    g = n.generators_t.p
    S = {"pv_avail": n.generators_t.p_max_pu["pv"] * n.generators.at["pv", "p_nom_opt"],
         "pv_used": g["pv"],
         "bat_charge": n.links_t.p0["inverter charge"],
         "bat_discharge": n.links_t.p1["inverter discharge"].abs(),
         "soc": n.stores_t.e["battery"],
         "diesel": g["diesel"],
         "load_hh": n.loads_t.p["households"], "load_crit": n.loads_t.p["critical"],
         "unserved_hh": g["unserved"], "unserved_crit": pd.Series(0.0, index=g.index)}
    return {k: np.asarray(v, float) for k, v in S.items()}


def dispatch_file(case, mode, sizes, S, src):
    series = {k: [round(float(x), 2) + 0.0 for x in v] for k, v in S.items()}
    assert all(len(v) == 8760 for v in series.values())
    return {"source": src, "case": case.name, "mode": mode, "start": "2021-01-01T00:00", "step_h": 1,
            "sizes": sizes, "series": series}


def main():
    demand = pd.read_parquet(PROC / "demand.parquet")
    pv = pd.read_parquet(PROC / "pv_per_kwp.parquet")["pv_per_kwp"]
    main_df = pd.read_parquet(PROC / "results_main.parquet")
    final = pd.read_parquet(PROC / "results_final.parquet")
    sens = pd.read_parquet(PROC / "sensitivity.parquet")
    sens_d = pd.read_parquet(PROC / "sensitivity_diesel_only.parquet")
    written = []

    # ---- dispatch + rule (needs re-solves) ----
    cases = {}
    for dem in ("low", "high"):
        for cl in ("low", "high"):
            case = model.Case(design="hybrid", demand=dem, clinic=cl)
            assert case.name in final.index, case.name
            n, s = model.solve(case, demand, pv)
            ref = final.loc[case.name]
            for got, key in ((s["PV kWp"], "PV kWp"), (s["battery kWh"], "battery kWh"),
                             (s["inverter kW"], "inverter kW"), (s["diesel kW"], "main diesel kW")):
                if abs(got - ref[key]) > 1e-3 * max(1.0, abs(ref[key])):
                    raise AssertionError(f"{case.name}: re-solved {key} {got} vs results_final {ref[key]}")
            cases[(dem, cl)] = (case, n, s)
            print("solved", case.name, flush=True)

    rule_out = {}
    for (dem, cl), (case, n, s) in cases.items():
        crit = demand["school"] + demand[f"clinic_{cl}"]
        backup_kw = float(np.ceil(crit.max()))
        base_sizes = {"pv_kwp": s["PV kWp"], "battery_kwh": s["battery kWh"],
                      "inverter_kw": s["inverter kW"], "diesel_kw": s["diesel kW"]}
        src = source(["data/processed/demand.parquet", "data/processed/pv_per_kwp.parquet",
                      "data/processed/results_final.parquet", "src/model.py"])

        S = opt_trace(n, case, demand)
        err = balance_error(S)
        if err > 1e-3:
            raise AssertionError(f"{case.name} opt: hourly balance error {err}")
        print(f"opt balance max err {err:.2e}  {case.name}", flush=True)
        f = write(f"dispatch_{dem}_{cl}_opt.json",
                  dispatch_file(case, "opt", clean({**base_sizes, "backup_kw": 0.0}, 6), S, src))
        written.append(f)

        for mode, bk in (("rule", 0.0), ("backup", backup_kw)):
            totals, S = rule_trace(n, case, demand, pv, backup_kw=bk)
            assert_totals_equal(totals, model.simulate_rule(n, case, demand, pv, backup_kw=bk),
                                f"{case.name} {mode}")
            err = balance_error(S)
            if err > 1e-6:
                raise AssertionError(f"{case.name} {mode}: hourly balance error {err}")
            print(f"{mode} totals match simulate_rule, balance err {err:.2e}  {case.name}", flush=True)
            f = write(f"dispatch_{dem}_{cl}_{mode}.json",
                      dispatch_file(case, mode, clean({**base_sizes, "backup_kw": bk}, 6), S, src))
            written.append(f)

        rule_out[case.name] = clean(model.reserve_vs_backup(n, s, case, demand, pv), 4)

    # ---- summary ----
    ann = cst.annual_costs()
    life = cst.LIFETIME_YEARS
    unit = {
        "pv": {"capex": cst.COMPONENTS["pv_capex"][0], "unit": "$/kWp", "life_yr": life["pv"],
               "annual_per_unit": ann["pv_per_kwp_yr"], "annual_unit": "$/kWp/yr",
               "bos_per_kwp": cst.COMPONENTS["bos_per_kwp"][0], "om_per_kw_yr": cst.COMPONENTS["pv_om"][0]},
        "battery": {"capex": cst.COMPONENTS["battery_capex"][0], "unit": "$/kWh", "life_yr": life["battery"],
                    "annual_per_unit": ann["battery_per_kwh_yr"], "annual_unit": "$/kWh/yr"},
        "inverter": {"capex": cst.COMPONENTS["inverter_capex"][0], "unit": "$/kW", "life_yr": life["inverter"],
                     "annual_per_unit": ann["inverter_per_kw_yr"], "annual_unit": "$/kW/yr",
                     "om_per_kw_yr": cst.COMPONENTS["battery_om"][0]},
        "genset": {"capex": cst.COMPONENTS["genset_capex"][0], "unit": "$/kW", "life_yr": cst.PROJECT_YEARS,
                   "annual_per_unit": ann["genset_per_kw_yr"], "annual_unit": "$/kW/yr",
                   "run_cost_per_kwh": ann["genset_per_kwh"], "om_per_kwh": cst.COMPONENTS["genset_om"][0],
                   "life_hours": cst.GENSET_LIFE_HOURS},
    }
    fixed = cst.fixed_annual(model.CUSTOMERS)
    costs_blk = {"components": unit, "fuel_usd_per_l": ann["fuel_usd_per_l"],
                 "fuel_l_per_kwh": cst.FUEL_L_PER_KWH, "discount_rate": cst.DISCOUNT_RATE,
                 "project_years": cst.PROJECT_YEARS, "fx_ngn_per_usd": cst.FX_NGN_PER_USD,
                 "battery": cst.BATTERY,
                 "fixed": {"distribution_per_customer_usd": cst.FIXED["distribution_per_customer"][0],
                           "staff_usd_yr": cst.FIXED["staff_per_year"][0],
                           "annual_usd_yr": fixed},
                 "sweep_ranges": {k: v[3] for k, v in cst.COMPONENTS.items() if v[3]}}
    site = {"name": "Umon South", "lga": "Biase", "state": "Cross River", "full_name": ds.SITE["name"],
            "households": model.CUSTOMERS, "lat": ds.SITE["lat"], "lon": ds.SITE["lon"],
            "pv_yield_kwh_per_kwp_yr": float(pv.sum()),
            "mean_daily_kwh": {c: float(demand[c].sum() / 365) for c in demand.columns}}
    summary = {"source": source(["data/processed/results_main.parquet", "data/processed/results_final.parquet",
                                 "data/processed/pv_per_kwp.parquet", "data/processed/demand.parquet",
                                 "src/model.py", "src/costs.py", "src/data_sources.py"]),
               "main": rows(main_df, MAIN_MAP), "final": rows(final), "rule": rule_out,
               "costs": clean(costs_blk, 4), "site": clean(site, 4)}
    assert len(summary["main"]) == 12 and len(summary["final"]) == 4
    written.append(write("summary.json", summary))

    # ---- sensitivity ----
    written.append(write("sensitivity.json", {
        "source": source(["data/processed/sensitivity.parquet", "data/processed/sensitivity_diesel_only.parquet"]),
        "rows": rows(sens), "diesel_only": rows(sens_d)}))
    assert len(sens) == 56 and len(sens_d) == 16

    for p in sorted(written):
        print(f"{p.name:40s} {p.stat().st_size/1024:8.1f} kB")


if __name__ == "__main__":
    main()
