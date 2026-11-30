"use strict";

const KG_PER_MWH = 1000 / 54;
const GAS_M3_PER_KG = 4.64;
const CO2_KG_PER_KG = 8.86;
const HOURS = 8760;

const PRESETS = {
  base: { windCapex: 1400, solarCapex: 1140, elecCapex: 1950, wacc: 8 },
  y2030: { windCapex: 1000, solarCapex: 600, elecCapex: 1500, wacc: 8 },
  y2030f: { windCapex: 1000, solarCapex: 600, elecCapex: 1500, wacc: 5 },
};
const cfg = { elecMw: 20, windCapex: 1400, solarCapex: 1140, elecCapex: 1950, wacc: 8, gas: 300, carbon: 85, years: "all" };
const FIXED = { windOm: 35, solarOm: 15, elecOm: 0.03, otherOpex: 0.10 };

const COLORS = { wind: "#257de0", solar: "#f47230", elec: "#00b894", other: "#ee7fac" };
const RAMP = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"];
const BINS = [5.0, 5.5, 6.0, 6.5, 7.0, 8.0];
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CODE = { "Azerbaijan": "AZ", "Kazakhstan": "KZ", "Kyrgyzstan": "KG", "Pakistan": "PK", "Türkiye": "TR", "Uzbekistan": "UZ" };

const $ = (id) => document.getElementById(id);
const fmt = (x, d = 0) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function decode(b64) {
  const bin = atob(b64);
  const out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) / 255;
  return out;
}

const sites = window.GL_SITES.map((s) => ({ ...s, fw: decode(s.wind), fs: decode(s.solar) }));
const years = window.GL_YEARS;

function colorFor(lcoh) {
  let i = 0;
  while (i < BINS.length && lcoh >= BINS[i]) i++;
  return RAMP[i];
}

function crf(r, n) {
  const f = Math.pow(1 + r, n);
  return (r * f) / (f - 1);
}

function annualCosts(c) {
  const r = c.wacc / 100;
  return {
    w: 1000 * (c.windCapex * crf(r, 25) + FIXED.windOm),
    s: 1000 * (c.solarCapex * crf(r, 25) + FIXED.solarOm),
    e: 1000 * c.elecCapex * (crf(r, 20) + FIXED.elecOm),
  };
}

function profiles(site, which) {
  if (which === "all") return { fw: site.fw, fs: site.fs, n: years.length };
  const k = years.indexOf(Number(which));
  return { fw: site.fw.subarray(k * HOURS, (k + 1) * HOURS), fs: site.fs.subarray(k * HOURS, (k + 1) * HOURS), n: 1 };
}

function linspace(a, b, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / (n - 1));
  return out;
}

function scan(fw, fs, E, wGrid, sGrid, a, nYears) {
  const T = fw.length;
  let best = { unit: Infinity, w: 0, s: 0, prod: 0 };
  for (const w of wGrid) {
    for (const s of sGrid) {
      let sum = 0;
      for (let t = 0; t < T; t++) {
        const g = w * fw[t] + s * fs[t];
        sum += g < E ? g : E;
      }
      const prod = (sum * KG_PER_MWH) / nYears;
      const unit = prod > 0 ? (a.e * E + a.w * w + a.s * s) / prod : Infinity;
      if (unit < best.unit) best = { unit, w, s, prod };
    }
  }
  return best;
}

function optimise(site, c) {
  const { fw, fs, n } = profiles(site, c.years);
  const E = c.elecMw;
  const a = annualCosts(c);
  const hi = 4 * E;
  let b = scan(fw, fs, E, linspace(0, hi, 41), linspace(0, hi, 41), a, n);
  const step = hi / 40;
  const around = (x) => linspace(Math.max(0, x - step), x + step, 21);
  b = scan(fw, fs, E, around(b.w), around(b.s), a, n);
  return summarise(site, c, b.w, b.s);
}

