import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from optimise import BASE_COSTS, blended, crf, flat_supply, grey_cost  # noqa: E402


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
