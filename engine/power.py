"""Hourly capacity factors for wind and solar from NASA POWER weather."""
import json
import numpy as np
import pandas as pd
import pvlib

# normalised power curve, generic 4-5 MW onshore turbine
CURVE_V = np.array([0, 2.9, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 25, 25.01, 40])
CURVE_P = np.array([0, 0, 0.01, 0.05, 0.11, 0.20, 0.32, 0.47, 0.63, 0.79, 0.91, 0.98, 1.0, 1.0, 0, 0])
HUB_HEIGHT = 120.0
WIND_LOSSES = 0.12      # wake, availability, electrical
PV_LOSSES = 0.14
DC_AC = 1.3


def load_weather(path):
    d = json.load(open(path))
    idx = pd.to_datetime(list(d["WS50M"].keys()), format="%Y%m%d%H", utc=True)
    df = pd.DataFrame({k: list(v.values()) for k, v in d.items()}, index=idx)
    return df.replace(-999.0, np.nan).interpolate().bfill().ffill()


def wind_cf(df, speed_scale=1.0):
    # hourly shear exponent from the 10 m and 50 m speeds
    alpha = np.log(df["WS50M"].clip(lower=0.5) / df["WS10M"].clip(lower=0.5)) / np.log(5.0)
    v = df["WS50M"] * (HUB_HEIGHT / 50.0) ** alpha.clip(0.05, 0.35) * speed_scale
    return np.interp(v, CURVE_V, CURVE_P) * (1 - WIND_LOSSES)


def solar_cf(df, lat, lon, scale=1.0):
    """Single-axis tracking plant, output per MW of AC capacity."""
    t = df.index
    sun = pvlib.solarposition.get_solarposition(t - pd.Timedelta(minutes=30), lat, lon)
    sun.index = t
    ghi = df["ALLSKY_SFC_SW_DWN"].clip(lower=0)
    split = pvlib.irradiance.erbs(ghi, sun["zenith"], t)
    trk = pvlib.tracking.singleaxis(sun["apparent_zenith"], sun["azimuth"], axis_tilt=0, axis_azimuth=180,
                                    max_angle=55, backtrack=True, gcr=0.35)
    poa = pvlib.irradiance.get_total_irradiance(
        trk["surface_tilt"].fillna(0), trk["surface_azimuth"].fillna(180),
        sun["apparent_zenith"], sun["azimuth"], dni=split["dni"], ghi=ghi, dhi=split["dhi"],
        albedo=0.2)["poa_global"].fillna(0)
    t_cell = df["T2M"] + poa / 800.0 * 25.0
    p_dc = poa / 1000.0 * (1 - 0.0035 * (t_cell - 25.0)) * (1 - PV_LOSSES) * DC_AC * scale
    return np.minimum(p_dc, 1.0).clip(lower=0).values


def speed_100m(df):
    alpha = np.log(df["WS50M"].clip(lower=0.5) / df["WS10M"].clip(lower=0.5)) / np.log(5.0)
    return df["WS50M"] * 2.0 ** alpha.clip(0.05, 0.35)


def atlas_scale(frames, atlas, siting="ws100_p75"):
    """Factors that bring the reanalysis to the long-term atlas level.

    The hourly pattern comes from NASA POWER, the level from the Global Wind
    Atlas and the Global Solar Atlas. The wind level is the 75th percentile of
    land within 50 km: a good site near the plant, not the best one.
    """
    if not atlas:
        return 1.0, 1.0
    v = np.mean([speed_100m(df).mean() for df in frames])
    ghi = np.mean([df["ALLSKY_SFC_SW_DWN"].clip(lower=0).sum() / 1000 for df in frames])
    kw = atlas[siting] / v if atlas.get(siting) else 1.0
    ks = atlas["ghi"] / ghi if atlas.get("ghi") else 1.0
    return kw, ks


def site_profiles(raw_dir, site, years, atlas=None, scale_years=None, siting="ws100_p75"):
    """Concatenated hourly wind and solar capacity factors (8760 h per year, leap day dropped)."""
    frames = {}
    for y in sorted(set(years) | set(scale_years or years)):
        df = load_weather(f"{raw_dir}/{site['id']}_{y}.json")
        frames[y] = df[~((df.index.month == 2) & (df.index.day == 29))]
    kw, ks = atlas_scale([frames[y] for y in (scale_years or years)], atlas, siting)
    w, s = [], []
    for y in years:
        df = frames[y].copy()
        df["ALLSKY_SFC_SW_DWN"] = df["ALLSKY_SFC_SW_DWN"] * ks
        w.append(wind_cf(df, kw))
        s.append(solar_cf(df, site["lat"], site["lon"]))
    return np.concatenate(w), np.concatenate(s)
