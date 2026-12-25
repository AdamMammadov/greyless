"use strict";

const GL = window.GL;
const { T, fill, langs } = window.GL_I18N;

const PRESETS = {
  base: { windCapex: 1400, solarCapex: 1140, elecCapex: 1950, wacc: 8 },
  y2030: { windCapex: 1000, solarCapex: 600, elecCapex: 1500, wacc: 8 },
  y2030f: { windCapex: 1000, solarCapex: 600, elecCapex: 1500, wacc: 5 },
};
const cfg = { elecMw: 20, windCapex: 1400, solarCapex: 1140, elecCapex: 1950, wacc: 8, gas: 300, carbon: 85, lineKm: 0, lineCost: 200, years: "all" };
const COLORS = { wind: "#257de0", solar: "#f47230", elec: "#00b894", line: "#f2a600", other: "#ee7fac", flat: "#8d939a" };
const RAMP = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"];
const BINS = [5.0, 5.5, 6.0, 6.5, 7.0, 8.0];
const CODE = { "Azerbaijan": "AZ", "Kazakhstan": "KZ", "Kyrgyzstan": "KG", "Pakistan": "PK", "Türkiye": "TR", "Uzbekistan": "UZ" };
const SURF = window.GL_SURF;
const YEARS = window.GL_YEARS;

const $ = (id) => document.getElementById(id);

/* ---------- language ---------- */

let lang = "en";
try {
  const saved = localStorage.getItem("greyless-lang");
  const fromUrl = new URLSearchParams(location.search).get("lang");
  lang = [fromUrl, saved].find((l) => langs.includes(l)) || "en";
} catch (e) { /* storage blocked */ }

const t = (key, vars) => {
  const v = key in T[lang] ? T[lang][key] : T.en[key];
  return typeof v === "string" ? fill(v, vars) : v;
};
const nf = (x, d = 0) => Number(x).toLocaleString(T[lang].locale, { minimumFractionDigits: d, maximumFractionDigits: d });
const country = (c) => T[lang].countries[c] || c;
const usdkg = (x) => t("fmt_usdkg", { x: nf(x, 2) });

function applyStatic() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $("lang").value = lang;
}

/* ---------- data ---------- */

const sites = window.GL_SITES.map((s) => {
  const surf = SURF.sites[s.id];
  const years = surf.years.map(GL.decodeU16);
  return { ...s, fw: GL.decodeU8(s.wind), fs: GL.decodeU8(s.solar), surfYears: years, surfMean: GL.meanSurface(years), flat: surf.flat };
});
const siteRatios = SURF.site_ratios;
const gridRatios = SURF.grid_ratios;
const gridAll = GL.decodeU16(SURF.grid);
const gridN = gridRatios.length * gridRatios.length;
const grid = window.GL_GRID.map(([lat, lon, lcoh, wcf, scf, c, lineKm], k) => ({
  lat, lon, lineKm, wcf, scf, country: c, surf: gridAll.subarray(k * gridN, (k + 1) * gridN), lcoh,
}));

function profiles(site, which) {
  if (which === "all") return { fw: site.fw, fs: site.fs, n: YEARS.length };
  const k = YEARS.indexOf(Number(which));
  return { fw: site.fw.subarray(k * GL.HOURS, (k + 1) * GL.HOURS), fs: site.fs.subarray(k * GL.HOURS, (k + 1) * GL.HOURS), n: 1 };
}
function siteSurface(site, which) {
  return which === "all" ? site.surfMean : site.surfYears[YEARS.indexOf(Number(which))];
}
function colorFor(lcoh) {
  let i = 0;
  while (i < BINS.length && lcoh >= BINS[i]) i++;
  return RAMP[i];
}
function isBase() {
  return ["windCapex", "solarCapex", "elecCapex", "wacc"].every((k) => cfg[k] === PRESETS.base[k]) && cfg.lineCost === 200 && cfg.elecMw === 20;
}

/* ---------- map ---------- */

