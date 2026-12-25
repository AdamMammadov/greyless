import json
from pathlib import Path

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap, BoundaryNorm
from matplotlib.patches import Patch
from matplotlib.lines import Line2D
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
P = ROOT / "data/processed"
OUT = ROOT / "figures"

BLUE, ORANGE, AQUA, YELLOW, MAGENTA = "#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"
INK, INK2, GRID = "#191919", "#666666", "#e6e6e6"
RAMP = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"]

plt.rcParams.update({
    "font.family": "Carlito", "font.size": 9, "axes.edgecolor": GRID, "axes.linewidth": 0.8,
    "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
    "axes.spines.top": False, "axes.spines.right": False,
    "xtick.major.size": 0, "ytick.major.size": 0,
})

ECO6 = {"Azerbaijan", "Kazakhstan", "Kyrgyzstan", "Pakistan", "Turkey", "Uzbekistan"}


def draw_polys(ax, geom, **kw):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    for p in polys:
        x, y = p.exterior.xy
        ax.fill(x, y, **kw)


def regional_map():
    geo = json.load(open(ROOT / "data/ne_50m_countries.geojson"))
    grid = json.load(open(P / "grid.json"))
    sites = {s["id"]: s for s in json.load(open(ROOT / "data/sites.json"))}
    site_res = json.load(open(P / "sites.json"))

    fig, ax = plt.subplots(figsize=(7.1, 4.15))
    for f in geo["features"]:
        g = shape(f["geometry"])
        x0, y0, x1, y1 = g.bounds
        if x1 < 20 or x0 > 92 or y1 < 20 or y0 > 58:
            continue
        inside = f["properties"]["ADMIN"] in ECO6
        draw_polys(ax, g, facecolor="#f4f4f4" if inside else "#fbfbfb",
                   edgecolor="#9a9a9a" if inside else "#d6d6d6", linewidth=0.6 if inside else 0.4)

    bounds = [4.5, 5.0, 5.5, 6.0, 6.5, 7.0, 8.0, 10.5]
    cmap = LinearSegmentedColormap.from_list("lcoh", RAMP, N=len(RAMP))
    norm = BoundaryNorm(bounds, cmap.N)
    lon = [p["lon"] for p in grid]
    lat = [p["lat"] for p in grid]
    val = [p["lcoh"] for p in grid]
    sc = ax.scatter(lon, lat, c=val, cmap=cmap, norm=norm, s=30, marker="s", linewidths=0, zorder=3)

    label_ids = {"portqasim": (0.6, -1.4), "navoi": (-1.2, -1.8), "atyrau": (0.8, 0.8), "aliaga": (0.6, -1.5),
                 "sumgait": (0.9, 0.3), "kocaeli": (0.5, 0.8), "chirchiq": (-6.5, 0.9), "aktau": (0.9, -0.6),
                 "sadiqabad": (0.8, 0.2), "balykchy": (0.6, 0.7), "fergana": (-0.5, -1.6)}
    for sid, s in sites.items():
        if s["type"] == "validation":
            continue
        ax.scatter(s["lon"], s["lat"], s=34, color=ORANGE, edgecolors="white", linewidths=1.2, zorder=5)
        if sid in label_ids:
            dx, dy = label_ids[sid]
            ax.text(s["lon"] + dx, s["lat"] + dy, "%s %.1f" % (s["place"].split(",")[0], site_res[sid]["lcoh"]),
                    fontsize=7.2, color=INK, zorder=6,
                    bbox=dict(boxstyle="round,pad=0.12", fc="white", ec="none", alpha=0.75))
    ax.set_xlim(25.5, 86)
    ax.set_ylim(23, 56)
    ax.set_aspect(1.25)
    ax.set_xticks([])
    ax.set_yticks([])
    for sp_ in ax.spines.values():
        sp_.set_visible(False)
    cb = fig.colorbar(sc, ax=ax, fraction=0.025, pad=0.01, ticks=bounds)
    cb.set_label("LCOH, USD/kg (darker = cheaper)", color=INK2, fontsize=8)
    cb.ax.tick_params(labelsize=7.5, colors=INK2)
    cb.outline.set_visible(False)
    ax.legend(handles=[Line2D([0], [0], marker="s", color="w", markerfacecolor=RAMP[2], markersize=6,
                              label="Grid point, 237 in total (2023 weather)"),
                       Line2D([0], [0], marker="o", color="w", markerfacecolor=ORANGE, markeredgecolor="white",
                              markersize=7, label="Industrial hydrogen user (2019-2023 weather)")],
              loc="lower left", frameon=False, fontsize=7.5)
    fig.tight_layout(pad=0.2)
    fig.savefig(OUT / "fig_map.png", dpi=300)


