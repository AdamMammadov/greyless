"""Pack hourly profiles, grid results and country outlines for the web demo."""
import base64
import json
from pathlib import Path

import numpy as np
from shapely.geometry import shape, mapping
from power import site_profiles

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/data"
YEARS = list(range(2019, 2024))
ATLAS = json.load(open(ROOT / "data/atlas.json"))

sites = [s for s in json.load(open(ROOT / "data/sites.json")) if s["type"] != "validation"]
packed = []
for s in sites:
    fw, fs = site_profiles(ROOT / "data/raw", s, YEARS, ATLAS[s["id"]])
    q = lambda a: base64.b64encode(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8).tobytes()).decode()
    packed.append(dict(s, line_km=ATLAS[s["id"]]["line_km"], wind=q(fw), solar=q(fs)))
(OUT / "sites.js").write_text("window.GL_YEARS = %s;\nwindow.GL_SITES = %s;\n" % (json.dumps(YEARS), json.dumps(packed)))

grid = json.load(open(ROOT / "data/processed/grid.json"))
slim = [[p["lat"], p["lon"], round(p["lcoh"], 2), round(p["wind_cf"], 3), round(p["solar_cf"], 3), p["country"], p["line_km"]] for p in grid]
(OUT / "grid.js").write_text("window.GL_GRID = %s;\n" % json.dumps(slim, ensure_ascii=False))

geo = json.load(open(ROOT / "data/ne_50m_countries.geojson"))
ECO6 = {"Azerbaijan", "Kazakhstan", "Kyrgyzstan", "Pakistan", "Turkey", "Uzbekistan"}
feats = []
for f in geo["features"]:
    g = shape(f["geometry"])
    x0, y0, x1, y1 = g.bounds
    if x1 < 15 or x0 > 100 or y1 < 15 or y0 > 62:
        continue
    g = g.simplify(0.04, preserve_topology=True)
    gm = json.loads(json.dumps(mapping(g)), parse_float=lambda x: round(float(x), 2))
    name = f["properties"]["ADMIN"]
    feats.append({"type": "Feature", "properties": {"name": name.replace("Turkey", "Türkiye"), "eco": name in ECO6},
                  "geometry": gm})
(OUT / "countries.js").write_text("window.GL_COUNTRIES = %s;\n" % json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False))
for f in OUT.iterdir():
    print(f.name, f.stat().st_size // 1024, "KB")
