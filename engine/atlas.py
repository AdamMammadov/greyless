"""Long-term wind and solar levels around each point.

Wind: Global Wind Atlas, 100 m mean wind speed at 250 m resolution, read
only for land within 50 km of the point. Solar: Global Solar Atlas, yearly
global horizontal irradiation. Both are CC BY 4.0.
"""
import json
import math
import os
import sys
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "4")

import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.windows import from_bounds
from scipy.ndimage import uniform_filter
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
ISO = {"Azerbaijan": "AZE", "Kazakhstan": "KAZ", "Kyrgyzstan": "KGZ",
       "Pakistan": "PAK", "Türkiye": "TUR", "Uzbekistan": "UZB"}
HALF = 0.45     # degrees of latitude, about 50 km


def land_shapes():
    geo = json.load(open(ROOT / "data/ne_50m_countries.geojson"))
    names = ((f["properties"]["ADMIN"].replace("Turkey", "Türkiye"), f) for f in geo["features"])
    return {n: shape(f["geometry"]) for n, f in names if n in ISO}


def nearest_good_land(a, r_km, level, ny, nx):
    """Distance to the closest patch of about 3 x 3 km where most land reaches the wind level."""
    good = (np.nan_to_num(a) >= level).astype(float)
    size = (max(1, round(3 / (100 / ny))), max(1, round(3 / (100 / nx))))
    ok = (uniform_filter(good, size) >= 0.7) & (r_km >= 3) & (r_km <= 50)
    return float(r_km[ok].min()) if ok.any() else None


def wind_job(job):
    country, points = job
    land = land_shapes()[country]
    url = f"https%3A%2F%2Fglobalwindatlas.info%2Fapi%2Fgis%2Fcountry%2F{ISO[country]}%2Fwind-speed%2F100"
    out = {}
    with rasterio.open(f"/vsicurl?max_retry=4&use_head=no&url={url}") as src:
        for p in points:
            dx = HALF / math.cos(math.radians(p["lat"]))
            win = from_bounds(p["lon"] - dx, p["lat"] - HALF, p["lon"] + dx, p["lat"] + HALF, src.transform)
            win = win.round_offsets().round_lengths()
            a = src.read(1, window=win, boundless=True, fill_value=np.nan).astype(float)
            a[(a <= 0) | (a > 40)] = np.nan
            sea = geometry_mask([land], a.shape, src.window_transform(win))
            ny, nx = a.shape
            yy, xx = np.mgrid[0:ny, 0:nx]
            r = np.hypot((yy - ny / 2) / (ny / 2), (xx - nx / 2) / (nx / 2))
            near, ring = a[(r <= 0.1) & np.isfinite(a)], a[(r <= 1) & np.isfinite(a) & ~sea]
            if ring.size == 0:
                continue
            q = np.percentile(ring, [50, 75, 90])
            out[p["id"]] = {"ws100_p50": q[0], "ws100_p75": q[1], "ws100_p90": q[2],
                            "ws100_here": near.mean() if near.size else None}
            a[sea | (r > 1)] = np.nan
            km = nearest_good_land(a, 50 * r, q[1], ny, nx)
            if km:
                # 30 % detour, and never closer than 10 km: land next to a plant is usually built up
                out[p["id"]].update(good_wind_km=km, line_km=round(max(10, 1.3 * km)))
    return out


def solar_job(p):
    url = f"https://api.globalsolaratlas.info/data/lta?loc={p['lat']},{p['lon']}"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return p["id"], json.load(r)["annual"]["data"]["GHI"]
        except Exception:
            time.sleep(2 * (attempt + 1))
    return p["id"], None


if __name__ == "__main__":
    points = [p for f in sys.argv[1:] for p in json.load(open(f))]
    jobs = []
    for c in ISO:
        mine = [p for p in points if p["country"] == c]
        jobs += [(c, mine[i:i + 28]) for i in range(0, len(mine), 28)]
    atlas = {p["id"]: {} for p in points}
    with ThreadPoolExecutor(5) as tx, ProcessPoolExecutor(6) as px:
        solar = tx.map(solar_job, points)
        for part in px.map(wind_job, jobs):
            for k, v in part.items():
                atlas[k].update(v)
        for k, ghi in solar:
            atlas[k]["ghi"] = ghi
    clean = {k: {a: (round(float(b), 3) if b else None) for a, b in v.items()} for k, v in atlas.items()}
    json.dump(clean, open(ROOT / "data/atlas.json", "w"), indent=0)
    print("points", len(clean))
