"""Download hourly weather from the NASA POWER API (MERRA-2 / CERES based)."""
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

API = "https://power.larc.nasa.gov/api/temporal/hourly/point"
PARAMS = "WS10M,WS50M,ALLSKY_SFC_SW_DWN,T2M"


def fetch(site, year, out_dir):
    path = Path(out_dir) / f"{site['id']}_{year}.json"
    if path.exists():
        return path.name, "cached"
    url = (f"{API}?parameters={PARAMS}&community=RE&longitude={site['lon']}&latitude={site['lat']}"
           f"&start={year}0101&end={year}1231&format=JSON&time-standard=UTC")
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=180) as r:
                data = json.load(r)
            path.write_text(json.dumps(data["properties"]["parameter"]))
            return path.name, "ok"
        except Exception as e:
            err = e
            time.sleep(10 * (attempt + 1))
    return path.name, f"failed: {err}"


if __name__ == "__main__":
    sites_file, out_dir = sys.argv[1], sys.argv[2]
    years = range(int(sys.argv[3]), int(sys.argv[4]) + 1)
    sites = json.load(open(sites_file))
    jobs = [(s, y) for s in sites for y in years]
    with ThreadPoolExecutor(3) as ex:
        for name, status in ex.map(lambda j: fetch(j[0], j[1], out_dir), jobs):
            print(name, status, flush=True)