const map = L.map("map", { zoomSnap: 0.25, attributionControl: false, scrollWheelZoom: false });
const REGION = [[23.5, 26], [55.5, 87]];
map.fitBounds(REGION);
map.on("focus", () => map.scrollWheelZoom.enable());
L.geoJSON(window.GL_COUNTRIES, {
  interactive: false,
  style: (f) => ({
    color: f.properties.eco ? "#8d939a" : "#cfd4da",
    weight: f.properties.eco ? 1 : 0.6,
    fillColor: f.properties.eco ? "#ffffff" : "#f4f5f6",
    fillOpacity: 1,
  }),
}).addTo(map);

const gridMarkers = grid.map((g) =>
  L.circleMarker([g.lat, g.lon], { radius: 5, stroke: false, fillColor: colorFor(g.lcoh), fillOpacity: 0.9 })
    .bindTooltip(() => t("tip_grid", {
      country: country(g.country), lat: nf(g.lat, 1), lon: nf(g.lon, 1), l: nf(g.lcoh, 2),
      w: nf(g.wcf * 100), s: nf(g.scf * 100),
    }))
    .addTo(map)
);

const siteMarkers = {};
for (const s of sites) {
  siteMarkers[s.id] = L.circleMarker([s.lat, s.lon], { radius: 7, color: "#ffffff", weight: 2, fillColor: "#f47230", fillOpacity: 1 })
    .bindTooltip(() => `<b>${s.place}</b>, ${country(s.country)}<br>${s.plant}`)
    .on("click", () => { selectSite(s.id); })
    .addTo(map);
}

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { map.invalidateSize(); map.fitBounds(REGION); if (result) { renderWeek(); renderMonths(); renderParity(); } }, 200);
});

function recolorGrid() {
  grid.forEach((g, k) => {
    g.lcoh = GL.optimiseSurface(g.surf, gridRatios, { ...cfg, lineKm: g.lineKm }).lcoh;
    gridMarkers[k].setStyle({ fillColor: colorFor(g.lcoh) });
  });
  renderLegend();
}

function renderLegend() {
  $("legend-title").textContent = isBase() ? t("legend_base") : t("legend_live");
  $("ramp").innerHTML = RAMP.map((c) => `<span style="background:${c}"></span>`).join("");
  const labels = [`< ${nf(5, 1)}`, nf(5, 1), nf(5.5, 1), nf(6, 1), nf(6.5, 1), nf(7, 1), `> ${nf(8, 1)}`];
  $("ramp-labels").innerHTML = labels.map((l) => `<span>${l}</span>`).join("");
}

/* ---------- controls ---------- */

const sliders = ["elecMw", "windCapex", "solarCapex", "elecCapex", "wacc", "lineKm", "lineCost", "gas", "carbon"];
const showVal = (k) => { $("v-" + k).textContent = k === "wacc" ? nf(cfg[k], 1) : nf(cfg[k]); };

function syncInputs() {
  for (const k of sliders) { $(k).value = cfg[k]; showVal(k); }
  $("years").value = cfg.years;
}

function fillSelects() {
  $("years").innerHTML = `<option value="all">${t("years_all", { a: YEARS[0], b: YEARS[YEARS.length - 1] })}</option>` +
    YEARS.map((y) => `<option value="${y}">${y}</option>`).join("");
  $("years").value = cfg.years;
  $("site").innerHTML = sites
    .slice()
    .sort((a, b) => country(a.country).localeCompare(country(b.country)) || a.place.localeCompare(b.place))
    .map((s) => `<option value="${s.id}">${s.place}, ${country(s.country)}</option>`)
    .join("");
  $("site").value = current.id;
}

let current = sites.find((s) => s.id === "portqasim") || sites[0];
let result = null;
let timer = null;

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => { compute(); recolorGrid(); }, 100);
}

for (const k of sliders) {
  $(k).addEventListener("input", () => {
    cfg[k] = Number($(k).value);
    showVal(k);
    document.querySelectorAll(".presets button").forEach((b) => b.classList.remove("on"));
    if (k === "gas" || k === "carbon") renderAll(); else schedule();
  });
}
$("years").addEventListener("change", () => { cfg.years = $("years").value; schedule(); });
$("site").addEventListener("change", () => selectSite($("site").value));
$("lang").addEventListener("change", () => {
  lang = $("lang").value;
  try { localStorage.setItem("greyless-lang", lang); } catch (e) { /* ignore */ }
  applyStatic();
  fillSelects();
  syncInputs();
  renderLegend();
  renderAll();
  if (window.GL_TOUR) window.GL_TOUR.refresh();
});
document.querySelectorAll(".presets button").forEach((b) =>
  b.addEventListener("click", () => {
    Object.assign(cfg, PRESETS[b.dataset.preset]);
    document.querySelectorAll(".presets button").forEach((x) => x.classList.toggle("on", x === b));
    syncInputs();
    schedule();
  })
);
$("week-slider").addEventListener("input", renderWeek);
$("report-btn").addEventListener("click", printReport);

