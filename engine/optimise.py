"""Least-cost sizing of wind, solar and electrolyser for a hydrogen user.

Blended mode (existing plant): green hydrogen is fed into the plant whenever
renewable power is available and the reformer supplies the rest, so no
hydrogen storage is needed. For a fixed electrolyser size the hourly output
is min(electrolyser, wind + solar), and the best wind/solar mix is found by
a grid search followed by a local refinement.

Flat mode (new plant, constant demand): solved as a linear programme with
hydrogen storage, see flat_supply().
"""
import numpy as np
import scipy.sparse as sp
from scipy.optimize import linprog

KWH_PER_KG = 54.0
KG_PER_MWH = 1000.0 / KWH_PER_KG
GAS_M3_PER_KG = 4.64     # SMR at 76 % LHV efficiency, gas at 34 MJ/m3
CO2_KG_PER_KG = 8.86     # IPCC 56.1 t CO2/TJ natural gas

BASE_COSTS = dict(
    wind_capex=1400.0, wind_om=35.0, wind_life=25,
    solar_capex=1140.0, solar_om=15.0, solar_life=25,
    elec_capex=1950.0, elec_om=0.03, elec_life=20,
    store_capex=500.0, store_om=0.02, store_life=25,
    line_usd_km=200e3, line_fixed=5e6, line_om=0.01, line_life=25,   # 110 kV line and two substations, assumed
    wacc=0.08, other_opex=0.10,
)


def crf(r, n):
    return r * (1 + r) ** n / ((1 + r) ** n - 1)


def annual_cost_per_mw(c):
    r = c["wacc"]
    wind = 1000 * (c["wind_capex"] * crf(r, c["wind_life"]) + c["wind_om"])
    solar = 1000 * (c["solar_capex"] * crf(r, c["solar_life"]) + c["solar_om"])
    elec = 1000 * c["elec_capex"] * (crf(r, c["elec_life"]) + c["elec_om"])
    store = c["store_capex"] * (crf(r, c["store_life"]) + c["store_om"])   # per kg of storage
    return wind, solar, elec, store


def line_cost(c, line_km):
    """Yearly cost of the line from the wind farm to the plant, zero if no length is given."""
    if not line_km:
        return 0.0
    return (c["line_fixed"] + c["line_usd_km"] * line_km) * (crf(c["wacc"], c["line_life"]) + c["line_om"])


def _scan(fw, fs, elec_mw, w_grid, s_grid, a_w, a_s, a_e, n_years, line=0.0):
    best = (np.inf, 0, 0, 0)
    fixed_e = a_e * elec_mw
    for w in w_grid:
        gen = w * fw[None, :] + s_grid[:, None] * fs[None, :]
        prod = np.minimum(gen, elec_mw).sum(axis=1) * KG_PER_MWH / n_years
        cost = fixed_e + a_w * w + a_s * s_grid + (line if w > 0 else 0.0)
        with np.errstate(divide="ignore", invalid="ignore"):
            unit = np.where(prod > 0, cost / prod, np.inf)
        i = int(np.argmin(unit))
        if unit[i] < best[0]:
            best = (unit[i], w, s_grid[i], prod[i])
    return best


def blended(fw, fs, costs=BASE_COSTS, elec_mw=20.0, allow_wind=True, allow_solar=True, line_km=0):
    n_years = len(fw) / 8760
    a_w, a_s, a_e, _ = annual_cost_per_mw(costs)
    line = line_cost(costs, line_km)
    hi = 4 * elec_mw
    w_grid = np.linspace(0, hi, 41) if allow_wind else np.array([0.0])
    s_grid = np.linspace(0, hi, 41) if allow_solar else np.array([0.0])
    _, w, s, _ = _scan(fw, fs, elec_mw, w_grid, s_grid, a_w, a_s, a_e, n_years, line)
    step = hi / 40
    w_grid = np.clip(np.linspace(w - step, w + step, 21), 0, None) if allow_wind else w_grid
    s_grid = np.clip(np.linspace(s - step, s + step, 21), 0, None) if allow_solar else s_grid
    unit, w, s, prod = _scan(fw, fs, elec_mw, w_grid, s_grid, a_w, a_s, a_e, n_years, line)
    return summarise(fw, fs, w, s, elec_mw, prod, costs, line_km=line_km)


