"""Run validation, site screening, case studies and the regional grid."""
import json
import sys
from pathlib import Path

import numpy as np
from power import site_profiles
from optimise import blended, flat_supply, BASE_COSTS

ROOT = Path(__file__).resolve().parents[1]
RAW, GRID_RAW, OUT = ROOT / "data/raw", ROOT / "data/raw_grid", ROOT / "data/processed"
YEARS = range(2019, 2024)
CASES = ["portqasim", "navoi", "atyrau", "sumgait"]
ATLAS = json.load(open(ROOT / "data/atlas.json"))

SCENARIOS = {
    "wacc5": dict(BASE_COSTS, wacc=0.05),
    "wacc10": dict(BASE_COSTS, wacc=0.10),
    "elec1500": dict(BASE_COSTS, elec_capex=1500.0),
    "elec2400": dict(BASE_COSTS, elec_capex=2400.0),
    "re_minus30": dict(BASE_COSTS, wind_capex=980.0, solar_capex=798.0),
    "y2030": dict(BASE_COSTS, wind_capex=1000.0, solar_capex=600.0, elec_capex=1500.0),
    "y2030_wacc5": dict(BASE_COSTS, wind_capex=1000.0, solar_capex=600.0, elec_capex=1500.0, wacc=0.05),
}


def clean(d):
    if isinstance(d, dict):
        return {k: clean(v) for k, v in d.items()}
    if isinstance(d, (list, tuple)):
        return [clean(v) for v in d]
    if isinstance(d, (np.floating, np.integer)):
        return float(d)
    return d


def validation():
    sites = {s["id"]: s for s in json.load(open(ROOT / "data/sites.json"))}
    sites.update({s["id"]: s for s in json.load(open(ROOT / "data/validation_sites.json"))})
    # at an existing wind farm the level is the atlas value at the farm itself
    kh = site_profiles(RAW, sites["khizi_ref"], YEARS, ATLAS["khizi_ref"], siting="ws100_here")[0]
    ga = site_profiles(RAW, sites["garadagh_ref"], YEARS, ATLAS["garadagh_ref"])[1]
    out = {"khizi_wind_cf": {y: float(kh[i * 8760:(i + 1) * 8760].mean()) for i, y in enumerate(YEARS)},
           "garadagh_solar_cf": {y: float(ga[i * 8760:(i + 1) * 8760].mean()) for i, y in enumerate(YEARS)}}
    out["khizi_reported_cf"] = 893e3 / (240 * 8760)
    out["garadagh_reported_cf"] = 500e3 / (230 * 8760)
    return out


def run_sites():
    sites = [s for s in json.load(open(ROOT / "data/sites.json")) if s["type"] != "validation"]
    res = {}
    for s in sites:
        fw, fs = site_profiles(RAW, s, YEARS, ATLAS[s["id"]])
        r = blended(fw, fs)
        # what if the wind farm gets an average or a top spot instead of a good one
        r["lcoh_siting"] = {q: blended(*site_profiles(RAW, s, YEARS, ATLAS[s["id"]], siting="ws100_" + q))["lcoh"]
                            for q in ("p50", "p90")}
        r["wind_cf"], r["solar_cf"] = float(fw.mean()), float(fs.mean())
        res[s["id"]] = r
        print(s["id"], round(r["lcoh"], 2), flush=True)
    return res


def run_cases():
    sites = {s["id"]: s for s in json.load(open(ROOT / "data/sites.json"))}
    res = {}
    for cid in CASES:
        fw, fs = site_profiles(RAW, sites[cid], YEARS, ATLAS[cid])
        base = blended(fw, fs)
        c = {"base": base,
             "wind_only": blended(fw, fs, allow_solar=False),
             "solar_only": blended(fw, fs, allow_wind=False)}
        for k, cost in SCENARIOS.items():
            c[k] = blended(fw, fs, costs=cost)
        # flat supply needs storage; solved on the last weather year to keep the LP small
        fw1, fs1 = fw[-8760:], fs[-8760:]
        b1 = blended(fw1, fs1)
        c["blended_2023"] = b1
        c["flat_2023"] = flat_supply(fw1, fs1, b1["h2_t"])
        res[cid] = c
        print(cid, round(base["lcoh"], 2), round(c["flat_2023"]["lcoh"], 2), flush=True)
    # hourly dispatch of the first case for plotting
    fw, fs = site_profiles(RAW, sites[CASES[0]], [2023], ATLAS[CASES[0]], YEARS)
    b = res[CASES[0]]["blended_2023"]
    gen_w, gen_s = b["wind_mw"] * fw, b["solar_mw"] * fs
    np.savez(OUT / "dispatch_case1.npz", wind=gen_w, solar=gen_s, elec=np.minimum(gen_w + gen_s, b["elec_mw"]))
    return res


def run_grid():
    pts = json.load(open(ROOT / "data/grid_points.json"))
    res = []
    for p in pts:
        if not ATLAS[p["id"]].get("ws100_p75"):
            continue    # no wind atlas data
        fw, fs = site_profiles(GRID_RAW, p, [2023], ATLAS[p["id"]])
        r = blended(fw, fs)
        res.append(dict(p, lcoh=float(r["lcoh"]), wind_cf=float(fw.mean()), solar_cf=float(fs.mean()),
                        wind_mw=float(r["wind_mw"]), solar_mw=float(r["solar_mw"]), elec_cf=float(r["elec_cf"])))
    return res


if __name__ == "__main__":
    what = sys.argv[1:] or ["validation", "sites", "cases", "grid"]
    for w in what:
        result = {"validation": validation, "sites": run_sites, "cases": run_cases, "grid": run_grid}[w]()
        json.dump(clean(result), open(OUT / f"{w}.json", "w"), indent=1)
        print("saved", w, flush=True)