function selectSite(id) {
  current = sites.find((s) => s.id === id);
  cfg.lineKm = current.line_km;
  $("lineKm").value = cfg.lineKm;
  showVal("lineKm");
  $("site").value = id;
  for (const [sid, m] of Object.entries(siteMarkers)) {
    m.setStyle(sid === id ? { radius: 10, color: "#191919", weight: 2.5 } : { radius: 7, color: "#ffffff", weight: 2 });
    if (sid === id) m.bringToFront();
  }
  compute();
}

function compute() {
  const { fw, fs, n } = profiles(current, cfg.years);
  result = GL.optimiseHourly(fw, fs, n, cfg);
  result.range = GL.costRange(cfg, result);
  renderAll();
}

function renderAll() {
  const grey = GL.greyCost(cfg);
  result.grey = grey.total;
  result.gap = result.lcoh - grey.total;
  result.breakEvenCarbon = ((result.lcoh - grey.gas) / GL.CO2_KG_PER_KG) * 1000;
  $("site-meta").textContent = `${current.plant}. ${nf(current.lat, 2)}° N, ${nf(current.lon, 2)}° E`;
  updateKpis();
  renderSplit();
  renderCompare();
  renderParity();
  renderWeek();
  renderMonths();
  renderRank();
}

function updateKpis() {
  const r = result;
  $("k-lcoh").textContent = usdkg(r.lcoh);
  $("k-range").textContent = r.years.length > 1
    ? t("k_range", { a: nf(Math.min(...r.years), 2), b: nf(Math.max(...r.years), 2), n: r.years.length })
    : t("k_year", { y: cfg.years });
  $("k-unc").textContent = t("k_unc", { a: nf(r.range.lo, 1), b: nf(r.range.hi, 1) });
  $("k-co2-note").textContent = /urea/.test(current.plant) ? t("co2_urea") : "";
  $("k-grey").textContent = usdkg(r.grey);
  $("k-gap").textContent = r.gap > 0
    ? t("k_gap", { g: nf(r.gap, 2), c: nf(r.breakEvenCarbon) })
    : t("k_cheaper", { g: nf(-r.gap, 2) });
  $("k-mix").textContent = `${nf(r.w)} / ${t("fmt_mw", { x: nf(r.s) })}`;
  $("k-h2").textContent = t("fmt_tyr", { x: nf(r.prod / 1000) });
  $("k-cf").textContent = `${nf(r.cf * 100)}%`;
  $("k-capex").textContent = t("fmt_musd", { x: nf(r.capex) });
  $("k-gas").textContent = t("fmt_mm3", { x: nf(r.gasSaved, 1) });
  $("k-co2").textContent = t("fmt_tyr", { x: nf(r.co2) });
}

/* ---------- charts ---------- */

const tip = $("tip");
function showTip(html, ev) {
  tip.innerHTML = html;
  tip.style.display = "block";
  tip.style.left = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8) + "px";
  tip.style.top = Math.max(8, ev.clientY - tip.offsetHeight - 10) + "px";
}
function hideTip() { tip.style.display = "none"; }
function bindTips(root, sel, html) {
  root.querySelectorAll(sel).forEach((el) => {
    el.addEventListener("mousemove", (ev) => showTip(html(el), ev));
    el.addEventListener("mouseleave", hideTip);
  });
}

function splitParts() {
  return [["wind", t("p_wind")], ["solar", t("p_solar")], ["elec", t("p_elec")], ["line", t("p_line")], ["other", t("p_other")]];
}

