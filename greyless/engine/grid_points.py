"""Regular grid of screening points inside the six CECECO signatory states."""
import json
import sys
import numpy as np
from shapely.geometry import shape, Point

COUNTRIES = {"Azerbaijan": 0.75, "Kazakhstan": 2.0, "Kyrgyzstan": 1.0, "Pakistan": 1.5, "Turkey": 1.25, "Uzbekistan": 1.25}

geo = json.load(open(sys.argv[1]))
points = []
for f in geo["features"]:
    name = f["properties"]["ADMIN"]
    if name not in COUNTRIES:
        continue
    step = COUNTRIES[name]
    poly = shape(f["geometry"])
    x0, y0, x1, y1 = poly.bounds
    for lat in np.arange(np.ceil(y0 / step) * step, y1, step):
        for lon in np.arange(np.ceil(x0 / step) * step, x1, step):
            if poly.contains(Point(lon, lat)):
                points.append({"id": f"g{len(points):03d}", "country": name.replace("Turkey", "Türkiye"),
                               "lat": round(float(lat), 2), "lon": round(float(lon), 2)})
print({c: sum(p["country"].startswith(c[:4]) for p in points) for c in COUNTRIES}, len(points))
json.dump(points, open(sys.argv[2], "w"), indent=0)