function summarise(site, c, w, s) {
  const { fw, fs, n } = profiles(site, c.years);
  const E = c.elecMw;
  const a = annualCosts(c);
  let used = 0, gen = 0;
  const yearly = new Array(n).fill(0);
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
  const prod = (used * KG_PER_MWH) / n;
  const total = a.w * w + a.s * s + a.e * E;
  const lcoh = total / prod + FIXED.otherOpex;
  const greyGas = (GAS_M3_PER_KG * c.gas) / 1000;
  const grey = greyGas + (CO2_KG_PER_KG * c.carbon) / 1000;
  return {
    w, s, E, lcoh, prod,
    years: yearly.map((u) => total / (u * KG_PER_MWH) + FIXED.otherOpex),
    monthly: monthly.map((u) => (u * KG_PER_MWH) / n / 1000),
    cf: used / (E * fw.length),
    curtailed: gen > 0 ? 1 - used / gen : 0,
    capex: (w * c.windCapex + s * c.solarCapex + E * c.elecCapex) / 1000,
    split: { wind: (a.w * w) / prod, solar: (a.s * s) / prod, elec: (a.e * E) / prod, other: FIXED.otherOpex },
    grey, gap: lcoh - grey,
    breakEvenCarbon: ((lcoh - greyGas) / CO2_KG_PER_KG) * 1000,
  };
}

/* ---------- map ---------- */

const map = L.map("map", { zoomSnap: 0.25, attributionControl: false, worldCopyJump: false }).setView([41, 55], 4);
const REGION = [[23.5, 26], [55.5, 87]];
map.fitBounds(REGION);
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    map.invalidateSize();
    map.fitBounds(REGION);
    if (result) { renderWeek(); renderMonths(); }
  }, 200);
});
L.geoJSON(window.GL_COUNTRIES, {
  interactive: false,
  style: (f) => ({
    color: f.properties.eco ? "#8d939a" : "#cfd4da",
    weight: f.properties.eco ? 1 : 0.6,
    fillColor: f.properties.eco ? "#ffffff" : "#f4f5f6",
    fillOpacity: 1,
  }),
}).addTo(map);

const gridLayer = L.layerGroup().addTo(map);
for (const [lat, lon, lcoh, wcf, scf, country] of window.GL_GRID) {
  L.circleMarker([lat, lon], { radius: 5, stroke: false, fillColor: colorFor(lcoh), fillOpacity: 0.9 })
    .bindTooltip(`${country}, ${lat.toFixed(1)}° N ${lon.toFixed(1)}° E<br><b>USD ${lcoh.toFixed(2)}/kg</b><br>Wind CF ${(wcf * 100).toFixed(0)}%, solar CF ${(scf * 100).toFixed(0)}%`)
    .addTo(gridLayer);
}

const siteMarkers = {};
for (const s of sites) {
  const m = L.circleMarker([s.lat, s.lon], { radius: 7, color: "#ffffff", weight: 2, fillColor: "#f47230", fillOpacity: 1 })
    .bindTooltip(`<b>${s.place}</b>, ${s.country}<br>${s.plant}`)
    .on("click", () => selectSite(s.id))
    .addTo(map);
  siteMarkers[s.id] = m;
}

(function legend() {
  const labels = ["< 5.0", "5.0", "5.5", "6.0", "6.5", "7.0", "> 8.0"];
  $("ramp").innerHTML = RAMP.map((c) => `<span style="background:${c}"></span>`).join("");
  const row = document.createElement("div");
  row.className = "ramp-labels";
  row.innerHTML = labels.map((l) => `<span>${l}</span>`).join("");
  $("ramp").after(row);
})();

/* ---------- controls ---------- */

const sliders = ["elecMw", "windCapex", "solarCapex", "elecCapex", "wacc", "gas", "carbon"];
function syncInputs() {
  for (const k of sliders) {
    $(k).value = cfg[k];
    $("v-" + k).textContent = k === "wacc" ? fmt(cfg[k], 1) : fmt(cfg[k]);
  }
  $("years").value = cfg.years;
}

$("years").innerHTML = `<option value="all">${years[0]}-${years[years.length - 1]} (all five)</option>` +
  years.map((y) => `<option value="${y}">${y}</option>`).join("");
$("site").innerHTML = sites
  .slice()
  .sort((a, b) => a.country.localeCompare(b.country) || a.place.localeCompare(b.place))
  .map((s) => `<option value="${s.id}">${s.place}, ${s.country}</option>`)
  .join("");

let current = sites.find((s) => s.id === "portqasim") || sites[0];
let result = null;
let timer = null;

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => { run(); rankAll(); }, 120);
}

