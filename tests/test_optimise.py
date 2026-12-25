import base64
import json
import sys
from pathlib import Path

import numpy as np
import scipy.sparse as sp
from scipy.optimize import linprog

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from optimise import (BASE_COSTS, KG_PER_MWH, annual_cost_per_mw, blended, crf,  # noqa: E402
                      flat_supply, grey_cost)


def synthetic(seed=1):
    rng = np.random.default_rng(seed)
    h = np.arange(8760)
    solar = np.clip(np.sin((h % 24 - 6) / 12 * np.pi), 0, None) * (0.8 + 0.2 * rng.random(8760))
    wind = np.clip(0.4 + 0.25 * np.sin(h / 500) + 0.2 * rng.standard_normal(8760), 0, 1)
    return wind, solar


def test_crf():
    assert abs(crf(0.08, 25) - 0.0936788) < 1e-6


def test_grey_cost():
    assert abs(grey_cost(300, 85) - (4.64 * 0.3 + 8.86 * 0.085)) < 1e-12


def test_blended_scales_with_size():
    fw, fs = synthetic()
    a = blended(fw, fs, elec_mw=10.0)
    b = blended(fw, fs, elec_mw=40.0)
    assert abs(a["lcoh"] / b["lcoh"] - 1) < 0.005
    assert abs(b["h2_t"] / a["h2_t"] - 4) < 0.1


def test_flat_supply_needs_storage_and_costs_more():
    fw, fs = synthetic()
    b = blended(fw, fs)
    f = flat_supply(fw, fs, b["h2_t"])
    assert f["store_t"] > 0
    assert f["lcoh"] > b["lcoh"]


def test_cheaper_capital_lowers_cost():
    fw, fs = synthetic()
    hi = blended(fw, fs, costs=dict(BASE_COSTS, wacc=0.10))
    lo = blended(fw, fs, costs=dict(BASE_COSTS, wacc=0.05))
    assert lo["lcoh"] < hi["lcoh"]


def packed_site(name, year_index=4):
    """One year of the hourly profiles that the browser uses."""
    text = (Path(__file__).resolve().parents[1] / "docs/data/sites.js").read_text()
    sites = json.loads(text.split("window.GL_SITES = ", 1)[1].rstrip().rstrip(";"))
    s = next(x for x in sites if x["id"] == name)
    cut = slice(year_index * 8760, (year_index + 1) * 8760)
    return [np.frombuffer(base64.b64decode(s[k]), np.uint8)[cut] / 255 for k in ("wind", "solar")]


def test_blended_search_matches_linear_programme():
    # smallest yearly cost for one kilogram: min cost s.t. load <= wind + solar, load <= E, sum(load) = 1 kg
    fw, fs = packed_site("navoi")
    T = len(fw)
    t = np.arange(T)
    a_w, a_s, a_e, _ = annual_cost_per_mw(BASE_COSTS)
    c = np.concatenate([[a_w, a_s, a_e], np.zeros(T)])
    rows = np.concatenate([t, t, t, T + t, T + t])
    cols = np.concatenate([3 + t, np.zeros(T, int), np.ones(T, int), 3 + t, np.full(T, 2)])
    vals = np.concatenate([np.ones(T), -fw, -fs, np.ones(T), -np.ones(T)])
    A_eq = sp.csr_matrix(np.concatenate([np.zeros(3), np.full(T, KG_PER_MWH)])[None, :])
    lp = linprog(c, A_ub=sp.csr_matrix((vals, (rows, cols)), shape=(2 * T, 3 + T)), b_ub=np.zeros(2 * T),
                 A_eq=A_eq, b_eq=[1.0], method="highs")
    assert lp.status == 0
    assert abs(blended(fw, fs)["lcoh"] / (lp.fun + BASE_COSTS["other_opex"]) - 1) < 0.001
