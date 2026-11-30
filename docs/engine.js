/* Greyless calculation engine. Pure functions, used by the page and by the tests. */
(function (root) {
  "use strict";

  const KG_PER_MWH = 1000 / 54;
  const GAS_M3_PER_KG = 4.64;
  const CO2_KG_PER_KG = 8.86;
  const HOURS = 8760;
  const LIFE = { wind: 25, solar: 25, elec: 20, store: 25 };
  const FIXED = { windOm: 35, solarOm: 15, elecOm: 0.03, storeCapex: 500, storeOm: 0.02, otherOpex: 0.1 };
  const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];

  function decodeU8(b64) {
    const bin = atob(b64);
    const out = new Float32Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) / 255;
    return out;
  }

  function decodeU16(b64) {
    const bin = atob(b64);
    const out = new Float32Array(bin.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) / 65535;
    return out;
  }

  function crf(r, n) {
    const f = Math.pow(1 + r, n);
    return (r * f) / (f - 1);
  }

  // annualised cost per MW (per kg for storage), USD per year
  function annualCosts(c) {
    const r = c.wacc / 100;
    return {
      w: 1000 * (c.windCapex * crf(r, LIFE.wind) + FIXED.windOm),
      s: 1000 * (c.solarCapex * crf(r, LIFE.solar) + FIXED.solarOm),
      e: 1000 * c.elecCapex * (crf(r, LIFE.elec) + FIXED.elecOm),
      st: FIXED.storeCapex * (crf(r, LIFE.store) + FIXED.storeOm),
    };
  }

  function greyCost(c) {
    const gas = (GAS_M3_PER_KG * c.gas) / 1000;
    return { gas, total: gas + (CO2_KG_PER_KG * c.carbon) / 1000 };
  }

  function linspace(a, b, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / (n - 1));
    return out;
  }

  function scan(fw, fs, E, wGrid, sGrid, a, nYears) {
    const T = fw.length;
    let best = { unit: Infinity, w: 0, s: 0 };
    for (const w of wGrid) {
      for (const s of sGrid) {
        let sum = 0;
        for (let t = 0; t < T; t++) {
          const g = w * fw[t] + s * fs[t];
          sum += g < E ? g : E;
        }
        const prod = (sum * KG_PER_MWH) / nYears;
        const unit = prod > 0 ? (a.e * E + a.w * w + a.s * s) / prod : Infinity;
        if (unit < best.unit) best = { unit, w, s };
      }
    }
    return best;
  }

  // Exact search on hourly data: coarse grid up to 4x the electrolyser, then a finer grid around the best point.
  function optimiseHourly(fw, fs, nYears, c) {
    const E = c.elecMw;
    const a = annualCosts(c);
    const hi = 4 * E;
    let b = scan(fw, fs, E, linspace(0, hi, 41), linspace(0, hi, 41), a, nYears);
    const step = hi / 40;
    const around = (x) => linspace(Math.max(0, x - step), x + step, 21);
    b = scan(fw, fs, E, around(b.w), around(b.s), a, nYears);
    return summarise(fw, fs, nYears, c, b.w, b.s);
  }

  function summarise(fw, fs, nYears, c, w, s) {
    const E = c.elecMw;
    const a = annualCosts(c);
    let used = 0, gen = 0;
    const yearly = new Array(nYears).fill(0);
    const monthly = new Array(12).fill(0);
    for (let t = 0; t < fw.length; t++) {
      const g = w * fw[t] + s * fs[t];
      const u = g < E ? g : E;
      gen += g;
      used += u;
      yearly[Math.floor(t / HOURS)] += u;
      const day = Math.floor((t % HOURS) / 24);
      let m = 0;
      while (day >= MONTH_START[m + 1]) m++;
      monthly[m] += u;
    }
    const prod = (used * KG_PER_MWH) / nYears;
    const total = a.w * w + a.s * s + a.e * E;
    const lcoh = total / prod + FIXED.otherOpex;
    const grey = greyCost(c);
    return {
      w, s, E, lcoh, prod,
      years: yearly.map((u) => total / (u * KG_PER_MWH) + FIXED.otherOpex),
      monthly: monthly.map((u) => (u * KG_PER_MWH) / nYears / 1000),
      cf: used / (E * fw.length),
      curtailed: gen > 0 ? 1 - used / gen : 0,
      capex: (w * c.windCapex + s * c.solarCapex + E * c.elecCapex) / 1000,
      split: { wind: (a.w * w) / prod, solar: (a.s * s) / prod, elec: (a.e * E) / prod, other: FIXED.otherOpex },
      gasSaved: (prod * GAS_M3_PER_KG) / 1e6,
      co2: (prod * CO2_KG_PER_KG) / 1000,
      grey: grey.total,
      gap: lcoh - grey.total,
      breakEvenCarbon: ((lcoh - grey.gas) / CO2_KG_PER_KG) * 1000,
    };
  }

  // Fast search on a precomputed surface of electrolyser capacity factors over (wind/E, solar/E).
  // Production is linear in (W, S, E), so the result holds for any electrolyser size.
  function optimiseSurface(surf, ratios, c) {
    const a = annualCosts(c);
    const n = ratios.length;
    let best = { lcoh: Infinity, i: 0, j: 0, cf: 0 };
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const cf = surf[i * n + j];
        if (cf <= 0) continue;
        const kg = cf * HOURS * KG_PER_MWH;
        const lcoh = (a.w * ratios[i] + a.s * ratios[j] + a.e) / kg + FIXED.otherOpex;
        if (lcoh < best.lcoh) best = { lcoh, i, j, cf };
      }
    }
    const E = c.elecMw;
    return {
      lcoh: best.lcoh, w: ratios[best.i] * E, s: ratios[best.j] * E, E, cf: best.cf, i: best.i, j: best.j,
      prod: best.cf * HOURS * KG_PER_MWH * E,
    };
  }

  function meanSurface(list) {
    const out = new Float32Array(list[0].length);
    for (const s of list) for (let k = 0; k < out.length; k++) out[k] += s[k] / list.length;
    return out;
  }

  // Stand-alone flat supply with storage: design solved offline (LP), costs re-applied here.
  function flatCost(flat, c) {
    const a = annualCosts(c);
    const total = a.w * flat.wind_mw + a.s * flat.solar_mw + a.e * flat.elec_mw + a.st * flat.store_t * 1000;
    return total / (flat.h2_t * 1000) + FIXED.otherOpex;
  }

  const api = {
    KG_PER_MWH, GAS_M3_PER_KG, CO2_KG_PER_KG, HOURS, FIXED,
    decodeU8, decodeU16, annualCosts, greyCost, optimiseHourly, summarise, optimiseSurface, meanSurface, flatCost,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GL = api;
})(typeof window !== "undefined" ? window : globalThis);