for (const k of sliders) {
  $(k).addEventListener("input", () => {
    cfg[k] = Number($(k).value);
    $("v-" + k).textContent = k === "wacc" ? fmt(cfg[k], 1) : fmt(cfg[k]);
    document.querySelectorAll(".presets button").forEach((b) => b.classList.remove("on"));
    if (k === "gas" || k === "carbon") { updateKpis(); renderSplit(); rankAll(true); } else schedule();
  });
}
$("years").addEventListener("change", () => { cfg.years = $("years").value; schedule(); });
$("site").addEventListener("change", () => selectSite($("site").value));
document.querySelectorAll(".presets button").forEach((b) =>
  b.addEventListener("click", () => {
    Object.assign(cfg, PRESETS[b.dataset.preset]);
    document.querySelectorAll(".presets button").forEach((x) => x.classList.toggle("on", x === b));
    syncInputs();
    schedule();
  })
);
$("week-slider").addEventListener("input", renderWeek);

function selectSite(id) {
  current = sites.find((s) => s.id === id);
  $("site").value = id;
  for (const [sid, m] of Object.entries(siteMarkers)) {
    m.setStyle(sid === id ? { radius: 10, color: "#191919", weight: 2.5 } : { radius: 7, color: "#ffffff", weight: 2 });
    if (sid === id) m.bringToFront();
  }
  document.querySelectorAll("#rank tbody tr").forEach((tr) => tr.classList.toggle("sel", tr.dataset.id === id));
  run();
}

function run() {
  result = optimise(current, cfg);
  $("site-meta").textContent = `${current.plant}. ${current.lat.toFixed(2)}° N, ${current.lon.toFixed(2)}° E`;
  updateKpis();
  renderSplit();
  renderWeek();
  renderMonths();
}

function greyNow() {
  const greyGas = (GAS_M3_PER_KG * cfg.gas) / 1000;
  return { greyGas, grey: greyGas + (CO2_KG_PER_KG * cfg.carbon) / 1000 };
}

function updateKpis() {
  const r = result;
  const { greyGas, grey } = greyNow();
  const breakEven = ((r.lcoh - greyGas) / CO2_KG_PER_KG) * 1000;
  $("k-lcoh").textContent = `USD ${r.lcoh.toFixed(2)}/kg`;
  $("k-range").textContent = r.years.length > 1
    ? `${Math.min(...r.years).toFixed(2)}-${Math.max(...r.years).toFixed(2)} across ${r.years.length} weather years`
    : `weather year ${cfg.years}`;
  $("k-grey").textContent = `USD ${grey.toFixed(2)}/kg`;
  $("k-gap").textContent = r.lcoh > grey
    ? `Gap USD ${(r.lcoh - grey).toFixed(2)}/kg. Break-even carbon price USD ${fmt(breakEven)}/t`
    : `Green is cheaper by USD ${(grey - r.lcoh).toFixed(2)}/kg`;
  $("k-mix").textContent = `${r.w.toFixed(0)} / ${r.s.toFixed(0)} MW`;
  $("k-h2").textContent = `${fmt(r.prod / 1000)} t/yr`;
  $("k-cf").textContent = `${(r.cf * 100).toFixed(0)}%`;
  $("k-capex").textContent = `USD ${fmt(r.capex)} M`;
  $("k-gas").textContent = `${fmt((r.prod * GAS_M3_PER_KG) / 1e6, 1)} M m³/yr`;
  $("k-co2").textContent = `${fmt((r.prod * CO2_KG_PER_KG) / 1000)} t/yr`;
}

/* ---------- charts ---------- */

const tip = $("tip");
function showTip(html, ev) {
  tip.innerHTML = html;
  tip.style.display = "block";
  const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  const y = Math.max(8, ev.clientY - tip.offsetHeight - 10);
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}
function hideTip() { tip.style.display = "none"; }