function renderSplit() {
  const r = result;
  const max = Math.max(r.lcoh, r.grey) * 1.05;
  const bar = splitParts()
    .filter(([k]) => r.split[k] > 0.005)
    .map(([k, name]) => `<div style="width:${(100 * r.split[k]) / max}%;background:${COLORS[k]}" data-n="${name}" data-v="${nf(r.split[k], 2)}"></div>`)
    .join("");
  $("split").innerHTML =
    `<div class="split-wrap"><div class="splitbar">${bar}</div>` +
    `<div class="grey-mark" style="left:${(100 * r.grey) / max}%"><span>${t("grey_mark")} ${nf(r.grey, 2)}</span></div></div>` +
    `<div class="split-legend">${splitParts().map(([k, name]) => `<span><i style="background:${COLORS[k]}"></i>${name} ${nf(r.split[k], 2)}</span>`).join("")}</div>`;
  bindTips($("split"), ".splitbar div", (el) => `${el.dataset.n}: <b>${el.dataset.v}</b>`);
}

function compareData() {
  const surf2023 = current.surfYears[YEARS.indexOf(2023)];
  const blend = GL.optimiseSurface(surf2023, siteRatios, cfg).lcoh;
  const flat = GL.flatCost(current.flat, cfg);
  const hours = current.flat.store_t / (current.flat.h2_t / 8760);
  // storage scales with the plant: the offline design was solved for a 20 MW electrolyser
  const storeT = current.flat.store_t * (cfg.elecMw / 20);
  return { blend, flat, more: (flat / blend - 1) * 100, storeT, hours };
}

function renderCompare() {
  const c = compareData();
  const max = Math.max(c.blend, c.flat) * 1.05;
  $("compare").innerHTML =
    `<div class="cmp">` +
    `<div>${t("compare_blend")}<div class="bar" style="width:${(100 * c.blend) / max}%;background:${COLORS.wind}"></div></div><div class="val">${usdkg(c.blend)}</div>` +
    `<div>${t("compare_flat")}<div class="bar" style="width:${(100 * c.flat) / max}%;background:${COLORS.flat}"></div></div><div class="val">${usdkg(c.flat)} <span class="more">+${nf(c.more)}%</span></div>` +
    `</div><div class="muted small" style="margin-top:6px">${t("compare_note", { t: nf(c.storeT), h: nf(c.hours) })}</div>`;
}

function parityData() {
  const surf = siteSurface(current, cfg.years);
  const c2030 = { ...cfg, ...PRESETS.y2030, wacc: cfg.wacc };
  const c2030f = { ...cfg, ...PRESETS.y2030f };
  return {
    rows: [
      [t("parity_today"), result.lcoh],
      [t("parity_2030"), GL.optimiseSurface(surf, siteRatios, c2030).lcoh],
      [t("parity_2030f"), GL.optimiseSurface(surf, siteRatios, c2030f).lcoh],
    ],
    lo: GL.greyCost({ gas: 300, carbon: cfg.carbon }).total,
    hi: GL.greyCost({ gas: 400, carbon: cfg.carbon }).total,
  };
}

