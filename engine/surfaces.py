"""Production surfaces for the browser.

With hourly load = min(E, W*fw + S*fs), production scales linearly with
(W, S, E), so the cost of hydrogen depends only on the ratios W/E and S/E.
For every site and year we store the electrolyser capacity factor on a grid
of ratios; the browser can then find the cheapest mix for any cost input
without the hourly data. Flat-supply designs (with storage) are solved here
once per site, since the LP is too heavy for the browser.
"""
import base64
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from power import site_profiles
from optimise import blended, flat_supply

ROOT = Path(__file__).resolve().parents[1]
YEARS = list(range(2019, 2024))
ATLAS = json.load(open(ROOT / "data/atlas.json"))
SITE_RATIOS = np.round(np.arange(0, 4.0001, 0.1), 2)
GRID_RATIOS = np.round(np.arange(0, 4.0001, 0.25), 2)


def surface(fw, fs, ratios):
    out = np.zeros((len(ratios), len(ratios)))
    for i, rw in enumerate(ratios):
        gen = rw * fw[None, :] + ratios[:, None] * fs[None, :]
        out[i] = np.minimum(gen, 1.0).mean(axis=1)
    return out


def pack(a):
    return base64.b64encode(np.round(np.clip(a, 0, 1) * 65535).astype("<u2").tobytes()).decode()


def site_job(s):
    per_year = []
    for y in YEARS:
        fw, fs = site_profiles(ROOT / "data/raw", s, [y], ATLAS[s["id"]], YEARS)
        per_year.append(pack(surface(fw, fs, SITE_RATIOS)))
    fw, fs = site_profiles(ROOT / "data/raw", s, [2023], ATLAS[s["id"]], YEARS)
    b = blended(fw, fs)
    f = flat_supply(fw, fs, b["h2_t"])
    flat = {k: float(f[k]) for k in ["wind_mw", "solar_mw", "elec_mw", "store_t", "h2_t", "lcoh"]}
    flat["blended_lcoh"] = float(b["lcoh"])
    return s["id"], per_year, flat


def grid_job(p):
    fw, fs = site_profiles(ROOT / "data/raw_grid", p, [2023], ATLAS[p["id"]])
    return surface(fw, fs, GRID_RATIOS)


if __name__ == "__main__":
    out_dir = Path(sys.argv[1])
    sites = [s for s in json.load(open(ROOT / "data/sites.json")) if s["type"] != "validation"]
    pts = [p for p in json.load(open(ROOT / "data/grid_points.json")) if ATLAS[p["id"]].get("ws100_p75")]
    with ProcessPoolExecutor(4) as ex:
        site_res = list(ex.map(site_job, sites))
        grid_res = list(ex.map(grid_job, pts, chunksize=8))
    sites_out = {sid: {"years": py, "flat": fl} for sid, py, fl in site_res}
    grid_out = pack(np.stack(grid_res))
    (out_dir / "surfaces.js").write_text(
        "window.GL_SURF = %s;\n" % json.dumps({
            "years": YEARS, "site_ratios": SITE_RATIOS.tolist(), "grid_ratios": GRID_RATIOS.tolist(),
            "sites": sites_out, "grid": grid_out}))
    json.dump({sid: v["flat"] for sid, v in sites_out.items()}, open(ROOT / "data/processed/flat.json", "w"), indent=1)
    print("saved", (out_dir / "surfaces.js").stat().st_size // 1024, "KB")
    for sid, v in sites_out.items():
        print(sid, round(v["flat"]["blended_lcoh"], 2), round(v["flat"]["lcoh"], 2), round(v["flat"]["store_t"], 1))