function renderSplit() {
  const r = result;
  const { grey } = greyNow();
  const parts = [["wind", "Wind"], ["solar", "Solar"], ["elec", "Electrolyser"], ["other", "Other operating cost"]];
  const max = Math.max(r.lcoh, grey) * 1.05;
  const bar = parts
    .filter(([k]) => r.split[k] > 0.005)
    .map(([k, name]) => `<div style="width:${(100 * r.split[k]) / max}%;background:${COLORS[k]}" data-k="${name}" data-v="${r.split[k].toFixed(2)}"></div>`)
    .join("");
  $("split").innerHTML =
    `<div class="split-wrap"><div class="splitbar">${bar}</div>` +
    `<div class="grey-mark" style="left:${(100 * grey) / max}%"><span>grey ${grey.toFixed(2)}</span></div></div>` +
    `<div class="split-legend" style="margin-top:22px">${parts
      .map(([k, name]) => `<span><i style="background:${COLORS[k]}"></i>${name} ${r.split[k].toFixed(2)}</span>`)
      .join("")}</div>`;
  $("split").querySelectorAll(".splitbar div").forEach((d) => {
    d.addEventListener("mousemove", (ev) => showTip(`${d.dataset.k}: <b>USD ${d.dataset.v}/kg</b>`, ev));
    d.addEventListener("mouseleave", hideTip);
  });
}

function svg(w, h, inner) {
  return `<svg viewBox="0 0 ${w} ${h}" role="img">${inner}</svg>`;
}

function niceMax(v) {
  // top of axis with four equal, round steps
  const raw = v / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= raw) return 4 * m * p;
  return v;
}

function renderWeek() {
  const r = result;
  const { fw, fs } = profiles(current, cfg.years === "all" ? String(years[years.length - 1]) : cfg.years);
  const wk = Number($("week-slider").value);
  const start = (wk - 1) * 168;
  const W = Math.max(320, $("week").clientWidth || 760), H = Math.round(Math.min(260, Math.max(200, W * 0.3))), L = 36, R = 8, T = 10, B = 24;
  const wind = [], solar = [], elec = [];
  for (let i = 0; i < 168; i++) {
    const t = start + i;
    wind.push(r.w * fw[t]);
    solar.push(r.s * fs[t]);
    elec.push(Math.min(r.E, r.w * fw[t] + r.s * fs[t]));
  }
  const ymax = niceMax(Math.max(r.E * 1.1, ...wind.map((x, i) => x + solar[i])));
  const x = (i) => L + ((W - L - R) * i) / 167;
  const y = (v) => T + (H - T - B) * (1 - v / ymax);
  const area = (lo, hi) => {
    let d = `M${x(0)},${y(hi[0])}`;
    for (let i = 1; i < 168; i++) d += `L${x(i)},${y(hi[i])}`;
    for (let i = 167; i >= 0; i--) d += `L${x(i)},${y(lo[i])}`;
    return d + "Z";
  };
  const zero = new Array(168).fill(0);
  const top = wind.map((v, i) => v + solar[i]);
  let line = `M${x(0)},${y(elec[0])}`;
  for (let i = 1; i < 168; i++) line += `L${x(i)},${y(elec[i])}`;
  let grid = "";
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e6e6" stroke-width="1"/>`;
    grid += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5f6368">${fmt(v)}</text>`;
  }
  const day0 = Math.floor(start / 24);
  const ticks = [];
  for (let d = 0; d < 7; d++) {
    const date = new Date(Date.UTC(2023, 0, 1 + day0 + d));
    ticks.push(`<text x="${x(d * 24 + 12)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5f6368">${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}</text>`);
  }
  $("week").innerHTML = svg(W, H,
    grid +
    `<path d="${area(zero, wind)}" fill="rgba(37,125,224,.30)"/>` +
    `<path d="${area(wind, top)}" fill="rgba(244,114,48,.30)"/>` +
    `<path d="${line}" fill="none" stroke="#191919" stroke-width="2" stroke-linejoin="round"/>` +
    `<line id="xh" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#191919" stroke-width="1" opacity="0"/>` +
    `<rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="hit"/>`
  );
  const yearLabel = cfg.years === "all" ? years[years.length - 1] : cfg.years;
  $("week-label").textContent = `week ${wk} of ${yearLabel}, MW (move the slider below the chart)`;
  const svgEl = $("week").querySelector("svg");
  const hit = svgEl.querySelector("#hit");
  const xh = svgEl.querySelector("#xh");
  hit.addEventListener("mousemove", (ev) => {
    const box = svgEl.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(167, Math.round(((px - L) / (W - L - R)) * 167)));
    xh.setAttribute("x1", x(i));
    xh.setAttribute("x2", x(i));
    xh.setAttribute("opacity", 0.5);
    const date = new Date(Date.UTC(2023, 0, 1 + day0, i));
    showTip(`${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${String(date.getUTCHours()).padStart(2, "0")}:00 UTC<br>` +
      `Wind ${wind[i].toFixed(1)} MW<br>Solar ${solar[i].toFixed(1)} MW<br><b>Electrolyser ${elec[i].toFixed(1)} MW</b>`, ev);
  });
  hit.addEventListener("mouseleave", () => { xh.setAttribute("opacity", 0); hideTip(); });
}