function paritySvg(width) {
  const d = parityData();
  const W = Math.max(320, width), H = 150, L = Math.min(210, W * 0.38), R = 56, T0 = 6, rowH = 34;
  const max = Math.ceil(Math.max(...d.rows.map((r) => r[1]), d.hi) + 0.5);
  const x = (v) => L + ((W - L - R) * v) / max;
  let g = `<rect x="${x(d.lo)}" y="${T0}" width="${x(d.hi) - x(d.lo)}" height="${rowH * 3}" fill="rgba(120,120,120,0.16)"/>`;
  d.rows.forEach(([label, v], i) => {
    const y = T0 + i * rowH + 7;
    g += `<text x="0" y="${y + 14}" font-size="12" fill="#333">${label}</text>`;
    g += `<path d="M${x(0)},${y} H${x(v) - 4} Q${x(v)},${y} ${x(v)},${y + 4} V${y + 16} Q${x(v)},${y + 20} ${x(v) - 4},${y + 20} H${x(0)} Z" fill="#2370cd"/>`;
    g += `<text x="${x(v) + 6}" y="${y + 15}" font-size="12" font-weight="600" fill="#191919">${nf(v, 2)}</text>`;
  });
  for (let v = 0; v <= max; v++) g += `<text x="${x(v)}" y="${H - 8}" font-size="11" text-anchor="middle" fill="#5f6368">${v}</text>`;
  g += `<line x1="${x(0)}" x2="${x(0)}" y1="${T0}" y2="${T0 + rowH * 3}" stroke="#cfd4da"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

function renderParity() {
  $("parity").innerHTML = paritySvg($("parity").clientWidth || 600);
  $("parity-note").textContent = t("parity_grey");
}

function niceMax(v) {
  const raw = v / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= raw) return 4 * m * p;
  return v;
}

function weekSvg(width, interactive) {
  const r = result;
  const yr = cfg.years === "all" ? String(YEARS[YEARS.length - 1]) : cfg.years;
  const { fw, fs } = profiles(current, yr);
  const wk = Number($("week-slider").value);
  const start = (wk - 1) * 168;
  const W = Math.max(320, width), H = Math.round(Math.min(260, Math.max(200, W * 0.3))), L = 36, R = 8, T0 = 10, B = 24;
  const wind = [], solar = [], elec = [];
  for (let i = 0; i < 168; i++) {
    const k = start + i;
    wind.push(r.w * fw[k]);
    solar.push(r.s * fs[k]);
    elec.push(Math.min(r.E, r.w * fw[k] + r.s * fs[k]));
  }
  const top = wind.map((v, i) => v + solar[i]);
  const ymax = niceMax(Math.max(r.E * 1.1, ...top));
  const x = (i) => L + ((W - L - R) * i) / 167;
  const y = (v) => T0 + (H - T0 - B) * (1 - v / ymax);
  const area = (lo, hi) => {
    let d = `M${x(0)},${y(hi[0])}`;
    for (let i = 1; i < 168; i++) d += `L${x(i)},${y(hi[i])}`;
    for (let i = 167; i >= 0; i--) d += `L${x(i)},${y(lo[i])}`;
    return d + "Z";
  };
  let line = `M${x(0)},${y(elec[0])}`;
  for (let i = 1; i < 168; i++) line += `L${x(i)},${y(elec[i])}`;
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e6e6"/>`;
    g += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5f6368">${nf(v)}</text>`;
  }
  const day0 = Math.floor(start / 24);
  const months = t("months");
  for (let dd = 0; dd < 7; dd++) {
    const date = new Date(Date.UTC(Number(yr), 0, 1 + day0 + dd));
    g += `<text x="${x(dd * 24 + 12)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5f6368">${date.getUTCDate()} ${months[date.getUTCMonth()]}</text>`;
  }
  g += `<path d="${area(new Array(168).fill(0), wind)}" fill="rgba(37,125,224,.30)"/>`;
  g += `<path d="${area(wind, top)}" fill="rgba(244,114,48,.30)"/>`;
  g += `<path d="${line}" fill="none" stroke="#191919" stroke-width="2" stroke-linejoin="round"/>`;
  if (interactive) {
    g += `<line id="xh" x1="0" x2="0" y1="${T0}" y2="${H - B}" stroke="#191919" opacity="0"/>`;
    g += `<rect id="hit" x="${L}" y="${T0}" width="${W - L - R}" height="${H - T0 - B}" fill="transparent"/>`;
  }
  return { svg: `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`, W, L, R, x, wind, solar, elec, day0, yr, wk };
}

function renderWeek() {
  const w = weekSvg($("week").clientWidth || 760, true);
  $("week").innerHTML = w.svg;
  $("week-label").textContent = `${t("week_label", { w: w.wk, y: w.yr })} (${t("week_hint")})`;
  const svgEl = $("week").querySelector("svg");
  const xh = svgEl.querySelector("#xh");
  const months = t("months");
  svgEl.querySelector("#hit").addEventListener("mousemove", (ev) => {
    const box = svgEl.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * w.W;
    const i = Math.max(0, Math.min(167, Math.round(((px - w.L) / (w.W - w.L - w.R)) * 167)));
    xh.setAttribute("x1", w.x(i));
    xh.setAttribute("x2", w.x(i));
    xh.setAttribute("opacity", 0.5);
    const date = new Date(Date.UTC(Number(w.yr), 0, 1 + w.day0, i));
    showTip(`${date.getUTCDate()} ${months[date.getUTCMonth()]} ${String(date.getUTCHours()).padStart(2, "0")}:00 UTC<br>` +
      t("tip_hour", { w: nf(w.wind[i], 1), s: nf(w.solar[i], 1), e: nf(w.elec[i], 1) }), ev);
  });
  svgEl.querySelector("#hit").addEventListener("mouseleave", () => { xh.setAttribute("opacity", 0); hideTip(); });
}