def summarise(fw, fs, w, s, e, prod_kg, costs, store_kg=0.0, line_km=0):
    a_w, a_s, a_e, a_st = annual_cost_per_mw(costs)
    n_years = len(fw) / 8760
    gen = w * fw + s * fs
    used = np.minimum(gen, e)
    line_km = line_km if w > 0 else 0
    line = line_cost(costs, line_km)
    total = a_w * w + a_s * s + a_e * e + a_st * store_kg + line
    lcoh = total / prod_kg + costs["other_opex"]
    # spread of yearly results for the same design
    yearly = used.reshape(int(n_years), 8760).sum(axis=1) * KG_PER_MWH
    return dict(
        wind_mw=w, solar_mw=s, elec_mw=e, store_t=store_kg / 1000,
        h2_t=prod_kg / 1000, lcoh=lcoh,
        lcoh_years=[total / y + costs["other_opex"] for y in yearly] if store_kg == 0 else [],
        elec_cf=used.sum() / (e * len(fw)),
        curtailed=1 - used.sum() / gen.sum() if gen.sum() > 0 else 0.0,
        capex_musd=(w * costs["wind_capex"] + s * costs["solar_capex"] + e * costs["elec_capex"]) / 1000
        + store_kg * costs["store_capex"] / 1e6
        + ((costs["line_fixed"] + costs["line_usd_km"] * line_km) / 1e6 if line_km else 0),
        split={"wind": a_w * w / prod_kg, "solar": a_s * s / prod_kg, "electrolyser": a_e * e / prod_kg,
               "storage": a_st * store_kg / prod_kg, "line": line / prod_kg, "other": costs["other_opex"]},
    )


def flat_supply(fw, fs, h2_t_per_year, costs=BASE_COSTS, line_km=0):
    """Same yearly volume delivered as a constant stream, with hydrogen storage (one year of data)."""
    T = len(fw)
    a_w, a_s, a_e, a_st = annual_cost_per_mw(costs)
    flat = h2_t_per_year * 1000 / 8760
    n = 4 + 2 * T
    p0, s0 = 4, 4 + T
    c = np.zeros(n)
    c[:4] = [a_w, a_s, a_e, a_st]
    t = np.arange(T)
    # p_t - W fw_t - S fs_t <= 0 ; p_t - E <= 0 ; soc_t - Smax <= 0
    rows = np.concatenate([t, t, t, T + t, T + t, 2 * T + t, 2 * T + t])
    cols = np.concatenate([p0 + t, np.zeros(T, int), np.ones(T, int), p0 + t, np.full(T, 2), s0 + t, np.full(T, 3)])
    vals = np.concatenate([np.ones(T), -fw, -fs, np.ones(T), -np.ones(T), np.ones(T), -np.ones(T)])
    A_ub = sp.csr_matrix((vals, (rows, cols)), shape=(3 * T, n))
    # soc_t - soc_{t-1} - k p_t = -flat
    rows = np.concatenate([t, t, t])
    cols = np.concatenate([s0 + t, s0 + (t - 1) % T, p0 + t])
    vals = np.concatenate([np.ones(T), -np.ones(T), -KG_PER_MWH * np.ones(T)])
    A_eq = sp.csr_matrix((vals, (rows, cols)), shape=(T, n))
    res = linprog(c, A_ub=A_ub, b_ub=np.zeros(3 * T), A_eq=A_eq, b_eq=-flat * np.ones(T),
                  bounds=[(0, None)] * n, method="highs-ipm")
    w, s, e, st = res.x[:4]
    return summarise(fw, fs, w, s, e, h2_t_per_year * 1000, costs, store_kg=st, line_km=line_km)


def grey_cost(gas_usd_per_1000m3=300.0, carbon_usd_per_t=85.0):
    return GAS_M3_PER_KG * gas_usd_per_1000m3 / 1000 + CO2_KG_PER_KG * carbon_usd_per_t / 1000