function renderMonths() {
  const m = result.monthly;
  const W = Math.max(300, $("months").clientWidth || 460), H = 230, L = 36, R = 6, T = 14, B = 24;
  const ymax = niceMax(Math.max(...m) * 1.1);
  const bw = Math.min(24, ((W - L - R) / 12) * 0.6);
  const y = (v) => T + (H - T - B) * (1 - v / ymax);
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e6e6"/>`;
    g += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5f6368">${fmt(v)}</text>`;
  }
  m.forEach((v, i) => {
    const cx = L + ((W - L - R) * (i + 0.5)) / 12;
    const top = y(v), h = y(0) - top, r = Math.min(4, h);
    g += `<path class="mbar" data-i="${i}" fill="#2370cd" d="M${cx - bw / 2},${y(0)} V${top + r} Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top} H${cx + bw / 2 - r} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r} V${y(0)} Z"/>`;
    g += `<rect class="mhit" data-i="${i}" x="${cx - (W - L - R) / 24}" y="${T}" width="${(W - L - R) / 12}" height="${H - T - B}" fill="transparent"/>`;
    g += `<text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5f6368">${MONTHS[i]}</text>`;
  });
  $("months").innerHTML = svg(W, H, g);
  $("months").querySelectorAll(".mhit").forEach((el) => {
    el.addEventListener("mousemove", (ev) => showTip(`${MONTHS[el.dataset.i]}: <b>${fmt(m[el.dataset.i])} t</b>`, ev));
    el.addEventListener("mouseleave", hideTip);
  });
}

/* ---------- ranking ---------- */

let rankCache = {};
let rankToken = 0;
function rankAll(onlyGrey) {
  const tbody = $("rank").querySelector("tbody");
  if (onlyGrey && Object.keys(rankCache).length === sites.length) return drawRank();
  const token = ++rankToken;
  rankCache = {};
  const queue = sites.slice();
  $("rank-status").textContent = "calculating...";
  const next = () => {
    if (token !== rankToken) return;
    const s = queue.shift();
    if (!s) { $("rank-status").textContent = "click a row to open the site"; return drawRank(); }
    rankCache[s.id] = optimise(s, cfg);
    if (Object.keys(rankCache).length % 4 === 0) drawRank();
    setTimeout(next, 0);
  };
  tbody.innerHTML = "";
  setTimeout(next, 30);
}

function drawRank() {
  const { grey } = greyNow();
  const rows = Object.entries(rankCache).sort((a, b) => a[1].lcoh - b[1].lcoh);
  $("rank").querySelector("tbody").innerHTML = rows
    .map(([id, r]) => {
      const s = sites.find((x) => x.id === id);
      return `<tr data-id="${id}" class="${id === current.id ? "sel" : ""}"><td>${s.place}, ${CODE[s.country]}</td><td>${s.plant}</td>` +
        `<td class="n">${r.w.toFixed(0)}</td><td class="n">${r.s.toFixed(0)}</td><td class="n">${(r.cf * 100).toFixed(0)}%</td>` +
        `<td class="n">${fmt(r.prod / 1000)}</td><td class="n"><b>${r.lcoh.toFixed(2)}</b></td><td class="n">${(r.lcoh - grey).toFixed(2)}</td></tr>`;
    })
    .join("");
  $("rank").querySelectorAll("tbody tr").forEach((tr) =>
    tr.addEventListener("click", () => { selectSite(tr.dataset.id); window.scrollTo({ top: 0, behavior: "smooth" }); })
  );
}

syncInputs();
selectSite(current.id);
rankAll();