def case_figure():
    cases = json.load(open(P / "cases.json"))
    d = np.load(P / "dispatch_case1.npz")
    import pandas as pd
    idx = pd.date_range("2023-01-01", periods=8760, freq="h", tz="UTC").tz_convert("Asia/Karachi")
    df = pd.DataFrame({k: d[k] for k in ["wind", "solar", "elec"]}, index=idx)

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.1, 2.5), gridspec_kw={"width_ratios": [1.55, 1]})
    wk = df.loc["2023-03-13":"2023-03-19"]
    x = np.arange(len(wk))
    ax1.fill_between(x, 0, wk["wind"], color=BLUE, alpha=0.28, lw=0)
    ax1.fill_between(x, wk["wind"], wk["wind"] + wk["solar"], color=ORANGE, alpha=0.28, lw=0)
    ax1.plot(x, wk["elec"], color=INK, lw=1.4)
    ax1.set_xlim(0, len(wk) - 1)
    ax1.set_ylim(0, (wk["wind"] + wk["solar"]).max() * 1.08)
    ax1.set_xticks(np.arange(12, len(wk), 24))
    ax1.set_xticklabels([t.strftime("%d %b") for t in wk.index[12::24]])
    ax1.set_ylabel("MW")
    ax1.yaxis.grid(True, color=GRID, lw=0.8)
    ax1.set_axisbelow(True)
    ax1.legend(handles=[Patch(color=BLUE, alpha=0.5, label="Wind output"),
                        Patch(color=ORANGE, alpha=0.5, label="Solar output"),
                        Line2D([0], [0], color=INK, lw=1.4, label="Electrolyser load")],
               loc="upper left", ncol=3, frameon=False, fontsize=8, bbox_to_anchor=(0, 1.13))
    ax1.set_title("a) Port Qasim, one week in March 2023", loc="left", fontsize=9, color=INK, pad=16)

    sites = [("portqasim", "Port Qasim"), ("navoi", "Navoi"), ("atyrau", "Atyrau"), ("sumgait", "Sumgait")]
    xb = np.arange(len(sites))
    wdt = 0.36
    blend = [cases[s]["blended_2023"]["lcoh"] for s, _ in sites]
    flat = [cases[s]["flat_2023"]["lcoh"] for s, _ in sites]
    ax2.bar(xb - wdt / 2 - 0.01, blend, width=wdt, color=BLUE, label="Blended into existing plant")
    ax2.bar(xb + wdt / 2 + 0.01, flat, width=wdt, color=YELLOW, label="Flat supply with H2 storage")
    for i in range(len(sites)):
        ax2.text(xb[i] - wdt / 2, blend[i] + 0.1, "%.1f" % blend[i], ha="center", fontsize=7.5, color=INK)
        ax2.text(xb[i] + wdt / 2, flat[i] + 0.1, "%.1f" % flat[i], ha="center", fontsize=7.5, color=INK)
    ax2.set_xticks(xb)
    ax2.set_xticklabels([n for _, n in sites], fontsize=8)
    ax2.set_ylabel("LCOH, USD/kg")
    ax2.set_ylim(0, max(flat) * 1.2)
    ax2.yaxis.grid(True, color=GRID, lw=0.8)
    ax2.set_axisbelow(True)
    ax2.legend(loc="upper left", frameon=False, fontsize=7.5, bbox_to_anchor=(-0.02, 1.2), ncol=1)
    ax2.set_title("b) Same yearly volume, two designs", loc="left", fontsize=9, color=INK, pad=24)
    fig.tight_layout(w_pad=2.0)
    fig.savefig(OUT / "fig_cases.png", dpi=300)


if __name__ == "__main__":
    regional_map()
    case_figure()
    print("figures saved")