function monthsSvg(width) {
  const m = result.monthly;
  const W = Math.max(300, width), H = 230, L = 40, R = 6, T0 = 14, B = 24;
  const ymax = niceMax(Math.max(...m) * 1.1);
  const bw = Math.min(24, ((W - L - R) / 12) * 0.6);
  const y = (v) => T0 + (H - T0 - B) * (1 - v / ymax);
  const names = t("months");
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e6e6"/>`;
    g += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5f6368">${nf(v)}</text>`;
  }
  m.forEach((v, i) => {
    const cx = L + ((W - L - R) * (i + 0.5)) / 12;
    const top = y(v), r = Math.min(4, y(0) - top);
    g += `<path fill="#2370cd" d="M${cx - bw / 2},${y(0)} V${top + r} Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top} H${cx + bw / 2 - r} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r} V${y(0)} Z"/>`;
    g += `<rect class="mhit" data-i="${i}" x="${cx - (W - L - R) / 24}" y="${T0}" width="${(W - L - R) / 12}" height="${H - T0 - B}" fill="transparent"/>`;
    g += `<text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5f6368">${names[i]}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

function renderMonths() {
  $("months").innerHTML = monthsSvg($("months").clientWidth || 460);
  const names = t("months");
  bindTips($("months"), ".mhit", (el) => `${names[el.dataset.i]}: <b>${t("fmt_t", { x: nf(result.monthly[el.dataset.i]) })}</b>`);
}

/* ---------- ranking ---------- */

function rankRows() {
  const grey = GL.greyCost(cfg);
  return sites
    .map((s) => {
      let r;
      if (s.id === current.id) r = result;
      else r = GL.optimiseSurface(siteSurface(s, cfg.years), siteRatios, { ...cfg, lineKm: s.line_km });
      return { s, r, gap: r.lcoh - grey.total, be: ((r.lcoh - grey.gas) / GL.CO2_KG_PER_KG) * 1000 };
    })
    .sort((a, b) => a.r.lcoh - b.r.lcoh);
}

function renderRank() {
  $("rank").querySelector("tbody").innerHTML = rankRows()
    .map(({ s, r, gap, be }) =>
      `<tr data-id="${s.id}" class="${s.id === current.id ? "sel" : ""}"><td>${s.place}, ${CODE[s.country]}</td><td>${s.plant}</td>` +
      `<td class="n">${nf(r.w)}</td><td class="n">${nf(r.s)}</td><td class="n">${nf(r.cf * 100)}%</td>` +
      `<td class="n">${nf(r.prod / 1000)}</td><td class="n"><b>${nf(r.lcoh, 2)}</b></td><td class="n">${nf(gap, 2)}</td><td class="n">${nf(be)}</td></tr>`)
    .join("");
  $("rank").querySelectorAll("tbody tr").forEach((tr) =>
    tr.addEventListener("click", () => { selectSite(tr.dataset.id); $("tool").scrollIntoView({ behavior: "smooth" }); })
  );
}

/* ---------- report ---------- */

function printReport() {
  const r = result;
  const c = compareData();
  const p = parityData();
  const today = new Date().toLocaleDateString(T[lang].locale, { year: "numeric", month: "long", day: "numeric" });
  const row = (a, b) => `<tr><td>${a}</td><td class="n">${b}</td></tr>`;
  const yearsTxt = cfg.years === "all" ? t("years_all", { a: YEARS[0], b: YEARS[YEARS.length - 1] }) : cfg.years;
  $("report").innerHTML = `
    <h1>Greyless · ${t("r_title")}</h1>
    <div class="sub"><b>${current.place}, ${country(current.country)}</b> · ${current.plant} · ${nf(current.lat, 2)}° N, ${nf(current.lon, 2)}° E</div>
    <div class="two avoid">
      <div>
        <h2>${t("r_result")}</h2>
        <div class="big">${usdkg(r.lcoh)}</div>
        <div>${r.years.length > 1 ? t("k_range", { a: nf(Math.min(...r.years), 2), b: nf(Math.max(...r.years), 2), n: r.years.length }) : t("k_year", { y: cfg.years })}</div>
        <div>${t("k_unc", { a: nf(r.range.lo, 1), b: nf(r.range.hi, 1) })}</div>
        <p>${t("k_grey")}: <b>${usdkg(r.grey)}</b>. ${r.gap > 0 ? t("k_gap", { g: nf(r.gap, 2), c: nf(r.breakEvenCarbon) }) : t("k_cheaper", { g: nf(-r.gap, 2) })}</p>
      </div>
      <div>
        <h2>${t("r_design")}</h2>
        <table>
          ${row(t("in_elec"), t("fmt_mw", { x: nf(r.E) }))}
          ${row(t("k_mix"), `${nf(r.w, 1)} / ${t("fmt_mw", { x: nf(r.s, 1) })}`)}
          ${row(t("k_h2"), t("fmt_tyr", { x: nf(r.prod / 1000) }))}
          ${row(t("k_cf"), `${nf(r.cf * 100)}%`)}
          ${row(t("r_curt"), `${nf(r.curtailed * 100)}%`)}
          ${row(t("k_capex"), t("fmt_musd", { x: nf(r.capex) }))}
          ${row(t("k_gas"), t("fmt_mm3", { x: nf(r.gasSaved, 1) }))}
          ${row(t("k_co2") + (/urea/.test(current.plant) ? ` (${t("co2_urea")})` : ""), t("fmt_tyr", { x: nf(r.co2) }))}
        </table>
      </div>
    </div>
    <div class="two avoid">
      <div>
        <h2>${t("r_assump")}</h2>
        <table>
          ${row(t("in_years"), yearsTxt)}
          ${row(t("in_wind"), `${nf(cfg.windCapex)} USD/kW`)}
          ${row(t("in_solar"), `${nf(cfg.solarCapex)} USD/kW`)}
          ${row(t("in_elecCapex"), `${nf(cfg.elecCapex)} USD/kW`)}
          ${row(t("in_wacc"), `${nf(cfg.wacc, 1)}%`)}
          ${row(t("in_lineKm"), `${nf(cfg.lineKm)} km, ${nf(cfg.lineCost)} 000 USD/km`)}
          ${row(t("in_gas"), `${nf(cfg.gas)} USD/1000 m³`)}
          ${row(t("in_carbon"), `${nf(cfg.carbon)} USD/t CO₂`)}
        </table>
      </div>
      <div>
        <h2>${t("r_split")}</h2>
        <table>${splitParts().map(([k, name]) => row(name, nf(r.split[k], 2))).join("")}</table>
        <h2>${t("r_compare")}</h2>
        <table>
          ${row(t("compare_blend"), usdkg(c.blend))}
          ${row(t("compare_flat"), `${usdkg(c.flat)} (+${nf(c.more)}%)`)}
        </table>
      </div>
    </div>
    <div class="two avoid">
      <div>
        <h2>${t("r_parity")}</h2>
        <table>${p.rows.map(([label, v]) => row(label, nf(v, 2))).join("")}${row(t("k_grey"), `${nf(p.lo, 2)}-${nf(p.hi, 2)}`)}</table>
      </div>
      <div>
        <h2>${t("r_method")}</h2>
        <p class="method-text">${t("r_method_text")}</p>
      </div>
    </div>
    <div class="avoid">
      <h2>${t("r_charts")}</h2>
      <div class="two"><div>${weekSvg(640, false).svg}</div><div>${monthsSvg(640)}</div></div>
    </div>
    <div class="foot">${t("r_generated", { d: today })} · greyless-th.vercel.app</div>`;
  const old = document.title;
  document.title = `Greyless ${current.place.split(",")[0]} ${t("r_title")}`;
  window.print();
  setTimeout(() => { document.title = old; }, 500);
}

/* ---------- start ---------- */

applyStatic();
fillSelects();
syncInputs();
renderLegend();
selectSite(current.id);
recolorGrid();

window.GL_APP = { t, get lang() { return lang; } };
